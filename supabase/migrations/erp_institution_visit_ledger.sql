-- =====================================================================
-- 기관방문 대장 — 정리 칸(2026-12 관장 지시). erp_institution_visits 에 직원이 정리하는 칸을 더합니다.
--   * 홈페이지(ERP) 동기화는 이 칸들을 덮어쓰지 않습니다(lib/erp/institutionSync).
--     - persons_auto 만 예외: 홈페이지 인원 글자가 바뀌면 다시 뽑습니다(직원이 고치는 값은 persons_actual).
--     - purpose_category·org_type 은 비어 있을 때만 자동 추정으로 채웁니다(직원이 고친 값은 그대로).
--   * visit_status: scheduled(예정, 기본) / visited(방문함) / cancelled(취소) / no_show(노쇼) / test(시험 신청).
--     방문일이 지났는데 scheduled 면 화면·확인할 일에서 '확인 필요'.
--   * 사업실적 '회의 및 기관방문' 자동 행은 visited 만, 인원은 persons_actual → 없으면 persons_auto.
--   재실행 안전(idempotent).
-- =====================================================================

alter table public.erp_institution_visits add column if not exists persons_auto     integer;
alter table public.erp_institution_visits add column if not exists persons_actual   integer;
alter table public.erp_institution_visits add column if not exists visit_status     text not null default 'scheduled';
alter table public.erp_institution_visits add column if not exists purpose_category text;
alter table public.erp_institution_visits add column if not exists org_type         text;
alter table public.erp_institution_visits add column if not exists reviewed_by      text;        -- 정리한 직원 이름
alter table public.erp_institution_visits add column if not exists reviewed_at      timestamptz;
alter table public.erp_institution_visits add column if not exists staff_note       text;

alter table public.erp_institution_visits drop constraint if exists erp_institution_visits_visit_status_check;
alter table public.erp_institution_visits
  add constraint erp_institution_visits_visit_status_check
  check (visit_status in ('scheduled', 'visited', 'cancelled', 'no_show', 'test'));

alter table public.erp_institution_visits drop constraint if exists erp_institution_visits_purpose_category_check;
alter table public.erp_institution_visits
  add constraint erp_institution_visits_purpose_category_check
  check (purpose_category is null or purpose_category in ('견학', '협약', '회의', '교육·연수', '행사', '기타'));

alter table public.erp_institution_visits drop constraint if exists erp_institution_visits_org_type_check;
alter table public.erp_institution_visits
  add constraint erp_institution_visits_org_type_check
  check (org_type is null or org_type in ('학교', '대학', '청소년기관', '행정기관', '복지기관', '민간·기업', '기타'));

alter table public.erp_institution_visits drop constraint if exists erp_institution_visits_persons_check;
alter table public.erp_institution_visits
  add constraint erp_institution_visits_persons_check
  check ((persons_auto is null or persons_auto >= 0) and (persons_actual is null or persons_actual >= 0));

-- 확인 필요(지난 방문 + scheduled) 조회용.
create index if not exists erp_institution_visits_status_date_idx
  on public.erp_institution_visits (visit_status, visit_date) where removed_at is null;

-- 기존 5건(신청번호 34~38) — 자동 값 채우기. 값은 lib/erp/institutionClassify 규칙으로 계산한 결과입니다.
--   (과거 전체 가져오기로 들어오는 신청은 코드가 저장할 때 채웁니다. 이미 채워진 칸은 건드리지 않음.)
--   37번(기관명 'ㅇ'·목적 '아')은 시험 신청 '후보'일 뿐 visit_status 를 바꾸지 않습니다(화면에서 직원이 확정).
update public.erp_institution_visits as v
   set persons_auto     = coalesce(v.persons_auto, x.persons_auto),
       org_type         = coalesce(v.org_type, x.org_type),
       purpose_category = coalesce(v.purpose_category, x.purpose_category)
  from (values
    (34::bigint, 12, '청소년기관', '견학'),   -- 광주청소년활동진흥센터 · "12명"
    (35::bigint, 20, '청소년기관', '견학'),   -- 구미 강동청소년문화의집·선산청소년수련관 · "20명내외"
    (36::bigint,  7, '대학',       '견학'),   -- 동명대학교 상담·임상심리학과 · "7명"
    (37::bigint,  3, '기타',       '기타'),   -- 'ㅇ' / '아' · "3" — 시험 신청 후보(표시만)
    (38::bigint,  7, '청소년기관', '견학')    -- 군산시청소년문화의집 · "7명"
  ) as x(id, persons_auto, org_type, purpose_category)
 where v.institution_visit_id = x.id;
