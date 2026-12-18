import { requireSaemAccess } from "@/lib/saemAccess";
import { loadProgramPlan, buildProgramPlanPdf, programPlanPdfFilename } from "@/lib/programPlanPdf";

// 프로그램 계획서 PDF(2026-12). 근무일지·출석부 라우트와 같은 게이트.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireSaemAccess();
  } catch {
    return new Response("권한이 없습니다.", { status: 403 });
  }
  const { id } = await params;
  const data = await loadProgramPlan(id);
  if (!data) return new Response("프로그램을 찾을 수 없습니다.", { status: 404 });
  const bytes = await buildProgramPlanPdf(data);
  // ?inline=1 → 브라우저에서 바로 보기(미리보기·인쇄), 기본은 내려받기.
  const inline = new URL(req.url).searchParams.get("inline") === "1";
  return new Response(bytes as BodyInit, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(
        programPlanPdfFilename(data)
      )}`,
      "Cache-Control": "no-store",
    },
  });
}
