-- =====================================================================
-- 기관방문 대장 — 연도별 대장 번호·연말 마감(2026-12 관장 지시).
--   * 대장 = visit_status 'visited'(방문함)만, 연도 안에서 방문일 → 신청번호 순으로 "2026-001".
--   * 마감 전: 번호는 화면에서 계산(저장 안 함).
--   * [○○년 대장 마감](관장·master): 그 해 방문함 신청에 번호를 고정 저장(ledger_no)하고,
--     그 해 신청 전부 ledger_closed = true. 마감된 해는 방문 상태·인원 수정이 막힙니다.
--   * [마감 해제](관장·master, 사유 필수): ledger_closed = false. 저장된 번호는 남겨 두고(기록),
--     화면은 다시 계산값을 씁니다. 다시 마감하면 번호를 새로 매겨 덮어씁니다.
--   * 해별 마감 상태·이력은 erp_institution_visit_ledger_years(서버 전용, RLS 켬·정책 없음).
--   * 홈페이지(ERP) 동기화는 이 칸들을 건드리지 않습니다(lib/erp/institutionSync).
--   재실행 안전(idempotent).
-- =====================================================================

alter table public.erp_institution_visits add column if not exists ledger_no     text;     -- "2026-001" (마감 때 고정)
alter table public.erp_institution_visits add column if not exists ledger_closed boolean not null default false;

alter table public.erp_institution_visits drop constraint if exists erp_institution_visits_ledger_no_check;
alter table public.erp_institution_visits
  add constraint erp_institution_visits_ledger_no_check
  check (ledger_no is null or ledger_no ~ '^[0-9]{4}-[0-9]{3,}$');

create index if not exists erp_institution_visits_ledger_no_idx
  on public.erp_institution_visits (ledger_no) where ledger_no is not null;

create table if not exists public.erp_institution_visit_ledger_years (
  year          integer primary key check (year between 2000 and 2100),
  closed        boolean not null default false,
  closed_at     timestamptz,
  closed_by     text,            -- 마감한 사람 이름
  closed_count  integer,         -- 마감 때 번호를 매긴 방문 건수
  reopened_at   timestamptz,
  reopened_by   text,
  reopen_reason text,            -- 마지막 마감 해제 사유
  history       jsonb not null default '[]'::jsonb, -- [{action:'close'|'reopen', at, by, count?, reason?}]
  updated_at    timestamptz not null default now()
);

alter table public.erp_institution_visit_ledger_years enable row level security;
