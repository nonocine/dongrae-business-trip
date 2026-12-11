// 연도별 사업(1단계) — 서버 전용 데이터 읽기·쓰기(클라이언트 import 금지).
//   표: business_year_goals(분류) · business_program_years(연도별 사업) · finance_subsidies(재원)
//   + 기존 business_programs · business_categories(사업실적 화면이 쓰는 표, 새 행 추가만).
//   ⚠️ 표 구조는 운영 DB 에 이미 적용돼 있습니다. 여기서는 행만 읽고 씁니다.
//   권한 검사는 호출하는 서버 액션(app/(app)/business-years/actions.ts)이 합니다.
//   변경 기록은 audit_logs(사업실적 프로그램 관리와 같은 열 모양)에 남기고, 실패해도 본 동작은 막지 않습니다.
//   ('server-only' 패키지는 hoist 되어 있지 않아 쓰지 않습니다 — supabaseAdmin 의 window 가드가 막습니다.)
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import type { BusinessProgramActor } from "@/lib/businessProgramAccess";
import {
  AUDIT_CATEGORIES,
  isGoalKind,
  isProgramType,
  isProgramYearStatus,
  type GoalKind,
  type Kpi,
  type ProgramType,
  type ProgramYearStatus,
} from "@/lib/businessYearOptions";

// ---------------------------------------------------------------------
// 타입
// ---------------------------------------------------------------------
export type YearGoal = {
  id: string;
  fiscal_year: number;
  name: string;
  goal_kind: GoalKind;
  sort_order: number;
  legacy_category_id: string | null;
  is_active: boolean;
  note: string | null;
  program_count: number;
};

export type YearSubsidy = {
  id: string;
  fiscal_year: number;
  name: string;
  provider: string | null;
  amount_national: number;
  amount_city: number;
  amount_district: number;
  amount_self: number;
  amount_other: number;
  amount_total: number;
  received_amount: number | null;
  contract_start: string | null;
  contract_end: string | null;
  settlement_due: string | null;
  is_competitive: boolean;
  sort_order: number;
  note: string | null;
  linked_count: number;
};

export type ProgramYear = {
  id: string;
  program_id: string;
  fiscal_year: number;
  goal_id: string | null;
  display_name: string | null;
  program_type: ProgramType;
  audit_category: string | null;
  pledge_no: number | null;
  is_certified: boolean;
  cert_no: string | null;
  is_new: boolean;
  target_text: string | null;
  fee_text: string | null;
  planned_sessions: number | null;
  planned_participants: number | null;
  planned_budget: number | null;
  subsidy_id: string | null;
  funding_note: string | null;
  manager_driver_id: string | null;
  kpis: Kpi[];
  annual_plan_doc_id: string | null;
  annual_eval_doc_id: string | null;
  drive_folder_url: string | null;
  status: ProgramYearStatus;
  sort_order: number;
  note: string | null;
  // business_programs 에서 붙인 값
  program_name: string;
  program_aliases: string[];
};

export type ProgramOption = {
  id: string;
  name: string;
  aliases: string[];
  category_id: string;
  is_active: boolean;
};

export type DriverOption = { id: string; name: string; is_active: boolean };

export type BusinessYearData = {
  year: number;
  years: number[];
  goals: YearGoal[];
  programYears: ProgramYear[];
  subsidies: YearSubsidy[];
  programs: ProgramOption[];
  drivers: DriverOption[];
};

// ---------------------------------------------------------------------
// 공통 도우미
// ---------------------------------------------------------------------
const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v) || 0);
const numOrNull = (v: unknown): number | null =>
  v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null;
const textOrNull = (v: unknown): string | null => {
  const s = typeof v === "string" ? v.trim() : v === null || v === undefined ? "" : String(v).trim();
  return s ? s : null;
};
const intOrNull = (v: unknown): number | null => {
  const n = numOrNull(typeof v === "string" ? v.replace(/,/g, "") : v);
  return n === null ? null : Math.trunc(n);
};
const dateOrNull = (v: unknown): string | null => {
  const s = textOrNull(v);
  return s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};

function sanitizeKpis(v: unknown): Kpi[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((k) => {
      const o = (k ?? {}) as Record<string, unknown>;
      return {
        name: String(o.name ?? "").trim(),
        target: String(o.target ?? "").trim(),
        unit: String(o.unit ?? "").trim(),
        tool: String(o.tool ?? "").trim(),
      };
    })
    .filter((k) => k.name || k.target || k.unit || k.tool);
}

async function fetchAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const PAGE = 1000;
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const list = (data ?? []) as T[];
    out.push(...list);
    if (list.length < PAGE) break;
  }
  return out;
}

type AuditInput = {
  actor: BusinessProgramActor;
  action: string; // 예: business_program_year.update
  table: string;
  id: string;
  summary: string;
  before: unknown;
  after: unknown;
};

