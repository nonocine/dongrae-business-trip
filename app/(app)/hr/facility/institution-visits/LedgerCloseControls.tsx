"use client";

// 기관방문 대장 › [○○년 대장 마감] / [마감 해제] — 관장·master 에게만 그려집니다(서버 액션도 isManagerAdmin 재확인).

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { closeInstitutionLedgerYear, reopenInstitutionLedgerYear } from "@/app/(app)/institution-visits/actions";
import { btnDanger, btnPrimary, noticeError, noticeSuccess } from "@/lib/ui";

export default function LedgerCloseControls({
  year,
  closed,
  visits,
  blockedReason,
}: {
  year: number;
  closed: boolean;
  visits: number;
  blockedReason: string | null; // 마감할 수 없는 사유(확인 필요 등) — 버튼은 그대로 두고 눌렀을 때 서버가 다시 확인
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const close = () => {
    if (blockedReason) {
      setMsg({ ok: false, text: blockedReason });
      return;
    }
    if (
      !confirm(
        `${year}년 기관방문 대장을 마감할까요?\n방문함 ${visits}건에 ${year}-001 부터 번호를 고정하고, 그 해 신청의 방문 상태·인원 수정을 막습니다.\n고치려면 [마감 해제](사유 기록)가 필요합니다.`,
      )
    )
      return;
    setMsg(null);
    start(async () => {
      const r = await closeInstitutionLedgerYear(year);
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      setMsg({ ok: true, text: `${year}년 대장을 마감했습니다 — ${r.count}건 번호 고정.` });
      router.refresh();
    });
  };

  const reopen = () => {
    const reason = prompt(`${year}년 대장 마감을 해제합니다. 사유를 적어 주세요(기록에 남습니다).`);
    if (reason == null) return;
    setMsg(null);
    start(async () => {
      const r = await reopenInstitutionLedgerYear(year, reason);
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      setMsg({ ok: true, text: `${year}년 대장 마감을 해제했습니다. 번호는 다시 화면 계산값으로 보입니다.` });
      router.refresh();
    });
  };

  return (
    <div className="flex flex-col items-end gap-1">
      {closed ? (
        <button type="button" className={btnDanger} disabled={pending} onClick={reopen}>
          {pending ? "처리 중…" : "마감 해제"}
        </button>
      ) : (
        <button type="button" className={btnPrimary} disabled={pending} onClick={close}>
          {pending ? "마감 중…" : `${year}년 대장 마감`}
        </button>
      )}
      {msg && <p className={`max-w-md text-left ${msg.ok ? noticeSuccess : noticeError}`}>{msg.text}</p>}
    </div>
  );
}
