"use client";

// ERP 바로 실행 버튼 — 기관방문 대장·대관예약·관리자 대시보드에서 /admin/erp 와 같은 서버 액션을 그대로 씁니다.
//   * 관장·master 전용 — 화면은 isManagerAdmin 일 때만 이 컴포넌트를 그리고, 액션도 첫 줄에서 다시 확인합니다.
//   * 실행 중에는 두 버튼 모두 비활성(서버에서 몇 분 걸릴 수 있음), 끝나면 결과 요약 한 줄.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { backfillInstitutionVisits, syncErpNow } from "@/app/(app)/admin/erp/actions";
import { btnPrimary, noticeError, noticeSuccess } from "@/lib/ui";

export const ERP_API_LABEL: Record<string, string> = {
  employees: "직원",
  leaveBalances: "휴가 잔여",
  codes: "예산·수입 코드",
  duties: "근무(출장·휴가 등)",
  schedules: "일정",
  rentals: "대관",
  documents: "문서",
  transactions: "거래내역(회계)",
  expenditures: "지출결의(회계)",
  institutions: "기관방문 신청(홈페이지)",
};

export const BACKFILL_CONFIRM =
  "홈페이지 기관방문 신청을 첫 신청부터 전부 가져옵니다.\n" +
  "과거 신청은 슬랙 알림·공지 없이 저장만 하고, 이미 있는 신청은 홈페이지 내용만 갱신합니다(정리한 칸은 그대로).\n\n진행할까요?";

const btnSecondaryCls =
  "inline-flex h-10 items-center rounded-lg border border-line bg-card px-4 text-sm font-medium text-ink-body hover:bg-surface disabled:opacity-60 sm:h-[38px]";

export default function ErpQuickActions({
  backfill = false,
  focus,
  className = "",
}: {
  // [과거 자료 전체 가져오기] 버튼도 그릴지(기관방문 대장·관리자 대시보드).
  backfill?: boolean;
  // 결과 요약에서 건수를 자세히 보여 줄 API(예: 대관예약 화면은 'rentals').
  focus?: string;
  className?: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [running, setRunning] = useState<"sync" | "backfill" | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function syncNow() {
    setMsg(null);
    setRunning("sync");
    start(async () => {
      const r = await syncErpNow();
      setRunning(null);
      if (!r.ok) return setMsg({ ok: false, text: `동기화 실패: ${r.message}` });
      const failed = r.results.filter((x) => !x.ok).map((x) => ERP_API_LABEL[x.api] ?? x.api);
      const f = focus ? r.results.find((x) => x.api === focus) : null;
      const focusText = f
        ? ` ${ERP_API_LABEL[f.api] ?? f.api}: ${f.ok ? `${f.fetched}건 받음 · ${f.upserted}건 저장·갱신${f.removed ? ` · ${f.removed}건 사라짐 표시` : ""}` : `실패(${f.error ?? "오류"})`}.`
        : "";
      setMsg({
        ok: failed.length === 0,
        text:
          (failed.length === 0 ? `동기화했습니다(${r.results.length}개 API).` : `일부 실패: ${failed.join(", ")} — ERP 연동 상태에서 오류를 확인하세요.`) +
          focusText,
      });
      router.refresh();
    });
  }

  function backfillVisits() {
    if (!window.confirm(BACKFILL_CONFIRM)) return;
    setMsg(null);
    setRunning("backfill");
    start(async () => {
      const r = await backfillInstitutionVisits();
      setRunning(null);
      setMsg(
        r.ok
          ? { ok: true, text: `기관방문 과거 자료: ${r.fetched}건 받음 · ${r.upserted}건 저장·갱신${r.note ? ` (${r.note})` : ""}` }
          : { ok: false, text: `기관방문 과거 자료 가져오기 실패: ${r.message}` },
      );
      router.refresh();
    });
  }

  return (
    <div className={className}>
      <div className="flex flex-wrap items-center gap-2">
        {backfill && (
          <button
            type="button"
            className={btnSecondaryCls}
            disabled={pending}
            onClick={backfillVisits}
            title="ERP 기관방문 신청을 기간 없이 첫 신청부터 전부 받습니다(알림 없음)"
          >
            {running === "backfill" ? "가져오는 중…(최대 몇 분)" : "과거 자료 전체 가져오기"}
          </button>
        )}
        <button type="button" className={btnPrimary} disabled={pending} onClick={syncNow} title="ERP 전체를 지금 받습니다(/admin/erp 와 같음)">
          {running === "sync" ? "동기화 중…(최대 몇 분)" : "지금 동기화"}
        </button>
        <span className="text-[11px] text-ink-hint">관장·master 전용</span>
      </div>
      {msg && (
        <p role="status" className={`mt-2 ${msg.ok ? noticeSuccess : noticeError}`}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
