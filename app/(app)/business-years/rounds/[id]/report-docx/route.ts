import { resolveBusinessProgramEditor } from "@/lib/businessProgramAccess";
import { downloadReportPhotos, loadRoundReportContext } from "@/lib/roundReportData";
import { buildRoundReportDocx } from "@/lib/roundReportDocx";

// 회차 결과보고서 Word — 저장된 보고서(없으면 자동 초안)로 센터 양식 문서를 만듭니다.
//   권한: 연도별 사업과 같음(재직 직원). 이름·명단은 넣지 않습니다.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await resolveBusinessProgramEditor().catch(() => null))) return new Response("재직 중인 직원만 받을 수 있습니다.", { status: 403 });
  const { id } = await params;
  try {
    const ctx = await loadRoundReportContext(id);
    if (!ctx) return new Response("회차를 찾을 수 없습니다.", { status: 404 });
    const chosen = ctx.text.photoIds.map((pid) => ctx.photos.find((p) => p.id === pid)).filter((p): p is NonNullable<typeof p> => !!p);
    const bytes = await downloadReportPhotos(chosen.map((p) => p.storage_path));
    const buffer = await buildRoundReportDocx({
      year: ctx.owner.fiscal_year,
      orgName: "동래구청소년센터",
      text: ctx.text,
      figures: ctx.figures,
      photos: chosen.flatMap((p) => {
        const b = bytes.get(p.storage_path);
        return b ? [{ bytes: b, caption: p.caption }] : [];
      }),
    });
    const filename = `결과보고서_${ctx.owner.program_name}_${ctx.text.overview.round}.docx`.replace(/[\\/:*?"<>|]/g, "_");
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return new Response(e instanceof Error ? e.message : "보고서를 만들지 못했습니다.", { status: 500 });
  }
}