export async function writeYearAudit(input: AuditInput): Promise<void> {
  try {
    const { error } = await supabaseAdmin.from("audit_logs").insert({
      actor_driver_id: input.actor.driverId,
      actor_name: input.actor.name,
      action: input.action,
      target_table: input.table,
      target_id: input.id,
      summary: input.summary,
      before_data: input.before ?? null,
      after_data: input.after ?? null,
    });
    if (error) throw new Error(error.message);
  } catch (e) {
    console.error("[business_year audit] audit_logs 기록 실패(본 작업은 완료됨)", input.action, input.id, e);
  }
}

async function loadRow(table: string, id: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabaseAdmin.from(table).select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as Record<string, unknown> | null) ?? null;
}

function dupMessage(error: { code?: string; message: string }, msg: string): string {
  if (error.code === "23505") return msg;
  throw new Error(error.message);
}

// ---------------------------------------------------------------------
// 읽기
// ---------------------------------------------------------------------
export async function loadYearList(): Promise<number[]> {
  const [a, b, c] = await Promise.all([
    supabaseAdmin.from("business_year_goals").select("fiscal_year"),
    supabaseAdmin.from("business_program_years").select("fiscal_year"),
    supabaseAdmin.from("finance_subsidies").select("fiscal_year"),
  ]);
  for (const r of [a, b, c]) if (r.error) throw new Error(r.error.message);
  const set = new Set<number>([2026, 2027]);
  for (const r of [a, b, c])
    for (const row of (r.data ?? []) as { fiscal_year: number }[]) set.add(Number(row.fiscal_year));
  return [...set].sort((x, y) => x - y);
}

export async function loadBusinessYearData(year: number): Promise<BusinessYearData> {
  const [years, goalRes, pyRows, subRes, programs, driverRes] = await Promise.all([
    loadYearList(),
    supabaseAdmin
      .from("business_year_goals")
      .select("*")
      .eq("fiscal_year", year)
      .order("sort_order")
      .order("name"),
    fetchAll<Record<string, unknown>>((from, to) =>
      supabaseAdmin
        .from("business_program_years")
        .select("*")
        .eq("fiscal_year", year)
        .order("sort_order")
        .order("id")
        .range(from, to),
    ),
    supabaseAdmin
      .from("finance_subsidies")
      .select("*")
      .eq("fiscal_year", year)
      .order("sort_order")
      .order("name"),
    fetchAll<Record<string, unknown>>((from, to) =>
      supabaseAdmin
        .from("business_programs")
        .select("id,name,aliases,category_id,is_active")
        .order("name")
        .order("id")
        .range(from, to),
    ),
    supabaseAdmin.from("drivers").select("id,name,is_active").order("name"),
  ]);
  if (goalRes.error) throw new Error(goalRes.error.message);
  if (subRes.error) throw new Error(subRes.error.message);
  if (driverRes.error) throw new Error(driverRes.error.message);

  const programOptions: ProgramOption[] = programs.map((p) => ({
    id: String(p.id),
    name: String(p.name ?? ""),
    aliases: Array.isArray(p.aliases) ? (p.aliases as unknown[]).map(String) : [],
    category_id: String(p.category_id ?? ""),
    is_active: p.is_active !== false,
  }));
  const progById = new Map(programOptions.map((p) => [p.id, p]));

  const programYears: ProgramYear[] = pyRows.map((r) => {
    const prog = progById.get(String(r.program_id));
    return {
      id: String(r.id),
      program_id: String(r.program_id),
      fiscal_year: Number(r.fiscal_year),
      goal_id: (r.goal_id as string | null) ?? null,
      display_name: (r.display_name as string | null) ?? null,
      program_type: (isProgramType(r.program_type) ? r.program_type : "other") as ProgramType,
      audit_category: (r.audit_category as string | null) ?? null,
      pledge_no: numOrNull(r.pledge_no),
      is_certified: r.is_certified === true,
      cert_no: (r.cert_no as string | null) ?? null,
      is_new: r.is_new === true,
      target_text: (r.target_text as string | null) ?? null,
      fee_text: (r.fee_text as string | null) ?? null,
      planned_sessions: numOrNull(r.planned_sessions),
      planned_participants: numOrNull(r.planned_participants),
      planned_budget: numOrNull(r.planned_budget),
      subsidy_id: (r.subsidy_id as string | null) ?? null,
      funding_note: (r.funding_note as string | null) ?? null,
      manager_driver_id: (r.manager_driver_id as string | null) ?? null,
      kpis: sanitizeKpis(r.kpis),
      annual_plan_doc_id: (r.annual_plan_doc_id as string | null) ?? null,
      annual_eval_doc_id: (r.annual_eval_doc_id as string | null) ?? null,
      drive_folder_url: (r.drive_folder_url as string | null) ?? null,
      status: (isProgramYearStatus(r.status) ? r.status : "planned") as ProgramYearStatus,
      sort_order: num(r.sort_order),
      note: (r.note as string | null) ?? null,
      program_name: prog?.name ?? "(삭제된 사업)",
      program_aliases: prog?.aliases ?? [],
    };
  });

  const goalCount = new Map<string, number>();
  const subCount = new Map<string, number>();
  for (const p of programYears) {
    if (p.goal_id) goalCount.set(p.goal_id, (goalCount.get(p.goal_id) ?? 0) + 1);
    if (p.subsidy_id) subCount.set(p.subsidy_id, (subCount.get(p.subsidy_id) ?? 0) + 1);
  }

  const goals: YearGoal[] = ((goalRes.data ?? []) as Record<string, unknown>[]).map((g) => ({
    id: String(g.id),
    fiscal_year: Number(g.fiscal_year),
    name: String(g.name ?? ""),
    goal_kind: (isGoalKind(g.goal_kind) ? g.goal_kind : "strategy") as GoalKind,
    sort_order: num(g.sort_order),
    legacy_category_id: (g.legacy_category_id as string | null) ?? null,
    is_active: g.is_active !== false,
    note: (g.note as string | null) ?? null,
    program_count: goalCount.get(String(g.id)) ?? 0,
  }));

  const subsidies: YearSubsidy[] = ((subRes.data ?? []) as Record<string, unknown>[]).map((s) => ({
    id: String(s.id),
    fiscal_year: Number(s.fiscal_year),
    name: String(s.name ?? ""),
    provider: (s.provider as string | null) ?? null,
    amount_national: num(s.amount_national),
    amount_city: num(s.amount_city),
    amount_district: num(s.amount_district),
    amount_self: num(s.amount_self),
    amount_other: num(s.amount_other),
    amount_total: num(s.amount_total),
    received_amount: numOrNull(s.received_amount),
    contract_start: (s.contract_start as string | null) ?? null,
    contract_end: (s.contract_end as string | null) ?? null,
    settlement_due: (s.settlement_due as string | null) ?? null,
    is_competitive: s.is_competitive === true,
    sort_order: num(s.sort_order),
    note: (s.note as string | null) ?? null,
    linked_count: subCount.get(String(s.id)) ?? 0,
  }));

  return {
    year,
    years,
    goals,
    programYears,
    subsidies,
    programs: programOptions,
    drivers: ((driverRes.data ?? []) as { id: string; name: string | null; is_active: boolean | null }[]).map(
      (d) => ({ id: d.id, name: d.name ?? "", is_active: d.is_active === true }),
    ),
  };
}

