-- =====================================================================
-- 전자결재 1단계(내부기안) — 결재 엔진 반영 함수 · 완료 문서 잠금 · 첨부 버킷.
--   ⚠️ 이 파일은 아직 적용되지 않았습니다(관리자가 검토 후 직접 적용).
--      적용 전에는 결재 동작(상신·승인·전결·대결·반려·협조·회수·후결 확인)이
--      "결재 엔진(DB 함수)이 아직 적용되지 않았습니다" 안내와 함께 막힙니다.
--
--   판단(누가 무엇을 할 수 있는가 · 다음 상태)은 서버 TS(lib/approval.ts — 단위 테스트
--   scripts/test-approval.ts)에서 하고, 이 함수는 그 결과를 '한 묶음(한 트랜잭션)'으로 반영합니다:
--     문서 잠금(for update) → 버전(updated_at) 확인(동시 처리 방지) → 결재 줄·문서 수정 →
--     (마지막 결재면) 문서번호 발번 '동래YY-N'(doc_number_next) → 이력(approval_events) → 감사(audit_logs).
-- =====================================================================

create or replace function public.approval_apply(
  p_doc uuid,
  p_version timestamptz,
  p_doc_patch jsonb,
  p_line_patches jsonb,
  p_events jsonb,
  p_audit jsonb,
  p_issue_number boolean
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  d public.approval_documents%rowtype;
  lp jsonb;
  ev jsonb;
  v_no integer;
  v_label text;
  v_now timestamptz := now();
begin
  select * into d from public.approval_documents where id = p_doc for update;
  if not found then raise exception 'approval_not_found'; end if;
  if p_version is not null and date_trunc('milliseconds', d.updated_at) <> date_trunc('milliseconds', p_version) then
    raise exception 'approval_conflict';
  end if;

  -- 번호 발번은 결재 줄 반영 전에(완료 문서 잠금 트리거가 줄 수정을 막기 전에) 문서 상태를 바꾸지 않도록
  --   줄 → 문서 순서로 반영합니다.
  for lp in select * from jsonb_array_elements(coalesce(p_line_patches, '[]'::jsonb)) loop
    update public.approval_lines l set
      status             = case when lp ? 'status' then lp->>'status' else l.status end,
      acted_as           = case when lp ? 'acted_as' then lp->>'acted_as' else l.acted_as end,
      is_delegated_final = case when lp ? 'is_delegated_final' then (lp->>'is_delegated_final')::boolean else l.is_delegated_final end,
      decided_at         = case when lp ? 'decided_at' then (lp->>'decided_at')::timestamptz else l.decided_at end,
      comment            = case when lp ? 'comment' then lp->>'comment' else l.comment end,
      stamp_path         = case when lp ? 'stamp_path' then lp->>'stamp_path' else l.stamp_path end,
      approver_driver_id = case when lp ? 'approver_driver_id' then (lp->>'approver_driver_id')::uuid else l.approver_driver_id end,
      approver_name      = case when lp ? 'approver_name' then lp->>'approver_name' else l.approver_name end,
      approver_rank      = case when lp ? 'approver_rank' then lp->>'approver_rank' else l.approver_rank end,
      proxy_for_driver_id= case when lp ? 'proxy_for_driver_id' then (lp->>'proxy_for_driver_id')::uuid else l.proxy_for_driver_id end,
      proxy_for_name     = case when lp ? 'proxy_for_name' then lp->>'proxy_for_name' else l.proxy_for_name end,
      post_confirmed_at  = case when lp ? 'post_confirmed_at' then (lp->>'post_confirmed_at')::timestamptz else l.post_confirmed_at end,
      skip_reason        = case when lp ? 'skip_reason' then lp->>'skip_reason' else l.skip_reason end,
      updated_at         = v_now
    where l.id = (lp->>'id')::uuid and l.target_kind = 'document' and l.target_id = p_doc;
    if not found then raise exception 'approval_line_mismatch'; end if;
  end loop;

  if p_issue_number then
    if d.doc_no is not null then raise exception 'approval_already_numbered'; end if;
    v_no := public.doc_number_next('app', d.fiscal_year, d.doc_type);
    v_label := '동래' || lpad((d.fiscal_year % 100)::text, 2, '0') || '-' || v_no::text;  -- ERP 와 같은 '동래YY-N'(예: 동래26-1486)
  end if;

  update public.approval_documents x set
    status       = case when p_doc_patch ? 'status' then p_doc_patch->>'status' else x.status end,
    submitted_at = case when p_doc_patch ? 'submitted_at' then (p_doc_patch->>'submitted_at')::timestamptz else x.submitted_at end,
    completed_at = case when p_doc_patch ? 'completed_at' then (p_doc_patch->>'completed_at')::timestamptz else x.completed_at end,
    withdrawn_at = case when p_doc_patch ? 'withdrawn_at' then (p_doc_patch->>'withdrawn_at')::timestamptz else x.withdrawn_at end,
    doc_no       = coalesce(v_no, x.doc_no),
    doc_no_label = coalesce(v_label, x.doc_no_label),
    updated_at   = v_now
  where x.id = p_doc;

  for ev in select * from jsonb_array_elements(coalesce(p_events, '[]'::jsonb)) loop
    insert into public.approval_events (document_id, line_id, action, actor_driver_id, actor_name, comment)
    values (p_doc, nullif(ev->>'line_id', '')::uuid, ev->>'action', nullif(ev->>'actor_driver_id', '')::uuid,
            ev->>'actor_name', ev->>'comment');
  end loop;
  if v_no is not null then
    insert into public.approval_events (document_id, action, actor_name, comment)
    values (p_doc, 'number', '시스템', v_label);
  end if;

  if p_audit is not null then
    insert into public.audit_logs (actor_driver_id, actor_name, action, target_table, target_id, summary, before_data, after_data)
    values (nullif(p_audit->>'actor_driver_id', '')::uuid, p_audit->>'actor_name', p_audit->>'action',
            'approval_documents', p_doc::text,
            coalesce(p_audit->>'summary', '') || coalesce(' · ' || v_label, ''),
            jsonb_build_object('status', d.status),
            jsonb_build_object('status', coalesce(p_doc_patch->>'status', d.status), 'lines', p_line_patches));
  end if;

  return jsonb_build_object('doc_no', v_no, 'doc_no_label', v_label, 'updated_at', v_now);
end $$;

revoke all on function public.approval_apply(uuid, timestamptz, jsonb, jsonb, jsonb, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.approval_apply(uuid, timestamptz, jsonb, jsonb, jsonb, jsonb, boolean) to service_role;

-- 완료(approved) 문서는 내용 수정 금지 — 제목·본문·첨부·공개·보존·기안자·번호·상태.
create or replace function public.approval_documents_lock_done()
returns trigger language plpgsql set search_path to 'public' as $$
begin
  if old.status = 'approved' and (
       new.title is distinct from old.title or new.body is distinct from old.body
    or new.body_fields is distinct from old.body_fields or new.attachments is distinct from old.attachments
    or new.visibility is distinct from old.visibility or new.retention is distinct from old.retention
    or new.drafter_driver_id is distinct from old.drafter_driver_id
    or new.doc_no is distinct from old.doc_no or new.status is distinct from old.status
  ) then
    raise exception 'approval_document_locked';
  end if;
  return new;
end $$;
drop trigger if exists approval_documents_lock_done on public.approval_documents;
create trigger approval_documents_lock_done before update on public.approval_documents
  for each row execute function public.approval_documents_lock_done();

-- 결재 줄도 완료 문서에서는 결재 결과를 바꾸지 못함(후결 확인 post_confirmed_at · 협조 의견은 허용).
create or replace function public.approval_lines_lock_done()
returns trigger language plpgsql set search_path to 'public' as $$
declare st text;
begin
  if old.target_kind = 'document' and old.role <> 'cooperate' then
    select status into st from public.approval_documents where id = old.target_id;
    if st = 'approved' and (
         new.status is distinct from old.status or new.approver_driver_id is distinct from old.approver_driver_id
      or new.decided_at is distinct from old.decided_at or new.acted_as is distinct from old.acted_as
      or new.seq is distinct from old.seq or new.role is distinct from old.role
    ) then
      raise exception 'approval_line_locked';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists approval_lines_lock_done on public.approval_lines;
create trigger approval_lines_lock_done before update on public.approval_lines
  for each row execute function public.approval_lines_lock_done();

-- 첨부 파일 — 비공개 버킷(서버가 서명 URL 로만 내줌). 한 파일 20MB.
insert into storage.buckets (id, name, public, file_size_limit)
values ('approval-files', 'approval-files', false, 20971520)
on conflict (id) do nothing;
