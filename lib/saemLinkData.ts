// 동래샘들 → 연도별 사업 연결(서버 전용) — 연결 관리 탭(사업 문 > 연도별 사업, 관리 권한).
//   * saem_programs.business_program_id 를 채웁니다. 2026-12 조사: 이 값을 읽는 곳(코드·뷰·함수·트리거)이
//     없어 채워도 사업실적(business_results) 자동 집계·이중 집계가 생기지 않습니다(사업실적은 손 입력·대관·
//     기관방문·동아리 월간보고만). 회차(business_rounds)도 사업실적으로 넘어가지 않습니다.
//   * 회차 만들기: 차시 → 그 사업·연도의 회차(round.saem_term_id, 이름·기간 복사, 명단형). 이미 있으면 건너뜀.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import type { BusinessProgramActor } from "@/lib/businessProgramAccess";
import { createRoundRow } from "@/lib/businessRoundData";
import { writeYearAudit } from "@/lib/businessYearData";
import { isTestTerm, roundTargetsForTerm, suggestBusinessProgram } from "@/lib/saemLinkRules";

export type SaemLinkProgram = { id: string; name: string; term_id: string; business_program_id: string | null; status: string | null };
export type SaemLinkTerm = { id: string; project_id: string; name: string; start_date: string | null; end_date: string | null };
export type SaemLinkProject = { id: string; name: string; status: string | null };
export type SaemLinkRound = { id: string; program_year_id: string; saem_term_id: string; round_no: number | null; title: string };
export type SaemLinkData = {
  projects: SaemLinkProject[];
  terms: SaemLinkTerm[];
  programs: SaemLinkProgram[];
  businessPrograms: { id: string; name: string; is_active: boolean }[];
  programYears: { id: string; program_id: string; fiscal_year: number }[];
  rounds: SaemLinkRound[];
};

export async function loadSaemLinkData(): Promise<SaemLinkData> {
  const [pj, tm, pg, bp, py, rd] = await Promise.all([
    supabaseAdmin.from("saem_projects").select("id, name, status, sort_order").order("sort_order"),
    supabaseAdmin.from("saem_terms").select("id, project_id, name, start_date, end_date").order("start_date"),
    supabaseAdmin.from("saem_programs").select("id, name, term_id, business_program_id, status, sort_order").order("sort_order"),
    supabaseAdmin.from("business_programs").select("id, name, is_active").order("name"),
    supabaseAdmin.from("business_program_years").select("id, program_id, fiscal_year"),
    supabaseAdmin.from("business_rounds").select("id, program_year_id, saem_term_id, round_no, title").not("saem_term_id", "is", null),
  ]);
  for (const q of [pj, tm, pg, bp, py, rd]) if (q.error) throw new Error(q.error.message);
  return {
    projects: (pj.data ?? []) as SaemLinkProject[],
    terms: (tm.data ?? []) as SaemLinkTerm[],
    programs: (pg.data ?? []) as SaemLinkProgram[],
    businessPrograms: (bp.data ?? []) as SaemLinkData["businessPrograms"],
    programYears: (py.data ?? []) as SaemLinkData["programYears"],
    rounds: (rd.data ?? []) as SaemLinkRound[],
  };
}

async function businessProgramExists(id: string | null): Promise<boolean> {
  if (id == null) return true;
  const { data } = await supabaseAdmin.from("business_programs").select("id").eq("id", id).maybeSingle();
  return !!data;
}

// 프로젝트 일괄 — 그 프로젝트 모든 차시의 모든 강좌.
export async function setProjectLink(actor: BusinessProgramActor, projectId: string, businessProgramId: string | null): Promise<number> {
  if (!(await businessProgramExists(businessProgramId))) throw new Error("사업을 찾을 수 없습니다.");
  const { data: terms, error: te } = await supabaseAdmin.from("saem_terms").select("id").eq("project_id", projectId);
  if (te) throw new Error(te.message);
  const termIds = ((terms ?? []) as { id: string }[]).map((t) => t.id);
  if (termIds.length === 0) return 0;
  const { data, error } = await supabaseAdmin
    .from("saem_programs")
    .update({ business_program_id: businessProgramId })
    .in("term_id", termIds)
    .select("id");
  if (error) throw new Error(error.message);
  const n = (data ?? []).length;
  await writeYearAudit({
    actor,
    action: "saem_link.project",
    table: "saem_programs",
    id: projectId,
    summary: `동래샘들 프로젝트 강좌 ${n}개 → 사업 ${businessProgramId ?? "(미연결)"}`,
    before: null,
    after: { project_id: projectId, business_program_id: businessProgramId, count: n },
  });
  return n;
}

