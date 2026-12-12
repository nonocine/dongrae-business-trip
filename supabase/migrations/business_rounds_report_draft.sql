-- 회차 결과보고서 — 직원이 고친 글(개요·운영 내용·소감 발췌·사진 선택·평가). 숫자는 저장하지 않고 매번 다시 계산.
-- 2026-12-12 적용(Supabase apply_migration: business_rounds_report_draft).
alter table public.business_rounds add column if not exists report_draft jsonb;
comment on column public.business_rounds.report_draft is '회차 결과보고서 — 직원이 고친 글(개요·운영 내용·소감 발췌·사진 선택·평가). 숫자는 저장하지 않고 매번 다시 계산. 이름·명단 넣지 않음.';
