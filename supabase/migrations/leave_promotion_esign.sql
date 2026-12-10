-- =====================================================================
-- 연차 사용촉진 — 종이 수령본 일괄 등록 + 전자 촉구·서명 (2026-12)
--   * 전자서명은 delivery_method 를 바꾸지 않고 esign_* 칸에만 남깁니다.
--     (완료 근거는 여전히 종이 수령본(paper) 또는 ERP 문서(erp). 전자서명본을 완료로
--      인정할지는 settings.leave_esign_counts_as_evidence — 기본 'false')
--   * 서명 IP·기기는 기존 ack_ip·ack_ua 칸, 서명 시각은 esign_signed_at(+acknowledged_at).
--   * esign_reminders : 자동 재알림 기록 ["d3","d7"] — 같은 회차를 두 번 보내지 않게.
--   * esign_send_log  : 발송·재알림 결과 [{at, kind, mail, sms, by}] (번호·주소는 남기지 않음).
-- =====================================================================

alter table public.leave_promotion_notices
  add column if not exists esign_sent_at   timestamptz,
  add column if not exists esign_sent_by   text,
  add column if not exists esign_signed_at timestamptz,
  add column if not exists esign_pdf_path  text,
  add column if not exists esign_reminders jsonb not null default '[]'::jsonb,
  add column if not exists esign_send_log  jsonb not null default '[]'::jsonb;

-- 미서명 재알림 조회용(보낸 뒤 아직 서명 안 한 건).
create index if not exists leave_promotion_notices_esign_pending_idx
  on public.leave_promotion_notices (esign_sent_at)
  where esign_sent_at is not null and esign_signed_at is null;

insert into public.settings (key, value)
values ('leave_esign_counts_as_evidence', 'false')
on conflict (key) do nothing;
