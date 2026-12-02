-- =====================================================================
-- 채용 지원서 작성 이력 스냅샷 (2026-12 긴급 수정)
--   사고: [이전 지원서 불러오기]가 작성 중 지원서를 덮어쓰고 파일까지 지움 → 되돌릴 방법이 없었음.
--   · kind = 'autosave'             작성 중 지원서 자동 저장 때(같은 내용이면 건너뜀, 지원서마다 최근 10개)
--            'before_load_previous' [이전 지원서 불러오기] 직전 — 지원자 [되돌리기]가 이것으로 복구
--            'before_restore'       되돌리기·관리자 복구 직전(복구도 다시 되돌릴 수 있게)
--   · data = 지원서 입력값 스냅샷(lib/recruitmentApplicationData applicationSnapshot 모양, 파일은 경로만)
--   · 제출본 이력(recruitment_application_versions — version 번호, 관리자 '이전 제출본'·PDF)과
--     섞이지 않게 따로 둡니다.
--   · 개인정보 일괄 삭제(bulkAnonymizeApplicants) 때 이 공고 지원서의 행을 모두 지웁니다.
-- =====================================================================
create table if not exists public.recruitment_application_snapshots (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.recruitment_applications(id) on delete cascade,
  kind text not null check (kind in ('autosave', 'before_load_previous', 'before_restore')),
  data jsonb not null,
  content_hash text not null,
  created_at timestamptz not null default now()
);

create index if not exists recruitment_application_snapshots_app_idx
  on public.recruitment_application_snapshots (application_id, created_at desc);

alter table public.recruitment_application_snapshots enable row level security;
-- 정책 없음 = service_role 만(지원자·직원 화면은 모두 서버 액션 경유).