// ---------------------------------------------------------------------
// 연도별 사업 쓰기
// ---------------------------------------------------------------------
export type ProgramYearInput = {
  goal_id: string | null;
  display_name: string | null;
  program_type: string;
  audit_category: string | null;
  pledge_no: number | string | null;
  is_certified: boolean;
  cert_no: string | null;
  is_new: boolean;
  target_text: string | null;
  fee_text: string | null;
  planned_sessions: number | string | null;
  planned_participants: number | string | null;
  planned_budget: number | string | null;
  subsidy_id: string | null;
  funding_note: string | null;
  manager_driver_id: string | null;
  kpis: Kpi[];
  drive_folder_url: string | null;
  status: string;
  note: string | null;
};

async function assertBelongsToYear(
  table: "business_year_goals" | "finance_subsidies",
  id: string | null,
  year: number,
  label: string,
): Promise<string | null> {
  if (!id) return null;
  const { data, error } = await supabaseAdmin.from(table).select("fiscal_year").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return `${label}을(를) 찾을 수 없습니다.`;
  if (Number((data as { fiscal_year: number }).fiscal_year) !== year)
    return `${label}이(가) ${year}년 것이 아닙니다.`;
  return null;
}

function programYearPatch(input: ProgramYearInput) {
  if (!isProgramType(input.program_type)) throw new Error("유형을 고르세요.");
  if (!isProgramYearStatus(input.status)) throw new Error("상태를 고르세요.");
  const audit = textOrNull(input.audit_category);
  if (audit && !(AUDIT_CATEGORIES as readonly string[]).includes(audit))
    throw new Error("행감 분류가 목록에 없습니다.");
  const certified = input.is_certified === true;
  return {
    goal_id: textOrNull(input.goal_id),
    display_name: textOrNull(input.display_name),
    program_type: input.program_type,
    audit_category: audit,
    pledge_no: intOrNull(input.pledge_no),
    is_certified: certified,
    cert_no: certified ? textOrNull(input.cert_no) : null,
    is_new: input.is_new === true,
    target_text: textOrNull(input.target_text),
    fee_text: textOrNull(input.fee_text),
    planned_sessions: intOrNull(input.planned_sessions),
    planned_participants: intOrNull(input.planned_participants),
    planned_budget: intOrNull(input.planned_budget),
    subsidy_id: textOrNull(input.subsidy_id),
    funding_note: textOrNull(input.funding_note),
    manager_driver_id: textOrNull(input.manager_driver_id),
    kpis: sanitizeKpis(input.kpis),
    drive_folder_url: textOrNull(input.drive_folder_url),
    status: input.status,
    note: textOrNull(input.note),
  };
}

const PY_LABEL: Record<string, string> = {
  goal_id: "분류",
  display_name: "그해 사업명",
  program_type: "유형",
  audit_category: "행감 분류",
  pledge_no: "공약 번호",
  is_certified: "인증",
  cert_no: "인증번호",
  is_new: "신규",
  target_text: "대상",
  fee_text: "이용요금",
  planned_sessions: "계획 회차",
  planned_participants: "계획 인원",
  planned_budget: "계획 예산",
  subsidy_id: "재원",
  funding_note: "재원 메모",
  manager_driver_id: "담당자",
  kpis: "성과지표",
  drive_folder_url: "드라이브 폴더",
  status: "상태",
  note: "메모",
};

