// 동래샘들(saem_projects·강좌) → 연도별 사업(business_programs) 연결 — 순수 규칙(화면·서버·테스트 공용).
//   * 기본 제안: 프로젝트 이름으로 사업을 고르고, 오케스트라는 강좌 이름(합주부·플루트·바이올린)으로 나눕니다.
//   * 주말자원봉사·스포츠 교육 등 맞는 사업이 없는 프로젝트는 제안 없음('미연결').
//   * 회차 만들기: 차시(saem_terms) 하나 × 그 차시 강좌들이 연결된 사업 하나 = 회차 하나(그 사업의 차시 시작 연도).

export type LinkProgramRef = { id: string; name: string };

type Rule = { project: RegExp; byProgram?: { match: RegExp; target: string }[]; target?: string };

export const SAEM_LINK_RULES: Rule[] = [
  { project: /동래미래\s*아카데미/, target: "초등 통합방과후학교 동래미래 아카데미" },
  { project: /Do\s*Go\s*Do\s*Go/i, target: "청소년동아리연합회 Do Go Do Go 동래" },
  { project: /이음\s*Z\s*음/i, target: "방과후아카데미 이음Z음" },
  {
    project: /feel\s*하모니|오케스트라/i,
    byProgram: [
      { match: /합주/, target: "오케스트라 합주부 동래 feel 하모니" },
      { match: /플루트/, target: "플루트 연습부 동래 feel 하모니" },
      { match: /바이올린/, target: "바이올린 연습부 동래 feel 하모니" },
    ],
  },
];

const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();

// 제안 사업 id — 없으면 null('미연결').
export function suggestBusinessProgram(projectName: string, programName: string, programs: LinkProgramRef[]): string | null {
  const rule = SAEM_LINK_RULES.find((r) => r.project.test(projectName));
  if (!rule) return null;
  const target = rule.byProgram ? rule.byProgram.find((b) => b.match.test(programName))?.target : rule.target;
  if (!target) return null;
  const hit = programs.find((p) => norm(p.name) === norm(target));
  return hit?.id ?? null;
}

// 차시 이름이 테스트용이면 일괄 회차 만들기에서 뺍니다(차시별 버튼으로는 만들 수 있음).
export function isTestTerm(name: string): boolean {
  return /테스트/.test(name);
}

export function termFiscalYear(startDate: string | null): number | null {
  const y = Number((startDate ?? "").slice(0, 4));
  return Number.isInteger(y) && y >= 2000 ? y : null;
}

// 회차 만들기 계획 — 차시의 강좌들이 연결된 사업마다 (사업, 연도) 하나.
export function roundTargetsForTerm(
  term: { id: string; start_date: string | null },
  termPrograms: { business_program_id: string | null }[],
): { businessProgramId: string; fiscalYear: number }[] {
  const fy = termFiscalYear(term.start_date);
  if (fy == null) return [];
  const ids = [...new Set(termPrograms.map((p) => p.business_program_id).filter((v): v is string => !!v))];
  return ids.map((id) => ({ businessProgramId: id, fiscalYear: fy }));
}

// 프로젝트 연결 상태 — 강좌 전부 연결 / 일부 / 미연결.
export function projectLinkState(programs: { business_program_id: string | null }[]): "all" | "some" | "none" | "empty" {
  if (programs.length === 0) return "empty";
  const n = programs.filter((p) => p.business_program_id).length;
  return n === 0 ? "none" : n === programs.length ? "all" : "some";
}
