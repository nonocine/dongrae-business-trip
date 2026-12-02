-- =====================================================================
-- 홈페이지 기관방문 신청 연동(ERP API 10번 institutions) — 2026-12
--   * erp_institution_visits : ERP 기관방문 신청 복제. 신청번호(institution_visit_id) 기준.
--       - 신청자 연락처는 평문으로 두지 않습니다: applicant_tel_enc(AES-256-GCM, lib/credentialCrypto
--         encryptSecret — 직원 주민번호와 같은 키) + applicant_tel_mask(화면용 010-****-1234).
--       - raw 는 ERP 원본 1건에서 applicant_tel 을 뺀 것.
--       - first_seen_at/last_seen_at : 처음·마지막으로 응답에서 본 시각.
--       - removed_at : 아침 7시 전체 재확인에서 응답에 없으면(홈페이지에서 삭제) 표시.
--       - notified_at/notify_note : 새 신청 알림(슬랙) 중복 방지·결과. notice_id : 자동 공지.
--     RLS on + 정책 0개 → service_role(supabaseAdmin) 만 읽고 씁니다.
--   * announcements.expires_at·source : 자동 공지 내림(방문일 다음 날 0시) — 목록에서 숨김.
--   * sensitive_access_logs.field 에 'applicant_phone'(기관방문 신청자 연락처 [보기]) 추가.
--   재실행 안전(idempotent).
-- =====================================================================

create table if not exists public.erp_institution_visits (
  institution_visit_id bigint primary key,           -- 신청번호(ERP) — PK = unique
  institution_name   text,
  applicant_name     text,
  applicant_tel_enc  text,                           -- 암호문 "v1:iv:tag:cipher"
  applicant_tel_mask text,                           -- 010-****-1234
  visit_date         date,
  visit_time_text    text,
  person_count_text  text,
  purpose            text,
  registered_at      timestamptz,
  raw                jsonb,                          -- 연락처 뺀 ERP 원본
  first_seen_at      timestamptz not null default now(),
  last_seen_at       timestamptz not null default now(),
  removed_at         timestamptz,
  notified_at        timestamptz,
  notify_note        text,                           -- channel / dm(사유) / initial(첫 연동 — 알림 없음) / past …
  notice_id          uuid references public.announcements(id) on delete set null,
  synced_at          timestamptz not null default now()
);

create index if not exists erp_institution_visits_visit_date_idx
  on public.erp_institution_visits (visit_date);
create index if not exists erp_institution_visits_active_idx
  on public.erp_institution_visits (visit_date) where removed_at is null;

alter table public.erp_institution_visits enable row level security;
revoke all on public.erp_institution_visits from anon, authenticated;
grant select, insert, update, delete on public.erp_institution_visits to service_role;

-- 자동 공지 내림
alter table public.announcements add column if not exists expires_at timestamptz;
alter table public.announcements add column if not exists source text;  -- null = 직접 작성, 'institution_visit' = 기관방문 자동
create index if not exists announcements_expires_at_idx on public.announcements (expires_at);

-- 민감정보 열람 기록 — 기관방문 신청자 연락처
alter table public.sensitive_access_logs drop constraint if exists sensitive_access_logs_field_check;
alter table public.sensitive_access_logs
  add constraint sensitive_access_logs_field_check
  check (field = any (array['resident_number'::text, 'bank_account'::text, 'applicant_phone'::text]));