function changedLabels(before: Record<string, unknown> | null, after: Record<string, unknown> | null, labels: Record<string, string>) {
  return Object.keys(labels)
    .filter((k) => JSON.stringify(before?.[k] ?? null) !== JSON.stringify(after?.[k] ?? null))
    .map((k) => labels[k]);
}

async function programName(programId: string): Promise<string> {
  const { data } = await supabaseAdmin.from("business_programs").select("name").eq("id", programId).maybeSingle();
  return String((data as { name?: string } | null)?.name ?? "");
}

export async function createProgramYearRow(
  actor: BusinessProgramActor,
  year: number,
  programId: string,
  input: ProgramYearInput,
): Promise<{ id: string } | { error: string }> {
  const patch = programYearPatch(input);
  for (const [t, id, label] of [
    ["business_year_goals", patch.goal_id, "분류"],
    ["finance_subsidies", patch.subsidy_id, "재원"],
  ] as const) {
    const msg = await assertBelongsToYear(t, id, year, label);
    if (msg) return { error: msg };
  }
  const { data: exists, error: exErr } = await supabaseAdmin
    .from("business_program_years")
    .select("id")
    .eq("program_id", programId)
    .eq("fiscal_year", year)
    .maybeSingle();
  if (exErr) throw new Error(exErr.message);
  if (exists) return { error: `이 사업은 ${year}년에 이미 있습니다.` };
  const { data: maxRows, error: maxErr } = await supabaseAdmin
    .from("business_program_years")
    .select("sort_order")
    .eq("fiscal_year", year)
    .order("sort_order", { ascending: false })
    .limit(1);
  if (maxErr) throw new Error(maxErr.message);
  const sort = num((maxRows?.[0] as { sort_order?: number } | undefined)?.sort_order) + 1;
  const { data, error } = await supabaseAdmin
    .from("business_program_years")
    .insert({ ...patch, program_id: programId, fiscal_year: year, sort_order: sort })
    .select("*")
    .single();
  if (error) return { error: dupMessage(error, `이 사업은 ${year}년에 이미 있습니다.`) };
  const row = data as Record<string, unknown>;
  const name = patch.display_name ?? (await programName(programId));
  await writeYearAudit({
    actor,
    action: "business_program_year.create",
    table: "business_program_years",
    id: String(row.id),
    summary: `연도별 사업 등록(${year}): '${name}'`,
    before: null,
    after: row,
  });
  return { id: String(row.id) };
}

export async function updateProgramYearRow(
  actor: BusinessProgramActor,
  id: string,
  input: ProgramYearInput,
): Promise<string | null> {
  const before = await loadRow("business_program_years", id);
  if (!before) return "연도별 사업을 찾을 수 없습니다.";
  const year = Number(before.fiscal_year);
  const patch = programYearPatch(input);
  for (const [t, gid, label] of [
    ["business_year_goals", patch.goal_id, "분류"],
    ["finance_subsidies", patch.subsidy_id, "재원"],
  ] as const) {
    const msg = await assertBelongsToYear(t, gid, year, label);
    if (msg) return msg;
  }
  const { data, error } = await supabaseAdmin
    .from("business_program_years")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  const after = data as Record<string, unknown>;
  const name = patch.display_name ?? (await programName(String(before.program_id)));
  const changed = changedLabels(before, after, PY_LABEL);
  await writeYearAudit({
    actor,
    action: "business_program_year.update",
    table: "business_program_years",
    id,
    summary: `연도별 사업 수정(${year}): '${name}' — ${changed.length ? changed.join("·") : "바뀐 칸 없음"}`,
    before,
    after,
  });
  return null;
}

// 연도별 사업 행만 지웁니다. business_programs 는 그대로 둡니다.
export async function deleteProgramYearRow(actor: BusinessProgramActor, id: string): Promise<string | null> {
  const before = await loadRow("business_program_years", id);
  if (!before) return "연도별 사업을 찾을 수 없습니다.";
  const { error } = await supabaseAdmin.from("business_program_years").delete().eq("id", id);
  if (error) {
    if (error.code === "23503") return "다른 기록이 이 연도별 사업을 참조하고 있어 지울 수 없습니다.";
    throw new Error(error.message);
  }
  const name = (before.display_name as string | null) ?? (await programName(String(before.program_id)));
  await writeYearAudit({
    actor,
    action: "business_program_year.delete",
    table: "business_program_years",
    id,
    summary: `연도별 사업 삭제(${String(before.fiscal_year)}): '${name}' (사업 등록부는 그대로)`,
    before,
    after: null,
  });
  return null;
}

