-- 2026-12-12 운영 적용됨(클라우드 Claude, apply_migration seal_issue_via_approval_engine).
-- 직인 증서 신청을 전자결재(결재판) 문서로 결재 — 추가만. 옛 신청·옛 함수(seal_submit_request 등)는 그대로.
--   seal_submit_with_document : 결재 문서(pending, doc_subtype = 'seal_'||doc_type)와 묶어 신청을 결재 대기로.
--   seal_sync_approval        : 결재 문서 상태를 신청에 반영(완료 = 발급번호, 반려·회수 = 따라감). 여러 번 불러도 같음.
-- 시험: 롤백 블록에서 pending→pending, 승인 후 issued·번호 연속·approvedBy·approvalDocNo 확인(2026-12-12).

create or replace function public.seal_submit_with_document(p_request_id uuid, p_doc_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.seal_requests%rowtype; d record;
begin
  select * into r from public.seal_requests where id = p_request_id for update;
  if not found then raise exception '신청을 찾을 수 없습니다.' using errcode = 'no_data_found'; end if;
  if r.status not in ('draft', 'rejected', 'withdrawn') then
    raise exception '이미 결재 중이거나 발급된 신청입니다.' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.seal_recipients x where x.request_id = r.id) then
    raise exception '대상자를 한 명 이상 넣어 주세요.' using errcode = 'check_violation';
  end if;
  select id, status, doc_subtype into d from public.approval_documents where id = p_doc_id;
  if not found or d.status <> 'pending' or d.doc_subtype <> 'seal_' || r.doc_type then
    raise exception '결재 문서가 올바르지 않습니다.' using errcode = 'check_violation';
  end if;
  update public.seal_requests set status = 'pending', approval_document_id = p_doc_id, current_approval_id = null where id = r.id;
end; $$;

create or replace function public.seal_sync_approval(p_request_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  r public.seal_requests%rowtype; d record; ln record; x record;
  y integer := extract(year from (now() at time zone 'Asia/Seoul'))::integer;
  n integer; first_n integer; lbl text; ts timestamptz := now();
begin
  select * into r from public.seal_requests where id = p_request_id for update;
  if not found then raise exception '신청을 찾을 수 없습니다.' using errcode = 'no_data_found'; end if;
  if r.approval_document_id is null or r.status <> 'pending' then return r.status; end if;
  select id, status, doc_no_label, completed_at into d from public.approval_documents where id = r.approval_document_id;
  if not found then return r.status; end if;
  if d.status = 'rejected' then
    update public.seal_requests set status = 'rejected' where id = r.id;
    return 'rejected';
  elsif d.status in ('withdrawn', 'canceled') then
    update public.seal_requests set status = 'withdrawn' where id = r.id;
    return 'withdrawn';
  elsif d.status <> 'approved' then
    return r.status;
  end if;
  select l.approver_name, l.approver_rank, l.acted_as into ln
    from public.approval_lines l
   where l.target_kind = 'document' and l.target_id = d.id and l.role = 'approve' and l.status = 'approved'
   order by l.decided_at desc nulls last, l.seq desc limit 1;
  insert into public.seal_number_counters (year) values (y) on conflict (year) do nothing;
  select c.next_seq into n from public.seal_number_counters c where c.year = y for update;
  first_n := n;
  for x in select s.id, s.recipient_name, s.items, s.body from public.seal_recipients s where s.request_id = r.id order by s.line_no
  loop
    lbl := '제' || y || '-' || case when n < 10 then '0' || n else n::text end || '호';
    update public.seal_recipients s
       set issue_year = y, issue_seq = n, issued_at = ts,
           snapshot = jsonb_build_object('issueLabel', lbl, 'docType', r.doc_type, 'title', r.title,
             'recipientName', x.recipient_name, 'items', x.items, 'body', x.body, 'certDate', r.cert_date,
             'certifier', '동래구청소년센터장', 'approvedBy', coalesce(ln.approver_name, ''), 'approvedRank', ln.approver_rank,
             'actedAs', ln.acted_as, 'approvalDocNo', d.doc_no_label, 'approvalDocId', d.id, 'issuedAt', ts)
     where s.id = x.id;
    n := n + 1;
  end loop;
  if n = first_n then raise exception '대상자가 없습니다.' using errcode = 'check_violation'; end if;
  update public.seal_number_counters set next_seq = n, updated_at = ts where year = y;
  update public.seal_requests set status = 'issued', issue_year = y, issued_at = ts where id = r.id;
  return 'issued';
end; $$;

revoke all on function public.seal_submit_with_document(uuid, uuid) from public, anon, authenticated;
revoke all on function public.seal_sync_approval(uuid) from public, anon, authenticated;
grant execute on function public.seal_submit_with_document(uuid, uuid) to service_role;
grant execute on function public.seal_sync_approval(uuid) to service_role;
create index if not exists seal_requests_approval_document_idx on public.seal_requests (approval_document_id) where approval_document_id is not null;
