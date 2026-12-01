-- =====================================================================
-- 채용 업그레이드 1차 (2026-12) — 지원서를 공고별로 분리 · 상태 변경 기록 · 수정 재제출 이력
--
-- 적용 순서
--   ① 1단계(이 파일 1~3번 블록) — 배포 "전"에 적용. 칸·표를 더하기만 하므로 옛 코드도 그대로 돎.
--   ② 앱 배포
--   ③ 2단계(맨 아래 블록) — 배포 후 화면 확인이 끝난 뒤 적용. recruitment_applicants 의
--      옛 개인정보 칸을 비웁니다(새 코드는 이 칸을 읽지도 쓰지도 않음). 되돌릴 수 없으니 마지막에.
--
-- 1번 블록의 복사(UPDATE)는 name 이 비어 있는 지원서만 채우므로 두 번 돌려도 안전합니다.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) recruitment_applications — 지원서 화면의 모든 입력값을 지원(공고)별로
--    · 카카오 계정(recruitment_applicants)은 '같은 사람' 확인(kakao_id)과 접수번호만 남깁니다.
--    · edit_draft: 제출 후 마감 전 '수정 중' 내용(다시 제출 전까지 심사에 안 쓰임)
--    · revision_count / last_submitted_at: 수정 재제출 횟수·마지막 제출 시각
--    · status_changed_by / status_changed_at / status_note: 상태를 바꾸는 쪽이 같이 넣는 값
--      → 아래 트리거가 recruitment_status_logs 에 옮겨 적습니다.
--    · anonymized_at: 이 지원서의 개인정보를 지운 시각
-- ---------------------------------------------------------------------
alter table public.recruitment_applications
  add column if not exists name text,
  add column if not exists name_hanja text,
  add column if not exists birth_date date,
  add column if not exists gender text,
  add column if not exists address text,
  add column if not exists email text,
  add column if not exists phone text,
  add column if not exists photo_url text,
  add column if not exists education jsonb not null default '[]'::jsonb,
  add column if not exists licenses jsonb not null default '[]'::jsonb,
  add column if not exists career jsonb not null default '[]'::jsonb,
  add column if not exists awards jsonb not null default '[]'::jsonb,
  add column if not exists trainings jsonb not null default '[]'::jsonb,
  add column if not exists motivation text,
  add column if not exists self_development text,
  add column if not exists career_summary text,
  add column if not exists philosophy text,
  add column if not exists documents jsonb not null default '{}'::jsonb,
  add column if not exists agreed_privacy boolean not null default false,
  add column if not exists agreed_criminal_check boolean not null default false,
  add column if not exists agreed_truth boolean not null default false,
  add column if not exists agreed_unique_id boolean not null default false,
  add column if not exists consent_signature text,
  add column if not exists consent_signature_type text,
  add column if not exists consent_snapshot jsonb,
  add column if not exists consent_at timestamptz,
  add column if not exists edit_draft jsonb,
  add column if not exists revision_count integer not null default 0,
  add column if not exists last_submitted_at timestamptz,
  add column if not exists status_changed_by text,
  add column if not exists status_changed_at timestamptz,
  add column if not exists status_note text,
  add column if not exists anonymized_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'recruitment_applications_gender_check') then
    alter table public.recruitment_applications
      add constraint recruitment_applications_gender_check check (gender is null or gender in ('M','F'));
  end if;
end $$;

-- 기존 데이터 이전 — 지금 지원자(카카오 계정) 행의 내용을 그 사람의 모든 지원서에 복사.
--   ⚠️ 한 계정이 여러 공고에 지원한 경우(3건), 앞 공고 지원서는 이미 뒤 공고 내용으로
--      덮어써진 상태라 복사되는 값도 '덮어써진 값'입니다(DB 에 원본이 없음).
update public.recruitment_applications a
set name = ap.name,
    name_hanja = ap.name_hanja,
    birth_date = ap.birth_date,
    gender = ap.gender,
    address = ap.address,
    email = ap.email,
    phone = ap.phone,
    photo_url = ap.photo_url,
    education = coalesce(ap.education, '[]'::jsonb),
    licenses = coalesce(ap.licenses, '[]'::jsonb),
    career = coalesce(ap.career, '[]'::jsonb),
    awards = coalesce(ap.awards, '[]'::jsonb),
    trainings = coalesce(ap.trainings, '[]'::jsonb),
    motivation = ap.motivation,
    self_development = ap.self_development,
    career_summary = ap.career_summary,
    philosophy = ap.philosophy,
    documents = coalesce(ap.documents, '{}'::jsonb),
    agreed_privacy = coalesce(ap.agreed_privacy, false),
    agreed_criminal_check = coalesce(ap.agreed_criminal_check, false),
    agreed_truth = coalesce(ap.agreed_truth, false),
    agreed_unique_id = coalesce(ap.agreed_unique_id, false),
    consent_signature = ap.consent_signature,
    consent_signature_type = ap.consent_signature_type,
    consent_snapshot = ap.consent_snapshot,
    consent_at = ap.consent_at,
    last_submitted_at = a.submitted_at,
    anonymized_at = case when ap.name = '[개인정보 삭제됨]' then ap.updated_at else null end
