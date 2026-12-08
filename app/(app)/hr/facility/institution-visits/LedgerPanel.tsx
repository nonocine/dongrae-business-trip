// 기관방문 대장 › [대장] 하위 탭 — 연도별 방문함 목록(서버에서 그림).
//   번호: 마감 전 = 화면 계산값, 마감 후 = 저장된 번호(ledger_no). 마감·해제는 관장·master(LedgerCloseControls).
//   신청자 이름·연락처는 싣지 않습니다.

import Link from "next/link";
import { ledgerSummaryText, ledgerVisitLabel, type LedgerEntry, type LedgerSummary } from "@/lib/erp/institutionLedger";
import type { LedgerYearState } from "@/lib/erp/institutionView";
import { badgeNavy, badgeNeutral, badgeSuccess, btnSecondary, cardCls, noticeWarning, tableHeadCls, tableRowCls } from "@/lib/ui";
import LedgerCloseControls from "@/app/(app)/hr/facility/institution-visits/LedgerCloseControls";

const kstDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" }) : "");

export default function LedgerPanel({
  year,
  entries,
  summary,
  state,
  closeReady,
  canManage,
  needsCheck,
  upcoming,
}: {
  year: number;
  entries: LedgerEntry[];
  summary: LedgerSummary;
  state: LedgerYearState | null;
  closeReady: boolean;
  canManage: boolean;
  needsCheck: number;
  upcoming: number;
}) {
  const closed = !!state?.closed;
  const blockedReason = !closeReady
    ? "대장 마감 칸이 아직 준비되지 않았습니다(관리자 SQL 적용 필요)."
    : needsCheck > 0
      ? `확인 필요 ${needsCheck}건을 먼저 정리해야 마감할 수 있습니다([신청 목록] 탭).`
      : upcoming > 0
        ? `아직 방문일이 오지 않은 예정 신청 ${upcoming}건이 있어 마감할 수 없습니다.`
        : null;
  const fromApp = entries.filter((e) => e.personsFromApplication).length;

  return (
    <section className={cardCls}>
      <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex flex-wrap items-center gap-2 text-lg font-bold text-ink">
            {year}년 기관방문 대장
            {closed ? <span className={badgeSuccess}>마감됨</span> : <span className={badgeNeutral}>마감 전</span>}
          </h3>
          <p className="mt-0.5 text-sm font-semibold text-navy">{ledgerSummaryText(summary)}</p>
          <p className="text-[11px] text-ink-hint">
            {closed
              ? `${kstDate(state?.closedAt ?? null)} ${state?.closedBy ?? ""} 마감 · 번호 고정 ${state?.closedCount ?? entries.length}건 · 그 해 방문 상태·인원 수정 막힘`
              : "방문함으로 정리된 신청만 방문일 → 신청번호 순. 번호는 마감 전까지 화면 계산값입니다."}
            {state?.reopenReason && ` · 마지막 마감 해제 ${kstDate(state.reopenedAt)} ${state.reopenedBy ?? ""}: ${state.reopenReason}`}
          </p>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <a href={`/hr/facility/institution-visits/ledger-export?year=${year}&format=xlsx`} className={btnSecondary}>
            대장 엑셀
          </a>
          <a href={`/hr/facility/institution-visits/ledger-export?year=${year}&format=pdf`} className={btnSecondary}>
            대장 PDF
          </a>
          {canManage && <LedgerCloseControls year={year} closed={closed} visits={summary.visits} blockedReason={blockedReason} />}
        </div>
      </div>
      {!closed && needsCheck > 0 && (
        <p className={`mb-2 ${noticeWarning}`}>
          확인 필요 {needsCheck}건 — 방문일이 지난 신청이에요. 실제로 왔는지 표시해야 대장·사업실적·통계에 들어갑니다.{" "}
          <Link href={`/hr/facility/institution-visits?year=${year}&tab=list&status=needs_check`} className="font-semibold underline">
            정리하러 가기
          </Link>
        </p>
      )}

      {entries.length === 0 ? (
        <p className="py-6 text-center text-sm text-ink-hint">{year}년에 방문함으로 정리된 기관방문이 없습니다.</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead>
                <tr className={tableHeadCls}>
                  <th className="px-2 py-2">번호</th>
                  <th className="px-2 py-2">방문일</th>
                  <th className="px-2 py-2">기관명</th>
                  <th className="px-2 py-2">기관유형</th>
                  <th className="px-2 py-2">목적 분류</th>
                  <th className="px-2 py-2 text-right">인원</th>
                  <th className="px-2 py-2">구분</th>
                  <th className="px-2 py-2">담당자</th>
                  <th className="px-2 py-2">비고</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id} className={`${tableRowCls} text-ink-body`}>
                    <td className="whitespace-nowrap px-2 py-2 font-mono text-xs">{e.no || "-"}</td>
                    <td className="whitespace-nowrap px-2 py-2 text-xs">{ledgerVisitLabel(e)}</td>
                    <td className="px-2 py-2">
                      <Link href={`/institution-visits/${e.id}`} className="font-semibold text-navy hover:underline">
                        {e.institutionName}
                      </Link>
                      {e.manual && <span className={`ml-1.5 ${badgeNavy}`}>직접 등록</span>}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-xs">{e.orgType}</td>
                    <td className="whitespace-nowrap px-2 py-2 text-xs">{e.purposeCategory}</td>
                    <td className="whitespace-nowrap px-2 py-2 text-right">
                      {e.persons}
                      {e.personsFromApplication && (
                        <span className="ml-0.5 text-[10px] text-ink-hint" title="실제 인원이 비어 신청 인원을 씀">
                          신청
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-xs">{e.youth ? "청소년" : "기타"}</td>
                    <td className="whitespace-nowrap px-2 py-2 text-xs">{e.reviewedBy ?? "-"}</td>
                    <td className="max-w-[18rem] px-2 py-2 text-xs">{e.staffNote ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11px] text-ink-hint">
            인원은 실제 인원, 비어 있으면 신청 인원(&lsquo;신청&rsquo; 표시{fromApp ? ` ${fromApp}건` : ""}). 청소년 = 기관유형 학교·대학(사업실적과 같은 기준). 출력물에는 신청자 이름·연락처가 들어가지 않습니다.
          </p>
        </>
      )}
    </section>
  );
}