// 새 사업 등록 전 확인용 — 분류의 사업실적 분야(legacy_category_id).
export async function goalLegacyCategory(goalId: string, year: number): Promise<{ categoryId: string } | { error: string }> {
  const { data, error } = await supabaseAdmin
    .from("business_year_goals")
    .select("fiscal_year, legacy_category_id")
    .eq("id", goalId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const g = data as { fiscal_year: number; legacy_category_id: string | null } | null;
  if (!g) return { error: "분류를 찾을 수 없습니다." };
  if (Number(g.fiscal_year) !== year) return { error: `분류가 ${year}년 것이 아닙니다.` };
  if (!g.legacy_category_id)
    return { error: "이 분류에 연결된 사업실적 분야가 없어 새 사업을 만들 수 없습니다. 분류 탭에서 확인하세요." };
  return { categoryId: g.legacy_category_id };
}

// ---------------------------------------------------------------------
// 분류(business_year_goals)
// ---------------------------------------------------------------------
export type GoalInput = { name: string; goal_kind: string; sort_order: number | string | null; note: string | null };

// 같은 이름의 business_categories 를 찾고, 없으면 끝 번호로 만듭니다(사업실적 화면 호환).
async function ensureLegacyCategory(name: string): Promise<string> {
  const { data: found, error } = await supabaseAdmin
    .from("business_categories")
    .select("id")
    .eq("name", name)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (found) return String((found as { id: string }).id);
  const { data: maxRows, error: maxErr } = await supabaseAdmin
    .from("business_categories")
    .select("sort_order")
    .order("sort_order", { ascending: false })
    .limit(1);
  if (maxErr) throw new Error(maxErr.message);
  const sort = num((maxRows?.[0] as { sort_order?: number } | undefined)?.sort_order) + 1;
  const { data, error: insErr } = await supabaseAdmin
    .from("business_categories")
    .insert({ name, sort_order: sort })
    .select("id")
    .single();
  if (insErr) {
    if (insErr.code === "23505") {
      const again = await supabaseAdmin.from("business_categories").select("id").eq("name", name).single();
      if (again.error) throw new Error(again.error.message);
      return String((again.data as { id: string }).id);
    }
    throw new Error(insErr.message);
  }
  return String((data as { id: string }).id);
}

export async function createGoalRow(
  actor: BusinessProgramActor,
  year: number,
  input: GoalInput,
): Promise<{ id: string } | { error: string }> {
  const name = String(input.name ?? "").trim();
  if (!name) return { error: "분류 이름을 입력하세요." };
  if (!isGoalKind(input.goal_kind)) return { error: "구분을 고르세요." };
  const { data: dup } = await supabaseAdmin
    .from("business_year_goals")
    .select("id")
    .eq("fiscal_year", year)
    .eq("name", name)
    .maybeSingle();
  if (dup) return { error: `${year}년에 같은 이름의 분류가 이미 있습니다.` };
  let sort = intOrNull(input.sort_order);
  if (sort === null) {
    const { data: maxRows } = await supabaseAdmin
      .from("business_year_goals")
      .select("sort_order")
      .eq("fiscal_year", year)
      .order("sort_order", { ascending: false })
      .limit(1);
    sort = num((maxRows?.[0] as { sort_order?: number } | undefined)?.sort_order) + 1;
  }
  const legacy = await ensureLegacyCategory(name);
  const { data, error } = await supabaseAdmin
    .from("business_year_goals")
    .insert({
      fiscal_year: year,
      name,
      goal_kind: input.goal_kind,
      sort_order: sort,
      legacy_category_id: legacy,
      note: textOrNull(input.note),
    })
    .select("*")
    .single();
  if (error) return { error: dupMessage(error, `${year}년에 같은 이름의 분류가 이미 있습니다.`) };
  const row = data as Record<string, unknown>;
  await writeYearAudit({
    actor,
    action: "business_year_goal.create",
    table: "business_year_goals",
    id: String(row.id),
    summary: `분류 등록(${year}): '${name}'`,
    before: null,
    after: row,
  });
  return { id: String(row.id) };
}

const GOAL_LABEL: Record<string, string> = {
  name: "이름",
  goal_kind: "구분",
  sort_order: "순서",
  note: "메모",
  is_active: "사용 여부",
};

export async function updateGoalRow(
  actor: BusinessProgramActor,
  id: string,
  patch: Partial<{ name: string; goal_kind: string; sort_order: number | string | null; note: string | null; is_active: boolean }>,
): Promise<string | null> {
  const before = await loadRow("business_year_goals", id);
  if (!before) return "분류를 찾을 수 없습니다.";
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.name !== undefined) {
    const name = String(patch.name).trim();
    if (!name) return "분류 이름을 입력하세요.";
    row.name = name;
  }
  if (patch.goal_kind !== undefined) {
    if (!isGoalKind(patch.goal_kind)) return "구분을 고르세요.";
    row.goal_kind = patch.goal_kind;
  }
  if (patch.sort_order !== undefined) row.sort_order = intOrNull(patch.sort_order) ?? 0;
  if (patch.note !== undefined) row.note = textOrNull(patch.note);
  if (patch.is_active !== undefined) row.is_active = patch.is_active === true;
  const { data, error } = await supabaseAdmin
    .from("business_year_goals")
    .update(row)
    .eq("id", id)
    .select("*")
    .single();
  if (error) return dupMessage(error, "같은 해에 같은 이름의 분류가 이미 있습니다.");
  const after = data as Record<string, unknown>;
  const changed = changedLabels(before, after, GOAL_LABEL);
  await writeYearAudit({
    actor,
    action: "business_year_goal.update",
    table: "business_year_goals",
    id,
    summary: `분류 수정(${String(before.fiscal_year)}): '${String(after.name)}' — ${changed.length ? changed.join("·") : "바뀐 칸 없음"}`,
    before,
    after,
  });
  return null;
}

