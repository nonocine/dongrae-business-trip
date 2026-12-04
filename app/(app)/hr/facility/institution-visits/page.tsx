import Link from "next/link";
import { redirect } from "next/navigation";
import { resolveFacilityAccess } from "@/lib/facilityAccess";
import { isManagerAdmin } from "@/app/actions";
import ErpQuickActions from "@/app/(app)/admin/erp/ErpQuickActions";
import { listInstitutionVisits, rentalVisitDates, type InstitutionVisitListRow } from "@/lib/erp/institutionView";
import { erpLastSyncedAt } from "@/lib/erp/view";
import { dayLabel, kstTodayYmd } from "@/lib/erp/duty";
import { lastPageOf, parsePageParams } from "@/lib/paging";
import {
  ORG_TYPES,
  PURPOSE_CATEGORIES,
  VISIT_STATUSES,
  VISIT_STATUS_LABEL,
  isOrgType,
  isPurposeCategory,
  isVisitStatus,
  visitPersons,
} from "@/lib/erp/institutionClassify";
import { computeVisitStats, visitYears } from "@/lib/erp/institutionStats";
import { badgeDanger, badgeNeutral, badgeSuccess, badgeWarning, btnSecondary, cardCls, inputCls, tableHeadCls, tableRowCls } from "@/lib/ui";
import Pager from "@/app/components/Pager";
import ErpNote from "@/app/components/ErpNote";
import UrlTabs from "@/app/components/UrlTabs";
import VisitStatsPanel from "@/app/(app)/hr/facility/institution-visits/VisitStatsPanel";
import {
  VisitBulkProvider,
  VisitBulkToolbar,
  VisitRowCheckbox,
  VisitRowStatusSelect,
  VisitSelectAll,
} from "@/app/(app)/hr/facility/institution-visits/VisitBulk";

export const dynamic = "force-dynamic";

// =====================================================================
// 시설관리 › 기관방문 — 홈페이지 기관방문 신청(ERP 10번) 사본 + 기관방문 대장 정리 칸(2026-12).
//   * 접근: layout(resolveFacilityAccess = M0·facility) + 여기서 한 번 더.
//   * [목록] 필터: 연도·상태(확인 필요 포함)·목적·기관 유형(?year·status·purpose·org, 서버에서 거름).
//     순서: 다가오는 방문(가까운 순) → 지난 방문(최근 순, 회색). 홈페이지에서 사라진 신청은 '홈페이지에서 삭제됨'.
//     '확인 필요' = 방문일이 지났는데 아직 '예정'. 실제 인원·분류·메모는 상세 화면에서.
//     일괄 처리(2026-12): 줄 앞 체크박스·이 페이지 전체 선택 → [방문함으로][취소로][노쇼로][시험으로],
//     줄마다 상태 선택 상자로 바로 바꾸기(VisitBulk → bulkSetInstitutionVisitStatus).
//   * [통계] 연도별 — lib/erp/institutionStats 기준(방문함만 실적, 미확인 따로, 시험·취소 제외). 엑셀 내려받기.
//   * 연락처는 가림값만. 전체는 상세의 [보기](열람 기록).
// =====================================================================

type SP = { page?: string; size?: string; year?: string; status?: string; purpose?: string; org?: string; tab?: string };

const STATUS_FILTERS = ["needs_check", ...VISIT_STATUSES] as const;
const statusFilterLabel = (s: string) => (s === "needs_check" ? "확인 필요" : isVisitStatus(s) ? VISIT_STATUS_LABEL[s] : s);

function statusBadge(r: InstitutionVisitListRow) {
  if (r.removed) return <span className={badgeDanger}>홈페이지에서 삭제됨</span>;
  if (r.needsCheck) return <span className={badgeWarning}>확인 필요</span>;
  if (r.visitStatus === "visited") return <span className={badgeSuccess}>방문함</span>;
  if (r.visitStatus === "scheduled") return <span className={badgeNeutral}>예정</span>;
  return <span className={badgeNeutral}>{VISIT_STATUS_LABEL[r.visitStatus]}</span>;
}

