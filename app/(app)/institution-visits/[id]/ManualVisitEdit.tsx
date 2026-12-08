"use client";

// 기관방문 상세 — 직접 등록 기록의 내용 수정·삭제(M0·facility, 마감된 해는 불가 — 서버가 다시 확인).

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { deleteManualInstitutionVisit, updateManualInstitutionVisit } from "@/app/(app)/institution-visits/manualActions";
import { ManualVisitForm } from "@/app/(app)/hr/facility/institution-visits/ManualVisitTools";
import type { ManualInput } from "@/lib/erp/institutionManual";
import { btnDanger, btnSecondary, noticeError, noticeSuccess, noticeWarning } from "@/lib/ui";

export default function ManualVisitEdit({ visitId, initial, lockedReason }: { visitId: number; initial: ManualInput; lockedReason: string | null }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "warn" | "err"; text: string } | null>(null);
  const [pending, start] = useTransition();

  const save = (input: ManualInput) => {
    setMsg(null);
    start(async () => {
      const r = await updateManualInstitutionVisit(visitId, input);
      if (!r.ok) return setMsg({ kind: "err", text: r.message });
      setMsg(r.resultNote ? { kind: "warn", text: `저장했습니다. 사업실적: ${r.resultNote}` } : { kind: "ok", text: "저장했습니다." });
      setEditing(false);
      router.refresh();
    });
  };

  const remove = () => {
    if (!confirm("이 직접 등록 기록을 지울까요? 대장·통계·사업실적에서도 빠집니다.")) return;
    setMsg(null);
    start(async () => {
      const r = await deleteManualInstitutionVisit(visitId);
      if (!r.ok) return setMsg({ kind: "err", text: r.message });
      router.push("/hr/facility/institution-visits?tab=list");
      router.refresh();
    });
  };

  return (
    <div className="space-y-2">
      {lockedReason && <p className={noticeWarning}>{lockedReason}</p>}
      {msg && <p className={msg.kind === "ok" ? noticeSuccess : msg.kind === "warn" ? noticeWarning : noticeError}>{msg.text}</p>}
      {editing ? (
        <ManualVisitForm initial={initial} submitLabel={pending ? "저장 중…" : "저장"} onSubmit={save} onCancel={() => setEditing(false)} />
      ) : (
        <div className="flex gap-2">
          <button type="button" className={btnSecondary} disabled={pending || !!lockedReason} onClick={() => setEditing(true)}>
            내용 수정
          </button>
          <button type="button" className={btnDanger} disabled={pending || !!lockedReason} onClick={remove}>
            {pending ? "처리 중…" : "삭제"}
          </button>
        </div>
      )}
    </div>
  );
}
