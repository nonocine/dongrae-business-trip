"use client";

// 결재판 단추 — 서버가 계산한 '지금 할 수 있는 동작'만 보입니다(서버에서 한 번 더 확인).
//   반려는 사유 필수, 승인·전결·대결·협조는 의견 선택. 첨부 받기 · 재기안.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Button from "@/app/components/Button";
import AutoGrowTextarea from "@/app/components/AutoGrowTextarea";
import { ACTION_LABEL, type ActionKind } from "@/lib/approval";
import { cardCls, labelCls, noticeError, noticeSuccess } from "@/lib/ui";
import { actOnApproval, openAttachment, resubmitApproval } from "../actions";

const ORDER: ActionKind[] = ["approve", "final", "proxy", "cooperate", "post_confirm", "reject", "withdraw", "submit"];
const CONFIRM: Partial<Record<ActionKind, string>> = {
  approve: "승인할까요?",
  final: "전결로 처리할까요? 뒤 결재자는 건너뛰고 문서가 완료됩니다.",
  proxy: "대결로 처리할까요? 부재자에게는 후결 요청이 갑니다.",
  reject: "반려할까요? 기안자에게 알림이 갑니다.",
  withdraw: "회수할까요? 결재가 멈추고 회수 문서가 됩니다.",
  post_confirm: "대결된 문서를 확인(후결)할까요?",
};

export default function BoardActions({
  docId,
  actions,
  canResubmit,
  attachments,
  proxyFor,
}: {
  docId: string;
  actions: ActionKind[];
  canResubmit: boolean;
  attachments: { path: string; name: string; size: number }[];
  proxyFor: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [comment, setComment] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const list = ORDER.filter((a) => actions.includes(a));
  const needsComment = list.some((a) => a !== "withdraw" && a !== "submit");

  const run = (a: ActionKind) => {
    if (a === "reject" && !comment.trim()) return setMsg({ ok: false, text: "반려 사유를 적어 주세요." });
    if (CONFIRM[a] && !window.confirm(CONFIRM[a])) return;
    start(async () => {
      setMsg(null);
      const r = await actOnApproval(docId, a, comment.trim() || null);
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      setComment("");
      setMsg({ ok: true, text: `${ACTION_LABEL[a]} 처리했습니다.${r.docNoLabel && (a === "approve" || a === "final" || a === "proxy") ? ` 문서번호 ${r.docNoLabel}` : ""}` });
      router.refresh();
    });
  };

  const download = (path: string) =>
    start(async () => {
      const r = await openAttachment(docId, path);
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      window.location.href = r.url;
    });

  const resubmit = () => {
    if (!window.confirm("이 문서를 복사해 새 임시저장 문서를 만들까요?")) return;
    start(async () => {
      const r = await resubmitApproval(docId);
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      router.push(`/approvals/new?id=${r.id}`);
    });
  };

  const label = (a: ActionKind) => (a === "proxy" && proxyFor ? `대결(${proxyFor} 대신)` : a === "cooperate" ? "협조 의견 내기" : ACTION_LABEL[a]);
  const variant = (a: ActionKind) => (a === "reject" || a === "withdraw" ? "danger" : a === "approve" || a === "final" || a === "proxy" || a === "post_confirm" || a === "cooperate" ? "primary" : "secondary");

  return (
    <>
      {attachments.length > 0 && (
        <section className={cardCls} aria-label="첨부">
          <h2 className="text-sm font-bold text-ink">첨부</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {attachments.map((a) => (
              <li key={a.path}>
                <button type="button" className="text-navy hover:underline" disabled={pending} onClick={() => download(a.path)}>
                  📎 {a.name}
                </button>
                <span className="ml-2 text-xs text-ink-muted">{Math.ceil(a.size / 1024).toLocaleString()}KB</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(list.length > 0 || canResubmit) && (
        <section className={`${cardCls} space-y-3`} aria-label="결재하기">
          {needsComment && (
            <label className={labelCls}>
              의견{list.includes("reject") ? " (반려할 때는 사유 필수)" : " (선택)"}
              <AutoGrowTextarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} minRows={2} className="mt-1 w-full rounded-lg border border-line bg-card px-3 py-2 text-sm" />
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            {list.map((a) => (
              <Button key={a} variant={variant(a)} disabled={pending} onClick={() => run(a)}>
                {label(a)}
              </Button>
            ))}
            {canResubmit && (
              <Button variant="secondary" disabled={pending} onClick={resubmit}>
                재기안(복사해서 다시 쓰기)
              </Button>
            )}
          </div>
        </section>
      )}
      {msg && <p className={msg.ok ? noticeSuccess : noticeError}>{msg.text}</p>}
    </>
  );
}