export async function deleteGoalRow(actor: BusinessProgramActor, id: string): Promise<string | null> {
  const before = await loadRow("business_year_goals", id);
  if (!before) return "분류를 찾을 수 없습니다.";
  const { count, error: cErr } = await supabaseAdmin
    .from("business_program_years")
    .select("id", { count: "exact", head: true })
    .eq("goal_id", id);
  if (cErr) throw new Error(cErr.message);
  if ((count ?? 0) > 0) return `이 분류에 사업 ${count}개가 붙어 있어 삭제할 수 없습니다. 사용 중지를 쓰세요.`;
  const { error } = await supabaseAdmin.from("business_year_goals").delete().eq("id", id);
  if (error) {
    if (error.code === "23503") return "다른 기록이 이 분류를 참조하고 있어 삭제할 수 없습니다. 사용 중지를 쓰세요.";
    throw new Error(error.message);
  }
  await writeYearAudit({
    actor,
    action: "business_year_goal.delete",
    table: "business_year_goals",
    id,
    summary: `분류 삭제(${String(before.fiscal_year)}): '${String(before.name)}'`,
    before,
    after: null,
  });
  return null;
}

// ---------------------------------------------------------------------
// 재원(finance_subsidies) — amount_total 은 DB 자동 계산 열이라 쓰지 않습니다.
// ---------------------------------------------------------------------
export type SubsidyInput = {
  name: string;
  provider: string | null;
  amount_national: number | string | null;
  amount_city: number | string | null;
  amount_district: number | string | null;
  amount_self: number | string | null;
  amount_other: number | string | null;
  received_amount: number | string | null;
  contract_start: string | null;
  contract_end: string | null;
  settlement_due: string | null;
  is_competitive: boolean;
  sort_order: number | string | null;
  note: string | null;
};

function subsidyPatch(input: SubsidyInput) {
  const name = String(input.name ?? "").trim();
  if (!name) throw new Error("보조사업명을 입력하세요.");
  const amt = (v: unknown) => {
    const n = intOrNull(v) ?? 0;
    if (n < 0) throw new Error("금액은 0 이상이어야 합니다.");
    return n;
  };
  return {
    name,
    provider: textOrNull(input.provider),
    amount_national: amt(input.amount_national),
    amount_city: amt(input.amount_city),
    amount_district: amt(input.amount_district),
    amount_self: amt(input.amount_self),
    amount_other: amt(input.amount_other),
    received_amount: intOrNull(input.received_amount),
    contract_start: dateOrNull(input.contract_start),
    contract_end: dateOrNull(input.contract_end),
    settlement_due: dateOrNull(input.settlement_due),
    is_competitive: input.is_competitive === true,
    sort_order: intOrNull(input.sort_order) ?? 0,
    note: textOrNull(input.note),
  };
}

const SUB_LABEL: Record<string, string> = {
  name: "보조사업명",
  provider: "지원기관",
  amount_national: "국비",
  amount_city: "시비",
  amount_district: "구비",
  amount_self: "자부담",
  amount_other: "기타",
  received_amount: "실제 교부액",
  contract_start: "협약 시작",
  contract_end: "협약 끝",
  settlement_due: "정산 기한",
  is_competitive: "공모 여부",
  sort_order: "순서",
  note: "메모",
};

export async function createSubsidyRow(
  actor: BusinessProgramActor,
  year: number,
  input: SubsidyInput,
): Promise<{ id: string } | { error: string }> {
  const patch = subsidyPatch(input);
  const { data, error } = await supabaseAdmin
    .from("finance_subsidies")
    .insert({ ...patch, fiscal_year: year })
    .select("*")
    .single();
  if (error) return { error: dupMessage(error, `${year}년에 같은 이름의 보조사업이 이미 있습니다.`) };
  const row = data as Record<string, unknown>;
  await writeYearAudit({
    actor,
    action: "finance_subsidy.create",
    table: "finance_subsidies",
    id: String(row.id),
    summary: `재원 등록(${year}): '${patch.name}'`,
    before: null,
    after: row,
  });
  return { id: String(row.id) };
}

export async function updateSubsidyRow(actor: BusinessProgramActor, id: string, input: SubsidyInput): Promise<string | null> {
  const before = await loadRow("finance_subsidies", id);
  if (!before) return "재원을 찾을 수 없습니다.";
  const patch = subsidyPatch(input);
  const { data, error } = await supabaseAdmin
    .from("finance_subsidies")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select("*")
    .single();
  if (error) return dupMessage(error, "같은 해에 같은 이름의 보조사업이 이미 있습니다.");
  const after = data as Record<string, unknown>;
  const changed = changedLabels(before, after, SUB_LABEL);
  await writeYearAudit({
    actor,
    action: "finance_subsidy.update",
    table: "finance_subsidies",
    id,
    summary: `재원 수정(${String(before.fiscal_year)}): '${patch.name}' — ${changed.length ? changed.join("·") : "바뀐 칸 없음"}`,
    before,
    after,
  });
  return null;
}