function personsCell(r: InstitutionVisitListRow): string {
  if (r.personsActual != null) return `${r.personsActual}명(실제)`;
  return r.persons ?? "-";
}

export default async function FacilityInstitutionVisitsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const access = await resolveFacilityAccess();
  if (!access) redirect("/");
  const sp = await searchParams;
  const today = kstTodayYmd();

  let rows: InstitutionVisitListRow[] = [];
  let loadError: string | null = null;
  try {
    rows = await listInstitutionVisits();
  } catch (e) {
    loadError = e instanceof Error ? e.message : "불러오지 못했습니다.";
  }
  const [syncedAt, manager] = await Promise.all([erpLastSyncedAt("institutions"), isManagerAdmin()]);
  const years = visitYears(rows, today);

  // --- 목록 필터 ---
  const fYear = sp.year && /^\d{4}$/.test(sp.year) ? Number(sp.year) : null;
  const fStatus = (STATUS_FILTERS as readonly string[]).includes(sp.status ?? "") ? sp.status! : "";
  const fPurpose = isPurposeCategory(sp.purpose) ? sp.purpose : "";
  const fOrg = isOrgType(sp.org) ? sp.org : "";
  const filtered = rows.filter((r) => {
    if (fYear && (!r.visitDate || Number(r.visitDate.slice(0, 4)) !== fYear)) return false;
    if (fStatus === "needs_check" ? !r.needsCheck : fStatus && (r.removed || r.visitStatus !== fStatus)) return false;
    if (fPurpose && r.purposeCategory !== fPurpose) return false;
    if (fOrg && r.orgType !== fOrg) return false;
    return true;
  });
  const needsCheck = rows.filter((r) => r.needsCheck).length;
  const testCandidates = rows.filter((r) => r.testCandidate && !r.removed).length;
  const upcoming = rows.filter((r) => !r.past && !r.removed && r.visitStatus === "scheduled").length;
  const ledgerReady = rows.length === 0 || rows[0].ledgerReady;

  const { page: asked, size } = parsePageParams(sp);
  const page = Math.min(asked, lastPageOf(filtered.length, size));
  const shown = filtered.slice((page - 1) * size, page * size);
  const shownIds = shown.map((r) => r.id);
  const filtering = !!(fYear || fStatus || fPurpose || fOrg);

  // --- 통계 ---
  // 연도는 목록·통계가 같은 ?year 를 씁니다(통계는 '전체'면 올해).
  const statsYear = fYear ?? Number(today.slice(0, 4));
  const stats = computeVisitStats(rows, statsYear, today);
  const rentalDates = await rentalVisitDates(statsYear);

  const listPanel = (
    <section className={cardCls}>
      <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h3 className="text-lg font-bold text-ink">기관방문 대장</h3>
          <p className="text-xs text-ink-muted">
            홈페이지 기관방문 신청을 하루 3번 가져오고, 방문 결과는 여기서 정리합니다 · 다가오는 방문 <b className="text-navy">{upcoming}</b>건
            {needsCheck > 0 && (
              <>
                {" "}
                · <b className="text-warning">확인 필요 {needsCheck}건</b>
              </>
            )}
            {testCandidates > 0 && <> · 시험 신청 후보 {testCandidates}건</>}
          </p>
        </div>
        <ErpNote syncedAt={syncedAt} />
      </div>
      {needsCheck > 0 && (
        <p className="mb-2 rounded-md bg-warning-soft px-3 py-2 text-xs text-warning">
          <b>확인 필요 {needsCheck}건</b> — 방문일이 지난 신청이에요. 실제로 왔는지 표시해야 사업실적·통계에 들어갑니다.
        </p>
      )}
      {!ledgerReady && (
        <p className="mb-2 rounded-md bg-warning-soft px-3 py-2 text-xs text-warning">
          정리 칸이 아직 준비되지 않았습니다(관리자 SQL 적용 전) — 상태·분류는 자동 추정값으로 보이고 저장은 SQL 적용 뒤 됩니다.
        </p>
      )}

      {/* 필터 — GET 폼(서버에서 거름) */}
      <form method="get" className="mb-3 flex flex-wrap items-end gap-2" aria-label="기관방문 필터">
        <label className="text-xs text-ink-muted">
          연도
          <select name="year" defaultValue={fYear ? String(fYear) : ""} className={`${inputCls} mt-0.5 w-24`}>
            <option value="">전체</option>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-ink-muted">
          상태
          <select name="status" defaultValue={fStatus} className={`${inputCls} mt-0.5 w-28`}>
            <option value="">전체</option>
            {STATUS_FILTERS.map((s) => (
              <option key={s} value={s}>
                {statusFilterLabel(s)}
                {s === "needs_check" ? ` (${needsCheck})` : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-ink-muted">
          목적
          <select name="purpose" defaultValue={fPurpose} className={`${inputCls} mt-0.5 w-28`}>
            <option value="">전체</option>
            {PURPOSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-ink-muted">
          기관 유형
          <select name="org" defaultValue={fOrg} className={`${inputCls} mt-0.5 w-28`}>
            <option value="">전체</option>
            {ORG_TYPES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={btnSecondary}>
          보기
        </button>
        {filtering && (
          <Link href="/hr/facility/institution-visits" className="pb-2 text-xs text-ink-muted underline">
            필터 지우기
          </Link>
        )}
        {needsCheck > 0 && fStatus !== "needs_check" && (
          <Link href="/hr/facility/institution-visits?status=needs_check" className="pb-2 text-xs font-semibold text-warning underline">
            확인 필요 {needsCheck}건만 보기
          </Link>
        )}
      </form>

      {loadError ? (
        <p className="py-6 text-center text-sm text-stamp">{loadError}</p>
      ) : filtered.length === 0 ? (
        <p className="py-6 text-center text-sm text-ink-hint">{rows.length === 0 ? "가져온 기관방문 신청이 없습니다." : "조건에 맞는 신청이 없습니다."}</p>
      ) : (
        <VisitBulkProvider disabled={!ledgerReady}>
          <VisitBulkToolbar />
          {/* PC 표 */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className={tableHeadCls}>
                  <th className="w-8 px-2 py-2">
                    <VisitSelectAll ids={shownIds} />
                  </th>
                  <th className="px-2 py-2">방문일</th>
                  <th className="px-2 py-2">기관명</th>
                  <th className="px-2 py-2">상태</th>
                  <th className="px-2 py-2">인원</th>
                  <th className="px-2 py-2">분류</th>
                  <th className="px-2 py-2">목적</th>
                  <th className="px-2 py-2">신청자</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const dim = (r.past && !r.needsCheck) || r.removed || r.visitStatus === "test" || r.visitStatus === "cancelled";
                  return (
                    <tr key={r.id} className={`${tableRowCls} ${dim ? "text-ink-hint" : "text-ink-body"}`}>
                      <td className="px-2 py-2">
                        <VisitRowCheckbox id={r.id} name={r.institutionName} />
                      </td>
                      <td className="whitespace-nowrap px-2 py-2">
                        {r.visitDate ? dayLabel(r.visitDate) : "-"}
                        {r.visitTime && <span className="block text-[11px] text-ink-hint">{r.visitTime}</span>}
                      </td>
                      <td className="px-2 py-2">
                        <Link href={`/institution-visits/${r.id}`} className={`font-semibold hover:underline ${dim ? "" : "text-navy"}`}>
                          {r.institutionName}
                        </Link>
                        {r.testCandidate && <span className={`ml-1.5 ${badgeWarning}`}>시험 신청 후보</span>}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2">
                        <div className="flex flex-col items-start gap-1">
                          {statusBadge(r)}
                          <VisitRowStatusSelect id={r.id} name={r.institutionName} status={r.visitStatus} />
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2">{personsCell(r)}</td>
                      <td className="whitespace-nowrap px-2 py-2 text-xs">
                        {r.purposeCategory} · {r.orgType}
                        {r.categoryGuessed && <span className="ml-1 text-[10px] text-ink-hint">(추정)</span>}
                      </td>
                      <td className="max-w-[16rem] truncate px-2 py-2" title={r.purpose ?? ""}>
                        {r.purpose ?? "-"}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2">
                        {r.applicantName ?? "-"}
                        {r.applicantTelMask && <span className="ml-1 font-mono text-xs">{r.applicantTelMask}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* 휴대폰 목록 */}
          <label className="mb-2 flex items-center gap-2 text-xs text-ink-muted md:hidden">
            <VisitSelectAll ids={shownIds} /> 이 페이지 전체 선택
          </label>
          <ul className="space-y-2 md:hidden">
            {shown.map((r) => {
              const dim = (r.past && !r.needsCheck) || r.removed || r.visitStatus === "test" || r.visitStatus === "cancelled";
              return (
                <li key={r.id} className={`flex gap-2 rounded-lg border border-line p-2.5 ${dim ? "bg-surface text-ink-hint" : ""}`}>
                  <div className="pt-0.5">
                    <VisitRowCheckbox id={r.id} name={r.institutionName} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <Link href={`/institution-visits/${r.id}`} className="block">
                      <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                        <span className={dim ? "" : "text-navy"}>{r.institutionName}</span>
                        {statusBadge(r)}
                        {r.testCandidate && <span className={badgeWarning}>시험 신청 후보</span>}
                      </p>
                      <p className="text-xs">
                        {r.visitDate ? dayLabel(r.visitDate) : "-"} {r.visitTime ?? ""} · {personsCell(r)} · {r.purposeCategory} · {r.orgType}
                      </p>
                      {r.purpose && <p className="truncate text-xs">{r.purpose}</p>}
                      <p className="text-xs">
                        신청자 {r.applicantName ?? "-"}
                        {r.applicantTelMask && <span className="ml-1 font-mono">{r.applicantTelMask}</span>}
                      </p>
                    </Link>
                    <div className="mt-1.5">
                      <VisitRowStatusSelect id={r.id} name={r.institutionName} status={r.visitStatus} />
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          <Pager total={filtered.length} page={page} size={size} ariaLabel="기관방문 목록 페이지" className="mt-3" />
        </VisitBulkProvider>
      )}
    </section>
  );

  // 통계 탭의 대관 대조 — 그 해 기관방문(시험·취소·삭제 제외) 방문일별 기관.
  const visitsByDate = new Map<string, string[]>();
  for (const r of rows) {
    if (r.removed || !r.visitDate || r.visitStatus === "test" || r.visitStatus === "cancelled") continue;
    if (Number(r.visitDate.slice(0, 4)) !== statsYear) continue;
    const list = visitsByDate.get(r.visitDate) ?? [];
    list.push(`${r.institutionName}(${VISIT_STATUS_LABEL[r.visitStatus]}${r.visitStatus === "visited" ? ` ${visitPersons({ persons_actual: r.personsActual, persons_auto: r.personsAuto })}명` : ""})`);
    visitsByDate.set(r.visitDate, list);
  }

  return (
    <div className="space-y-3">
      {/* 관장·master — /admin/erp 와 같은 서버 액션(기능 찾기 쉽게, 2026-12). */}
      {manager && <ErpQuickActions backfill focus="institutions" />}
      <UrlTabs
        ariaLabel="기관방문"
        idPrefix="visits"
        defaultKey="list"
        variant="segment"
        panelClassName="mt-3"
        items={[
          { key: "list", label: "목록", badge: needsCheck || undefined, content: listPanel },
          {
            key: "stats",
            label: "통계",
            content: (
              <VisitStatsPanel
                stats={stats}
                years={years}
                rentalDates={rentalDates.map((d) => ({ ...d, visits: visitsByDate.get(d.date) ?? [] }))}
                ledgerOnlyDates={[...visitsByDate.keys()].filter((d) => !rentalDates.some((x) => x.date === d)).sort()}
              />
            ),
          },
        ]}
      />
    </div>
  );
}
