// =====================================================================
// 프로그램 계획서 PDF — 조회(서버) + 개별 출력용 빌드. 그리기는 lib/programPlanPdfDraw.
//   가드 없음(라우트가 requireSaemAccess 후 호출). saem_* 읽기 전용. 개인정보 없음.
// =====================================================================
import { PDFDocument } from "pdf-lib";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { embedServerFonts } from "@/lib/pdfFont";
import { drawProgramPlan, type ProgramPlanData } from "@/lib/programPlanPdfDraw";

export { programPlanPdfFilename, type ProgramPlanData } from "@/lib/programPlanPdfDraw";

export async function loadProgramPlan(programId: string): Promise<ProgramPlanData | null> {
  if (!programId) return null;
  const { data: prog } = await supabaseAdmin
    .from("saem_programs")
    .select("id, name, term_id, room, goal")
    .eq("id", programId)
    .maybeSingle();
  if (!prog) return null;
  const p = prog as { id: string; name: string | null; term_id: string | null; room: string | null; goal: string | null };

  const [{ data: term }, { data: sess }] = await Promise.all([
    p.term_id
      ? supabaseAdmin.from("saem_terms").select("name, project_id").eq("id", p.term_id).maybeSingle()
      : Promise.resolve({ data: null }),
    supabaseAdmin
      .from("saem_sessions")
      .select("session_no, session_date, plan_content")
      .eq("program_id", p.id)
      .order("session_no", { ascending: true }),
  ]);
  const t = term as { name: string | null; project_id: string | null } | null;
  let courseName = "";
  if (t?.project_id) {
    const { data: proj } = await supabaseAdmin.from("saem_projects").select("name").eq("id", t.project_id).maybeSingle();
    courseName = String((proj as { name?: string | null } | null)?.name ?? "");
  }
  return {
    programId: p.id,
    courseName,
    termName: String(t?.name ?? ""),
    programName: String(p.name ?? ""),
    room: String(p.room ?? ""),
    goal: String(p.goal ?? ""),
    sessions: (sess ?? []).map((r) => {
      const s = r as Record<string, unknown>;
      return {
        session_no: Number(s.session_no ?? 0),
        session_date: (s.session_date as string | null) ?? null,
        plan_content: (s.plan_content as string | null) ?? null,
      };
    }),
  };
}

export async function buildProgramPlanPdf(d: ProgramPlanData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  await drawProgramPlan(pdf, await embedServerFonts(pdf), d);
  return pdf.save();
}