export async function deleteSubsidyRow(actor: BusinessProgramActor, id: string): Promise<string | null> {
  const before = await loadRow("finance_subsidies", id);
  if (!before) return "재원을 찾을 수 없습니다.";
  const { count, error: cErr } = await supabaseAdmin
    .from("business_program_years")
    .select("id", { count: "exact", head: true })
    .eq("subsidy_id", id);
  if (cErr) throw new Error(cErr.message);
  if ((count ?? 0) > 0) return `이 재원에 연결된 사업이 ${count}개 있어 삭제할 수 없습니다. 먼저 사업의 재원 연결을 바꾸세요.`;
  const { error } = await supabaseAdmin.from("finance_subsidies").delete().eq("id", id);
  if (error) {
    if (error.code === "23503") return "다른 기록이 이 재원을 참조하고 있어 삭제할 수 없습니다.";
    throw new Error(error.message);
  }
  await writeYearAudit({
    actor,
    action: "finance_subsidy.delete",
    table: "finance_subsidies",
    id,
    summary: `재원 삭제(${String(before.fiscal_year)}): '${String(before.name)}'`,
    before,
    after: null,
  });
  return null;
}

// ---------------------------------------------------------------------
// 직전 연도 → 선택 연도 복사
// ---------------------------------------------------------------------
export type CopyPreview = {
  fromYear: number;
  toYear: number;
  goals: { copy: number; skip: number };
  subsidies: { copy: number; skip: number; included: boolean };
  programs: { copy: number; skip: number; subsidyUnlinked: number; goalUnlinked: number };
};

type CopyPlan = {
  preview: CopyPreview;
  goalsToInsert: Record<string, unknown>[];
  subsidiesToInsert: Record<string, unknown>[];
  // 프로그램 행은 분류·재원 id 를 새로 넣은 뒤에 이름으로 맞춥니다.
  programsToInsert: { row: Record<string, unknown>; goalName: string | null; subsidyName: string | null }[];
};

async function buildCopyPlan(toYear: number, includeSubsidies: boolean): Promise<CopyPlan> {
  const fromYear = toYear - 1;
  const [pg, ng, ps, ns, pp, np] = await Promise.all([
    supabaseAdmin.from("business_year_goals").select("*").eq("fiscal_year", fromYear),
    supabaseAdmin.from("business_year_goals").select("id,name").eq("fiscal_year", toYear),
    supabaseAdmin.from("finance_subsidies").select("*").eq("fiscal_year", fromYear),
    supabaseAdmin.from("finance_subsidies").select("id,name").eq("fiscal_year", toYear),
    fetchAll<Record<string, unknown>>((f, t) =>
      supabaseAdmin.from("business_program_years").select("*").eq("fiscal_year", fromYear).order("id").range(f, t),
    ),
    fetchAll<Record<string, unknown>>((f, t) =>
      supabaseAdmin.from("business_program_years").select("program_id").eq("fiscal_year", toYear).order("id").range(f, t),
    ),
  ]);
  for (const r of [pg, ng, ps, ns]) if (r.error) throw new Error(r.error.message);
  const prevGoals = (pg.data ?? []) as Record<string, unknown>[];
  const newGoalNames = new Set(((ng.data ?? []) as { name: string }[]).map((g) => g.name));
  const prevSubs = (ps.data ?? []) as Record<string, unknown>[];
  const newSubNames = new Set(((ns.data ?? []) as { name: string }[]).map((s) => s.name));
  const existingPrograms = new Set(np.map((r) => String(r.program_id)));

  const goalsToInsert = prevGoals
    .filter((g) => !newGoalNames.has(String(g.name)))
    .map((g) => ({
      fiscal_year: toYear,
      name: g.name,
      goal_kind: g.goal_kind,
      sort_order: g.sort_order,
      legacy_category_id: g.legacy_category_id,
      is_active: g.is_active,
      note: g.note,
    }));
  const subsidiesToInsert = includeSubsidies
    ? prevSubs
        .filter((s) => !newSubNames.has(String(s.name)))
        .map((s) => ({
          fiscal_year: toYear,
          name: s.name,
          provider: s.provider,
          amount_national: 0,
          amount_city: 0,
          amount_district: 0,
          amount_self: 0,
          amount_other: 0,
          received_amount: null,
          contract_start: null,
          contract_end: null,
          settlement_due: null,
          is_competitive: s.is_competitive,
          sort_order: s.sort_order,
          note: s.note,
        }))
    : [];

  const goalNameById = new Map(prevGoals.map((g) => [String(g.id), String(g.name)]));
  const subNameById = new Map(prevSubs.map((s) => [String(s.id), String(s.name)]));
  const finalGoalNames = new Set([...newGoalNames, ...goalsToInsert.map((g) => String(g.name))]);
  const finalSubNames = new Set([...newSubNames, ...subsidiesToInsert.map((s) => String(s.name))]);

  let skip = 0;
  let subsidyUnlinked = 0;
  let goalUnlinked = 0;
  const programsToInsert: CopyPlan["programsToInsert"] = [];
  for (const r of pp) {
    if (existingPrograms.has(String(r.program_id))) {
      skip += 1;
      continue;
    }
    const goalName = r.goal_id ? goalNameById.get(String(r.goal_id)) ?? null : null;
    const subName = r.subsidy_id ? subNameById.get(String(r.subsidy_id)) ?? null : null;
    if (goalName && !finalGoalNames.has(goalName)) goalUnlinked += 1;
    if (subName && !finalSubNames.has(subName)) subsidyUnlinked += 1;
    programsToInsert.push({
      goalName,
      subsidyName: subName,
      row: {
        program_id: r.program_id,
        fiscal_year: toYear,
        display_name: r.display_name,
        program_type: r.program_type,
        audit_category: r.audit_category,
        pledge_no: r.pledge_no,
        is_certified: r.is_certified,
        cert_no: r.cert_no,
        is_new: r.is_new,
        target_text: r.target_text,
        fee_text: r.fee_text,
        planned_sessions: r.planned_sessions,
        planned_participants: r.planned_participants,
        planned_budget: r.planned_budget,
        funding_note: r.funding_note,
        manager_driver_id: r.manager_driver_id,
        kpis: r.kpis ?? [],
        annual_plan_doc_id: null,
        annual_eval_doc_id: null,
        drive_folder_url: null,
        status: "planned",
        sort_order: r.sort_order,
        note: r.note,
      },
    });
  }

  return {
    preview: {
      fromYear,
      toYear,
      goals: { copy: goalsToInsert.length, skip: prevGoals.length - goalsToInsert.length },
      subsidies: {
        copy: subsidiesToInsert.length,
        skip: includeSubsidies ? prevSubs.length - subsidiesToInsert.length : prevSubs.length,
        included: includeSubsidies,
      },
      programs: { copy: programsToInsert.length, skip, subsidyUnlinked, goalUnlinked },
    },
    goalsToInsert,
    subsidiesToInsert,
    programsToInsert,
  };
}

