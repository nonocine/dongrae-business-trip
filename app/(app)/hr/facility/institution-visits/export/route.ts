import { requireFacilityAccess } from "@/lib/facilityAccess";
import { listInstitutionVisits } from "@/lib/erp/institutionView";
import { computeVisitStats } from "@/lib/erp/institutionStats";
import { buildInstitutionVisitWorkbook } from "@/lib/institutionVisitLedgerXlsx";
import { kstTodayYmd } from "@/lib/erp/duty";

// 기관방문 대장 엑셀 — 연간 월별표 + 상세 목록(신청자 연락처·이름 없음). exceljs 는 Node 런타임.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  // 라우트는 layout 가드를 거치지 않으므로 여기서 반드시 재검증(M0·facility).
  try {
    await requireFacilityAccess();
  } catch {
    return new Response("시설관리 권한이 없습니다.", { status: 403 });
  }
  const today = kstTodayYmd();
  const raw = new URL(request.url).searchParams.get("year") ?? "";
  const year = /^\d{4}$/.test(raw) ? Number(raw) : Number(today.slice(0, 4));

  const rows = await listInstitutionVisits();
  const stats = computeVisitStats(rows, year, today);
  const yearRows = rows
    .filter((r) => !r.removed && r.visitDate && Number(r.visitDate.slice(0, 4)) === year)
    .sort((a, b) => (a.visitDate ?? "").localeCompare(b.visitDate ?? "") || a.id - b.id)
    .map((r) => ({
      id: r.id,
      visitDate: r.visitDate,
      visitTime: r.visitTime,
      institutionName: r.institutionName,
      orgType: r.orgType,
      purposeCategory: r.purposeCategory,
      visitStatus: r.visitStatus,
      needsCheck: r.needsCheck,
      personsText: r.persons,
      personsAuto: r.personsAuto,
      personsActual: r.personsActual,
      purpose: r.purpose,
      staffNote: r.staffNote,
      reviewedBy: r.reviewedBy,
    }));

  const buffer = await buildInstitutionVisitWorkbook({
    title: `동래구청소년센터 기관방문 대장 ${year}년 — ${today}`,
    stats,
    rows: yearRows,
  });
  const filename = `기관방문대장_${year}_${today}.xlsx`;
  return new Response(buffer, {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store",
    },
  });
}
