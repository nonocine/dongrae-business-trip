-- =====================================================================
-- 채용 업그레이드 2차 (2026-12) — 지원자·심사위원별 채용 문자 기록
--   · 발송 자체와 전체 문자 이력은 기존 sms_send_logs(lib/sms/sendOne)에 그대로 남습니다.
--     이 표는 '어느 지원서(또는 위원)에 어떤 서식을 보냈는지'만 — 지원자 상세의 문자 이력,
--     같은 지원자에게 같은 서식을 두 번 보내려 할 때의 경고에 씁니다.
--   · 받는 번호는 저장하지 않습니다.
--   · 지원자 개인정보 삭제(익명화) 때 text_body 를 비웁니다(앱).
--   적용: 배포 전. 표가 없어도 앱은 열리지만(문자 기록만 안 남음) 먼저 적용해 주세요.
-- =====================================================================

create table if not exists public.recruitment_sms_logs (
  id uuid primary key default gen_random_uuid(),
  application_id uuid references public.recruitment_applications(id) on delete cascade,
  judge_id uuid references public.recruitment_judges(id) on delete set null,
  template text not null,          -- receipt · screening_result · interview_notice · final_result · judge_login
  text_body text,
  ok boolean not null,
  error text,
  sent_by text,                    -- 보낸 사람 이름(자동 발송은 '자동(지원서 제출)')
  created_at timestamptz not null default now()
);

create index if not exists recruitment_sms_logs_app_idx
  on public.recruitment_sms_logs (application_id, template);

alter table public.recruitment_sms_logs enable row level security;
-- 정책 없음 = anon·authenticated 접근 불가(service_role 만).