export async function previewYearCopy(toYear: number, includeSubsidies: boolean): Promise<CopyPreview> {
  return (await buildCopyPlan(toYear, includeSubsidies)).preview;
}

// 한 서버 작업에서 분류 → 재원 → 연도별 사업 순으로 넣습니다.
//   (DB 함수를 새로 만들지 않으므로 하나의 DB 트랜잭션은 아닙니다. 중간에 실패해도
//    이미 있는 이름·(사업, 연도)는 건너뛰므로 다시 실행하면 나머지만 이어서 들어갑니다.)
export async function runYearCopy(
  actor: BusinessProgramActor,
  toYear: number,
  includeSubsidies: boolean,
): Promise<CopyPreview> {
  const plan = await buildCopyPlan(toYear, includeSubsidies);
  if (plan.goalsToInsert.length) {
    const { error } = await supabaseAdmin.from("business_year_goals").insert(plan.goalsToInsert);
    if (error) throw new Error(`분류 복사 실패: ${error.message}`);
  }
  if (plan.subsidiesToInsert.length) {
    const { error } = await supabaseAdmin.from("finance_subsidies").insert(plan.subsidiesToInsert);
    if (error) throw new Error(`재원 복사 실패(분류는 복사됨): ${error.message}`);
  }
  if (plan.programsToInsert.length) {
    const [g, s] = await Promise.all([
      supabaseAdmin.from("business_year_goals").select("id,name").eq("fiscal_year", toYear),
      supabaseAdmin.from("finance_subsidies").select("id,name").eq("fiscal_year", toYear),
    ]);
    if (g.error) throw new Error(g.error.message);
    if (s.error) throw new Error(s.error.message);
    const goalId = new Map(((g.data ?? []) as { id: string; name: string }[]).map((x) => [x.name, x.id]));
    const subId = new Map(((s.data ?? []) as { id: string; name: string }[]).map((x) => [x.name, x.id]));
    const rows = plan.programsToInsert.map((p) => ({
      ...p.row,
      goal_id: p.goalName ? goalId.get(p.goalName) ?? null : null,
      subsidy_id: p.subsidyName ? subId.get(p.subsidyName) ?? null : null,
    }));
    const { error } = await supabaseAdmin.from("business_program_years").insert(rows);
    if (error) throw new Error(`연도별 사업 복사 실패(분류·재원은 복사됨): ${error.message}`);
  }
  const p = plan.preview;
  await writeYearAudit({
    actor,
    action: "business_program_year.copy_year",
    table: "business_program_years",
    id: String(toYear),
    summary: `연도 복사 ${p.fromYear} → ${p.toYear}: 분류 ${p.goals.copy}건, 재원 ${p.subsidies.copy}건, 사업 ${p.programs.copy}건 복사(사업 ${p.programs.skip}건 건너뜀)`,
    before: null,
    after: p,
  });
  return p;
}
