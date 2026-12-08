import { requireFacilityAccess } from "@/lib/facilityAccess";
import { ledgerYearStates, listInstitutionVisits } from "@/lib/erp/institutionView";
import { buildLedger } from "@/lib/erp/institutionLedger";
import { buildInstitutionLedgerBookWorkbook } from "@/lib/institutionVisitLedgerXlsx";
import { buildInstitutionLedgerPdf } from "@/lib/institutionLedgerPdf";
import { kstTodayYmd } from "@/lib/erp/duty";

// 연도별 기관방문 대장 출력 — ?year=YYYY&format=xlsx|pdf. 신청자 이름·연락처 없음.
//   마감된 해는 저장된 번호, 마감 전에는 출력 시점 계산 번호. PDF 는 가로 A4·나눔고딕(next.config 트레이싱).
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
  const url = new URL(request.url);
  const raw = url.searchParams.get("year") ?? "";
  const year = /^\d{4}$/.test(raw) ? Number(raw) : Number(today.slice(0, 4));
  const format = url.searchParams.get("format") === "pdf" ? "pdf" : "xlsx";

  const [rows, states] = await Promise.all([listInstitutionVisits(), ledgerYearStates()]);
  const state = states.years.get(year);
  const closed = !!state?.closed;
  const { entries, summary } = buildLedger(rows, year, closed);
  const statusText = closed
    ? `마감 ${state?.closedAt ? state.closedAt.slice(0, 10) : ""}${state?.closedBy ? ` ${state.closedBy}` : ""}`.trim()
    : "마감 전 — 번호는 출력 시점 계산값";

  const input = { year, printedOn: today, statusText, entries, summary };
  const base = `기관방문대장_${year}_${today}`;
  if (format === "pdf") {
    const bytes = await buildInstitutionLedgerPdf(input);
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${base}.pdf`)}`,
        "Cache-Control": "no-store",
      },
    });
  }
  const buffer = await buildInstitutionLedgerBookWorkbook(input);
  return new Response(buffer, {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${base}.xlsx`)}`,
      "Cache-Control": "no-store",
    },
  });
}
