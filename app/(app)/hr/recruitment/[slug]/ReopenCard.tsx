"use client";

import { useState, useTransition } from "react";
import { cardCls, noticeError, noticeSuccess } from "@/lib/ui";
import { REOPEN_REASON_MAX, reopenBlockReason } from "@/lib/recruitmentReopen";
import { reopenApplicationForAdmin, sendReopenSmsForAdmin } from "./reopenActions";

// =====================================================================
// [작성 중으로 되돌리기] — 지원자 상세 오른쪽 (2026-12, 제출 후 지원자 수정 불가의 예외)
//   관장·부장만 · 마감 전 · 서류 점수 입력 전 · 사유 필수.
//   되돌린 뒤 지원자에게 보낼 문자 문구를 보여 주고, 확인하면 보냅니다(취소하면 안 보냄).
//   되돌리면 지원자 목록에서 빠지고 '작성 중 지원서' 목록으로 옮겨 갑니다.
// =====================================================================
export function ReopenCard({
  slug,
  applicationId,
  applicantName,
  status,
  applicationEnd,
  screeningScoreCount,
  canManageAuth,
}: {
  slug: string;
  applicationId: string;
  applicantName: string;
  status: string;
  applicationEnd: string;
  screeningScoreCount: number;
  canManageAuth: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  if (!canManageAuth || status !== "submitted") return null;
  const block = reopenBlockReason({ isM0: true, status, applicationEnd, screeningScoreCount });

  function submit() {
    const r = reason.trim();
    const err = reopenBlockReason({ isM0: true, status, applicationEnd, screeningScoreCount, reason: r });
    if (err) {
      setMsg({ ok: false, text: err });
      return;
    }
    if (
      !confirm(
        `${applicantName || "이 지원자"}님 지원서를 작성 중으로 되돌릴까요?\n\n` +
          "· 지금 제출본은 이전 제출본으로 보관됩니다.\n" +
          "· 지원자가 마감 전까지 다시 고쳐서 제출해야 지원자 목록에 다시 나옵니다."
      )
    )
      return;
    setMsg(null);
    startTransition(async () => {
      const res = await reopenApplicationForAdmin(slug, applicationId, r);
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      if (res.smsSkip) {
        alert(`작성 중으로 되돌렸습니다.\n문자는 보내지 못합니다: ${res.smsSkip}\n지원자에게 따로 알려 주세요.`);
        return;
      }
      const send = confirm(
        `작성 중으로 되돌렸습니다. 지원자에게 아래 문자를 보낼까요?\n\n${res.smsText}\n\n[확인] 보내기 · [취소] 보내지 않기`
      );
      if (!send) {
        alert("문자는 보내지 않았습니다. 지원자에게 따로 알려 주세요.");
        return;
      }
      const s = await sendReopenSmsForAdmin(slug, applicationId);
      alert(s.ok ? "문자를 보냈습니다(문자 이력에 남았습니다)." : `문자를 보내지 못했습니다: ${s.message}`);
    });
  }

  return (
    <section className={cardCls}>
      <h3 className="text-sm font-semibold text-ink">작성 중으로 되돌리기</h3>
      <p className="mt-1 text-xs text-ink-muted">
        제출한 지원서는 지원자가 고칠 수 없습니다. 지원자가 수정을 요청하면 사유를 적고 되돌려 주세요.
        (관장·부장만 · 접수 마감 전 · 서류 점수 입력 전)
      </p>
      {block ? (
        <p className="mt-2 text-xs text-ink-muted">지금은 되돌릴 수 없습니다 — {block}</p>
      ) : !open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-2 rounded-md border border-line px-3 py-1.5 text-xs font-semibold text-ink hover:bg-surface"
        >
          작성 중으로 되돌리기
        </button>
      ) : (
        <div className="mt-2 space-y-2">
          <label className="block text-xs font-semibold text-ink">
            사유 (필수)
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={REOPEN_REASON_MAX}
              rows={3}
              placeholder="예: 지원자 전화 요청 — 자격증 사본을 잘못 올림"
              className="mt-1 w-full rounded-md border border-line px-2 py-1.5 text-xs font-normal"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={submit}
              disabled={pending || !reason.trim()}
              className="rounded-md bg-navy px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              {pending ? "처리 중…" : "되돌리기"}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setReason("");
                setMsg(null);
              }}
              disabled={pending}
              className="rounded-md border border-line px-3 py-1.5 text-xs text-ink"
            >
              취소
            </button>
          </div>
        </div>
      )}
      {msg && <p className={`mt-2 ${msg.ok ? noticeSuccess : noticeError}`}>{msg.text}</p>}
    </section>
  );
}
