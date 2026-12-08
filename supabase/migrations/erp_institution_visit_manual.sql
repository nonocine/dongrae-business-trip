-- =====================================================================
-- 기관방문 대장 — 직접 등록(홈페이지 신청 없이 온 방문·과거 기록, 2026-12).
--   * source: 'homepage'(기본, ERP 동기화) | 'manual'(직원이 직접 등록·엑셀 올리기).
--   * 직접 등록 신청번호는 음수 일련번호(-1, -2 …) — 홈페이지 번호(양수)와 겹치지 않습니다.
--     번호를 빼고 insert 하면 기본값(-nextval)으로 매겨지고, ERP 동기화는 늘 번호를 넣으므로 영향 없음.
--   * source 와 번호 부호는 항상 짝(manual ⇔ 음수) — 동기화는 양수 번호만 읽고 삭제 표시합니다.
--   * created_by: 직접 등록한 직원 이름(홈페이지 신청은 null).
--   재실행 안전(idempotent).
-- =====================================================================

alter table public.erp_institution_visits add column if not exists source     text not null default 'homepage';
alter table public.erp_institution_visits add column if not exists created_by text;

alter table public.erp_institution_visits drop constraint if exists erp_institution_visits_source_check;
alter table public.erp_institution_visits
  add constraint erp_institution_visits_source_check
  check (source in ('homepage', 'manual') and ((source = 'manual') = (institution_visit_id < 0)));

create sequence if not exists public.erp_institution_visit_manual_seq as bigint start with 1 increment by 1 minvalue 1;
alter sequence public.erp_institution_visit_manual_seq owned by public.erp_institution_visits.institution_visit_id;

alter table public.erp_institution_visits
  alter column institution_visit_id set default -nextval('public.erp_institution_visit_manual_seq');

create index if not exists erp_institution_visits_source_idx
  on public.erp_institution_visits (source) where source = 'manual';
