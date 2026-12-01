-- =====================================================================
-- 채용 알림 기록 (2026-12) — 관장 슬랙 DM 중 '같은 사람·같은 공고 30분 안 다시 보내지 않기'
--   판단용. 지금은 로그인 알림(kind='login')만 씁니다.
--   · subject: 카카오 ID 를 그대로 두지 않고 sha256 해시(lib/recruitmentNotify).
--   · 표가 없어도 앱은 돌아갑니다(기록 조회 실패 → 알림은 보냄). 배포 전에 적용해 주세요.
-- =====================================================================

create table if not exists public.recruitment_notify_log (
  id uuid primary key default gen_random_uuid(),
  kind text not null,                -- 'login'
  posting_id uuid references public.recruitment_postings(id) on delete cascade,
  subject text not null,             -- 카카오 ID 해시
  ok boolean not null default true,  -- DM 성공 여부
  created_at timestamptz not null default now()
);

create index if not exists recruitment_notify_log_lookup_idx
  on public.recruitment_notify_log (kind, posting_id, subject, created_at desc);

alter table public.recruitment_notify_log enable row level security;
-- 정책 없음 = service_role 만.