// 강좌 하나(예외).
export async function setProgramLink(actor: BusinessProgramActor, programId: string, businessProgramId: string | null): Promise<void> {
  if (!(await businessProgramExists(businessProgramId))) throw new Error("사업을 찾을 수 없습니다.");
  const { data: before } = await supabaseAdmin.from("saem_programs").select("id, name, business_program_id").eq("id", programId).maybeSingle();
  if (!before) throw new Error("강좌를 찾을 수 없습니다.");
  const { error } = await supabaseAdmin.from("saem_programs").update({ business_program_id: businessProgramId }).eq("id", programId);
  if (error) throw new Error(error.message);
  await writeYearAudit({
    actor,
    action: "saem_link.program",
    table: "saem_programs",
    id: programId,
    summary: `동래샘들 강좌 '${(before as { name: string }).name}' → 사업 ${businessProgramId ?? "(미연결)"}`,
    before,
    after: { business_program_id: businessProgramId },
  });
}

// 기본 제안 적용 — 아직 연결 안 된 강좌만(이미 고른 것은 건드리지 않음).
export async function applySuggestedLinks(actor: BusinessProgramActor): Promise<{ linked: number; left: number }> {
  const d = await loadSaemLinkData();
  const projectOfTerm = new Map(d.terms.map((t) => [t.id, d.projects.find((p) => p.id === t.project_id)?.name ?? ""]));
  const active = d.businessPrograms.filter((b) => b.is_active);
  const byTarget = new Map<string, string[]>();
  let left = 0;
  for (const p of d.programs) {
    if (p.business_program_id) continue;
    const s = suggestBusinessProgram(projectOfTerm.get(p.term_id) ?? "", p.name, active);
    if (!s) {
      left++;
      continue;
    }
    byTarget.set(s, [...(byTarget.get(s) ?? []), p.id]);
  }
  let linked = 0;
  for (const [bpId, ids] of byTarget) {
    const { error } = await supabaseAdmin.from("saem_programs").update({ business_program_id: bpId }).in("id", ids).is("business_program_id", null);
    if (error) throw new Error(error.message);
    linked += ids.length;
  }
  await writeYearAudit({
    actor,
    action: "saem_link.suggest",
    table: "saem_programs",
    id: "suggest",
    summary: `동래샘들 기본 제안 연결 ${linked}개(미연결로 남김 ${left}개)`,
    before: null,
    after: Object.fromEntries(byTarget),
  });
  return { linked, left };
}

export type RoundSyncResult = { created: number; existed: number; noYear: string[]; skippedTest: number };

// 차시 → 회차 만들기/연결. termIds 를 주면 그 차시만(테스트 차시도), 아니면 프로젝트의 테스트 아닌 차시 전부.
export async function syncRoundsFromTerms(
  actor: BusinessProgramActor,
  opts: { projectId?: string; termIds?: string[] },
): Promise<RoundSyncResult> {
  const d = await loadSaemLinkData();
  let terms = d.terms;
  let skippedTest = 0;
  if (opts.termIds) terms = terms.filter((t) => opts.termIds!.includes(t.id));
  else if (opts.projectId) {
    terms = terms.filter((t) => t.project_id === opts.projectId);
    skippedTest = terms.filter((t) => isTestTerm(t.name)).length;
    terms = terms.filter((t) => !isTestTerm(t.name));
  } else throw new Error("차시를 고르세요.");

  const bpName = new Map(d.businessPrograms.map((b) => [b.id, b.name]));
  const result: RoundSyncResult = { created: 0, existed: 0, noYear: [], skippedTest };
  for (const term of terms) {
    const targets = roundTargetsForTerm(term, d.programs.filter((p) => p.term_id === term.id));
    for (const t of targets) {
      const py = d.programYears.find((y) => y.program_id === t.businessProgramId && y.fiscal_year === t.fiscalYear);
      if (!py) {
        result.noYear.push(`${t.fiscalYear}년 ${bpName.get(t.businessProgramId) ?? "사업"}`);
        continue;
      }
      if (d.rounds.some((r) => r.saem_term_id === term.id && r.program_year_id === py.id)) {
        result.existed++;
        continue;
      }
      const made = await createRoundRow(actor, py.id, {
        title: term.name,
        start_date: term.start_date,
        end_date: term.end_date,
        place: null,
        partner_id: null,
        partner_name: null,
        target_text: null,
        count_mode: "roster",
        planned_participants: null,
        unit_fee: null,
        planned_revenue: null,
        planned_expense: null,
        note: "동래샘들 차시에서 만든 회차",
      });
      if ("error" in made) throw new Error(made.error);
      const { error } = await supabaseAdmin.from("business_rounds").update({ saem_term_id: term.id }).eq("id", made.id);
      if (error) throw new Error(error.message);
      d.rounds.push({ id: made.id, program_year_id: py.id, saem_term_id: term.id, round_no: null, title: term.name });
      result.created++;
    }
  }
  result.noYear = [...new Set(result.noYear)];
  return result;
}
