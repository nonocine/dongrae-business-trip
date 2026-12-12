import { loadInbox, resolveApprovalMe } from "@/lib/approvalServer";
import { buildApprovalLedger } from "@/lib/approvalLedger";
import { kstTodayYmd } from "@/lib/trainings";

// 전자결재 문서대장 엑셀 — 결재함 '전체'와 같은 범위(내가 볼 수 있는 문서)·연도·검색. 오래된 것부터.
//   라우트는 화면 가드를 거치지 않으므로 여기서 다시 확인합니다.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const me = await resolveApprovalMe();
  if (!me) return new Response("재직 중인 직원만 받을 수 있습니다.", { status: 403 });
  const p = new URL(request.url).searchParams;
  const thisYear = Number(kstTodayYmd().slice(0, 4));
  const y = Number(p.get("year"));
  const year = y >= 2026 && y <= thisYear + 1 ? y : thisYear;
  const q = (p.get("q") ?? "").slice(0, 60);
  const rows = (await loadInbox(me, "all", { year, q })).reverse();
  const buffer = await buildApprovalLedger({ title: `동래구청소년센터 전자결재 문서대장 (${year}년${q ? ` · '${q}'` : ""})`, rows });
  const filename = `전자결재_문서대장_${year}_${kstTodayYmd().replaceAll("-", "")}.xlsx`;
  return new Response(buffer, {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store",
    },
  });
}