from public.recruitment_applicants ap
where ap.id = a.applicant_id
  and a.name is null;

-- ---------------------------------------------------------------------
-- 2) 상태 변경 기록 — recruitment_applications.status 가 바뀔 때마다 한 줄(트리거).
--    누가: 바꾸는 쪽이 status_changed_by + status_changed_at(=지금) 을 같이 넣습니다.
--          status_changed_at 을 새로 넣지 않은 변경은 '(기록 없음)' 으로 남깁니다
--          (예전 값이 다음 변경에 잘못 따라붙지 않게).
--    수정 재제출(상태는 그대로 submitted)은 앱이 직접 한 줄 넣습니다.
-- ---------------------------------------------------------------------
create table if not exists public.recruitment_status_logs (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.recruitment_applications(id) on delete cascade,
  from_status text,
  to_status text not null,
  changed_by text,
  changed_at timestamptz not null default now(),
  note text
);
create index if not exists recruitment_status_logs_app_idx
  on public.recruitment_status_logs (application_id, changed_at);
alter table public.recruitment_status_logs enable row level security;
-- 정책 없음 = anon·authenticated 접근 불가(service_role 만).

create or replace function public.recruitment_status_actor_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status is distinct from old.status
     and new.status_changed_at is not distinct from old.status_changed_at then
    new.status_changed_by := null;
    new.status_note := null;
  end if;
  return new;
end;
$$;

create or replace function public.recruitment_status_log_write()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then
      insert into public.recruitment_status_logs (application_id, from_status, to_status, changed_by, note)
      values (new.id, null, new.status, coalesce(new.status_changed_by, '(기록 없음)'), new.status_note);
    end if;
  elsif new.status is distinct from old.status then
    insert into public.recruitment_status_logs (application_id, from_status, to_status, changed_by, note)
    values (new.id, old.status, new.status, coalesce(new.status_changed_by, '(기록 없음)'), new.status_note);
  end if;
  return null;
end;
$$;

drop trigger if exists recruitment_status_actor_guard on public.recruitment_applications;
create trigger recruitment_status_actor_guard
  before update of status on public.recruitment_applications
  for each row execute function public.recruitment_status_actor_guard();

drop trigger if exists recruitment_status_log_write on public.recruitment_applications;
create trigger recruitment_status_log_write
  after insert or update of status on public.recruitment_applications
  for each row execute function public.recruitment_status_log_write();

-- ---------------------------------------------------------------------
-- 3) 수정 재제출 이력 — 다시 제출할 때 '직전 제출본'을 통째로 보관.
--    version 1 = 처음 제출본, 2 = 첫 수정 제출본 …(지금 지원서 행이 항상 최신본)
--    data: 지원서 화면 입력값 전부(사진·첨부 경로 포함) — 앱의 applicationSnapshot() 모양.
-- ---------------------------------------------------------------------
create table if not exists public.recruitment_application_versions (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.recruitment_applications(id) on delete cascade,
  version integer not null,
  data jsonb not null,
  submitted_at timestamptz,
  replaced_at timestamptz not null default now(),
  unique (application_id, version)
);
alter table public.recruitment_application_versions enable row level security;
-- 정책 없음 = service_role 만.


-- =====================================================================
-- [2단계 — 배포·화면 확인 뒤에 적용] 카카오 계정 행의 옛 개인정보 비우기
--   새 코드는 recruitment_applicants 에서 id·kakao_id·applicant_number 만 씁니다.
--   되돌릴 수 없습니다(1단계 복사가 끝났는지 먼저 확인:
--     select count(*) from recruitment_applications where name is null and status <> 'draft'; → 0 이어야 함)
-- =====================================================================
-- update public.recruitment_applicants
-- set name = null, name_hanja = null, birth_date = null, gender = null, address = null,
--     email = null, phone = null, photo_url = null,
--     education = '[]'::jsonb, licenses = '[]'::jsonb, career = '[]'::jsonb,
--     awards = '[]'::jsonb, trainings = '[]'::jsonb,
--     motivation = null, self_development = null, career_summary = null, philosophy = null,
--     documents = '{}'::jsonb,
--     consent_signature = null, consent_signature_type = null, consent_snapshot = null, consent_at = null,
--     updated_at = now();
