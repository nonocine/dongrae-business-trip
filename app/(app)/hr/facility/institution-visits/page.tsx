import Link from "next/link";
import { redirect } from "next/navigation";
import { resolveFacilityAccess } from "@/lib/facilityAccess";
import { listInstitutionVisits } from "@/lib/erp/institutionView";
import { erpLastSyncedAt } from "@/lib/erp/view";
import { dayLabel } from "@/lib/erp/duty";
import { lastPageOf, parsePageParams } from "@/lib/paging";
import { badgeDanger, cardCls, tableHeadCls, tableRowCls } from "@/lib/ui";
import Pager from "@/app/components/Pager";
import ErpNote from "@/app/components/ErpNote";

export const dynamic = "force-dynamic";

// =====================================================================
// 시설관리 › 기관방문 신청 — 홈페이지 기관방문 신청(ERP 10번) 사본, 읽기 전용.
//   * 접근: layout(resolveFacilityAccess = M0·facility) + 여기서 한 번 더.
//   * 순서: 다가오는 방문(가까운 순) → 지난 방문(최근 순, 회색).
//     홈페이지에서 사라진 신청은 '홈페이지에서 삭제됨'.
//   * 연락처는 가림값만. 전체는 상세의 [보기](열람 기록).
//   * ?page·?size 로 나눔(Pager).
// =====================================================================

export default async function FacilityInstitutionVisitsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; size?: string }>;
}) {
  const access = await resolveFacilityAccess();
  if (!access) redirect("/");
  const sp = await searchParams;

  let rows: Awaited<ReturnType<typeof listInstitutionVisits>> = [];
  let loadError: string | null = null;
  try {
    rows = await listInstitutionVisits();
  } catch (e) {
    loadError = e instanceof Error ? e.message : "불러오지 못했습니다.";
  }
  const syncedAt = await erpLastSyncedAt("institutions");

  const { page: asked, size } = parsePageParams(sp);
  const page = Math.min(asked, lastPageOf(rows.length, size));
  const shown = rows.slice((page - 1) * size, page * size);
  const upcoming = rows.filter((r) => !r.past && !r.removed).length;

  return (
    <div className="space-y-3">
      <section className={cardCls}>
        <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h3 className="text-lg font-bold text-ink">기관방문 신청</h3>
            <p className="text-xs text-ink-muted">
              홈페이지 기관방문 신청을 하루 3번 가져옵니다(조회 전용) · 다가오는 방문 <b className="text-navy">{upcoming}</b>건
            </p>
          </div>
          <ErpNote syncedAt={syncedAt} />
        </div>

        {loadError ? (
          <p className="py-6 text-center text-sm text-stamp">{loadError}</p>
        ) : rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-hint">가져온 기관방문 신청이 없습니다.</p>
        ) : (
          <>
            {/* PC 표 */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className={tableHeadCls}>
                    <th className="px-2 py-2">방문일</th>
                    <th className="px-2 py-2">시간</th>
                    <th className="px-2 py-2">기관명</th>
                    <th className="px-2 py-2">인원</th>
                    <th className="px-2 py-2">목적</th>
                    <th className="px-2 py-2">신청자</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.id} className={`${tableRowCls} ${r.past || r.removed ? "text-ink-hint" : "text-ink-body"}`}>
                      <td className="whitespace-nowrap px-2 py-2">{r.visitDate ? dayLabel(r.visitDate) : "-"}</td>
                      <td className="whitespace-nowrap px-2 py-2">{r.visitTime ?? "-"}</td>
                      <td className="px-2 py-2">
                        <Link href={`/institution-visits/${r.id}`} className={`font-semibold hover:underline ${r.past || r.removed ? "" : "text-navy"}`}>
                          {r.institutionName}
                        </Link>
                        {r.removed && <span className={`ml-1.5 ${badgeDanger}`}>홈페이지에서 삭제됨</span>}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2">{r.persons ?? "-"}</td>
                      <td className="max-w-[18rem] truncate px-2 py-2" title={r.purpose ?? ""}>
                        {r.purpose ?? "-"}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2">
                        {r.applicantName ?? "-"}
                        {r.applicantTelMask && <span className="ml-1 font-mono text-xs">{r.applicantTelMask}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* 휴대폰 목록 */}
            <ul className="space-y-2 md:hidden">
              {shown.map((r) => (
                <li key={r.id} className={`rounded-lg border border-line p-2.5 ${r.past || r.removed ? "bg-surface text-ink-hint" : ""}`}>
                  <Link href={`/institution-visits/${r.id}`} className="block">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                      <span className={r.past || r.removed ? "" : "text-navy"}>{r.institutionName}</span>
                      {r.removed && <span className={badgeDanger}>홈페이지에서 삭제됨</span>}
                    </p>
                    <p className="text-xs">
                      {r.visitDate ? dayLabel(r.visitDate) : "-"} {r.visitTime ?? ""} · {r.persons ?? "-"}
                    </p>
                    {r.purpose && <p className="truncate text-xs">{r.purpose}</p>}
                    <p className="text-xs">
                      신청자 {r.applicantName ?? "-"}
                      {r.applicantTelMask && <span className="ml-1 font-mono">{r.applicantTelMask}</span>}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
            <Pager total={rows.length} page={page} size={size} ariaLabel="기관방문 신청 목록 페이지" className="mt-3" />
          </>
        )}
      </section>
    </div>
  );
}
