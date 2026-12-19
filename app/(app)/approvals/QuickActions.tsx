"use client";

// 결재함 목록에서 바로 결재(2026-12 관장 요청) — [내용 보기](A4 미리보기 창) + 지금 할 수 있는 동작 단추.
//   서버가 동작을 한 번 더 확인합니다(actOnApproval). 반려는 사유가 필요해 결재판에서.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import PrintPreviewButton from "@/app/components/PrintPreviewButton";
import { ACTION_LABEL, type ActionKind } from "@/lib/approval";
import { actOnApproval } from "./actions";

const CONFIRM: Partial<Record<ActionKind, string>> = {
  approve: "승인할까요?",
  final: "전결로 처리할까요? 뒤 결재자는 건너뛰고 문서가 완료됩니다.",
  proxy: "대결로 처리할까요? 부재자에게는 후결 요청이 갑니다.",
  cooperate: "협조(의견 없이 확인)할까요?",
  post_confirm: "대결된 문서를 확인(후결)할까요?",
};

export default function QuickActions({ docId, actions }: { docId: string; actions: ActionKind[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = (a: ActionKind) => {
    if (CONFIRM[a] && !window.confirm(CONFIRM[a])) return;
    start(async () => {
      setMsg(null);
      const r = await actOnApproval(docId, a, null);
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      setMsg({ ok: true, text: `${ACTION_LABEL[a]} 완료` });
      router.refresh();
    });
  };
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-1.5">
        <PrintPreviewButton
          href={`/approval-print/${docId}`}
          label="내용 보기"
          className="rounded-md border border-line bg-white px-2.5 py-1 text-xs font-semibold text-ink-body hover:bg-surface"
        />
        {actions.map((a) => (
          <button
            key={a}
            type="button"
            disabled={pending}
            onClick={() => run(a)}
            className="rounded-md bg-navy px-2.5 py-1 text-xs font-bold text-white hover:bg-navy-strong disabled:opacity-50"
          >
            {pending ? "처리 중…" : ACTION_LABEL[a]}
          </button>
        ))}
      </div>
      {msg && <span className={`text-[11px] ${msg.ok ? "text-success" : "text-stamp"}`}>{msg.text}</span>}
    </div>
  );
}
