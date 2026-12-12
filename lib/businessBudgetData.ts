// 연도별 사업 '예산' — 서버 전용 데이터 읽기·쓰기(클라이언트 import 금지).
//   표: business_program_budget_lines(예산 줄) · business_program_budget_changes(확정 뒤 금액 변경 기록)
//       + business_program_years 의 budget_kind·expected_revenue·budget_locked_at·budget_locked_by
//   보기: v_program_year_budget(사업별 합계·집행) · v_account_budget_match(과목별 맞춤 검사)
//   ⚠️ 표 구조는 운영 DB 에 이미 적용돼 있습니다. 여기서는 행만 읽고 씁니다.
//   권한 검사는 호출하는 서버 액션(app/(app)/business-years/budgetActions.ts)이 하고,
//   '확정 전/후' 에 따라 달라지는 규칙은 여기서 한 번 더 막습니다(화면을 거치지 않는 호출 대비).
//     · 확정 전 — 재직 직원 누구나 줄 추가·수정·삭제. original_amount = current_amount.
//     · 확정(처음 계획 확정) — 관리자만. budget_locked_at·by, 각 줄 locked_at.
//     · 확정 후 — 금액은 '금액 변경'(관리자, 사유 필수)으로만. changes 에 기록하고 current_amount 갱신.
//                새 줄도 관리자만, 변경 기록(before 0)과 함께. 줄 삭제는 안 됨(0원으로 변경).
//   확정·확정 뒤 금액 변경·확정 뒤 새 줄은 DB 함수(budget_lock · budget_change_line · budget_add_line_locked)
//   하나로 저장합니다 — 줄과 변경 기록이 함께 저장되거나 함께 취소됩니다.
//   변경 기록은 audit_logs(writeYearAudit — 사업실적과 같은 열 모양)에 남기고, 실패해도 본 동작은 막지 않습니다.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import type { BusinessProgramActor } from "@/lib/businessProgramAccess";
import { writeYearAudit } from "@/lib/businessYearData";
import { labelOf } from "@/lib/businessYearOptions";
import {
  CHANGE_KINDS,
  calcLineAmount,
  isBudgetKind,
  isBudgetSide,
  isChangeKind,
  isFundingSource,
  type BudgetKind,
  type BudgetSide,
  type ChangeKind,
  type FundingSource,
} from "@/lib/businessBudgetOptions";

// ---------------------------------------------------------------------
// 타입
// ---------------------------------------------------------------------
export type BudgetAccount = {
  id: string;
  side: BudgetSide;
  org_unit: string;
  hang_name: string;
  mok_name: string;
  semok_name: string | null;
  is_provisional: boolean;
  is_active: boolean;
};

export type BudgetLine = {
  id: string;
  side: BudgetSide;
  account_id: string | null;
  item_name: string;
  funding_source: FundingSource;
  subsidy_id: string | null;
  unit_price: number | null;
  qty: number | null;
  times: number | null;
  calc_note: string | null;
  original_amount: number;
  current_amount: number;
  locked_at: string | null;
  sort_order: number;
  note: string | null;
};

export type BudgetChange = {
  id: string;
  line_id: string | null;
  change_kind: ChangeKind;
  before_amount: number;
  after_amount: number;
  reason: string;
  approval_doc_id: string | null;
  changed_by_name: string | null;
  changed_at: string;
};

export type BudgetSummary = {
  exp_original: number;
  exp_current: number;
  rev_planned: number;
  executed: number;
  revenue_received: number;
  exec_rate: number | null;
  revenue_over_expected: number | null;
};

export type ApprovalDocOption = { id: string; label: string };

export type ProgramBudget = {
  programYearId: string;
  fiscalYear: number;
  budget_kind: BudgetKind;
  expected_revenue: number | null;
  budget_locked_at: string | null;
  budget_locked_by: string | null;
  lines: BudgetLine[];
  changes: BudgetChange[];
  summary: BudgetSummary;
  accounts: BudgetAccount[];
  approvalDocs: ApprovalDocOption[];
};

// 목록 화면 열(현재 예산·집행률)용.
export type BudgetBrief = { exp_current: number; exec_rate: number | null; locked: boolean };

// ---------------------------------------------------------------------
// 공통 도우미
// ---------------------------------------------------------------------
const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v) || 0);
const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const s = typeof v === "string" ? v.replace(/,/g, "").trim() : v;
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const intOrNull = (v: unknown): number | null => {
  const n = numOrNull(v);
  return n === null ? null : Math.trunc(n);
};
const textOrNull = (v: unknown): string | null => {
  const s = typeof v === "string" ? v.trim() : v === null || v === undefined ? "" : String(v).trim();
  return s ? s : null;
};
const MAX_AMOUNT = 1_000_000_000_000; // 1조 — 잘못 친 자릿수 막기

function amountOf(v: unknown, label: string): number {
  const n = intOrNull(v);
  if (n === null) return 0;
  if (n < 0) throw new Error(`${label}은(는) 0원 이상이어야 합니다.`);
  if (n > MAX_AMOUNT) throw new Error(`${label}이(가) 너무 큽니다.`);
  return n;
}

function lineOf(r: Record<string, unknown>): BudgetLine {
  return {
    id: String(r.id),
    side: (isBudgetSide(r.side) ? r.side : "expenditure") as BudgetSide,
    account_id: (r.account_id as string | null) ?? null,
    item_name: String(r.item_name ?? ""),
    funding_source: (isFundingSource(r.funding_source) ? r.funding_source : "other") as FundingSource,
    subsidy_id: (r.subsidy_id as string | null) ?? null,
    unit_price: numOrNull(r.unit_price),
    qty: numOrNull(r.qty),
    times: numOrNull(r.times),
    calc_note: (r.calc_note as string | null) ?? null,
    original_amount: num(r.original_amount),
    current_amount: num(r.current_amount),
    locked_at: (r.locked_at as string | null) ?? null,
    sort_order: num(r.sort_order),
    note: (r.note as string | null) ?? null,
  };
}

type PyHead = {
  id: string;
  fiscal_year: number;
  program_id: string;
  display_name: string | null;
  budget_kind: string;
  expected_revenue: number | null;
  budget_locked_at: string | null;
  budget_locked_by: string | null;
};

async function loadPy(id: string): Promise<PyHead | null> {
  const { data, error } = await supabaseAdmin
    .from("business_program_years")
    .select("id,fiscal_year,program_id,display_name,budget_kind,expected_revenue,budget_locked_at,budget_locked_by")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const r = data as Record<string, unknown>;
  return {
    id: String(r.id),
    fiscal_year: Number(r.fiscal_year),
    program_id: String(r.program_id),
    display_name: (r.display_name as string | null) ?? null,
    budget_kind: String(r.budget_kind ?? "fixed"),
    expected_revenue: numOrNull(r.expected_revenue),
    budget_locked_at: (r.budget_locked_at as string | null) ?? null,
    budget_locked_by: (r.budget_locked_by as string | null) ?? null,
  };
}

async function pyName(py: PyHead): Promise<string> {
  if (py.display_name?.trim()) return py.display_name.trim();
  const { data } = await supabaseAdmin.from("business_programs").select("name").eq("id", py.program_id).maybeSingle();
  return String((data as { name?: string } | null)?.name ?? "");
}

async function loadLineRow(id: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabaseAdmin.from("business_program_budget_lines").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as Record<string, unknown> | null) ?? null;
}

async function assertAccount(accountId: string | null, year: number, side: BudgetSide): Promise<string | null> {
  if (!accountId) return null;
  const { data, error } = await supabaseAdmin
    .from("finance_accounts")
    .select("fiscal_year,side")
    .eq("id", accountId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return "과목을 찾을 수 없습니다.";
  const a = data as { fiscal_year: number; side: string };
  if (Number(a.fiscal_year) !== year) return `과목이 ${year}년 것이 아닙니다.`;
  if (a.side !== side) return side === "expenditure" ? "지출 줄에는 지출 과목을 고르세요." : "수입 줄에는 수입 과목을 고르세요.";
  return null;
}

async function assertSubsidy(subsidyId: string | null, year: number): Promise<string | null> {
  if (!subsidyId) return null;
  const { data, error } = await supabaseAdmin.from("finance_subsidies").select("fiscal_year").eq("id", subsidyId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return "재원(보조사업)을 찾을 수 없습니다.";
  if (Number((data as { fiscal_year: number }).fiscal_year) !== year) return `재원(보조사업)이 ${year}년 것이 아닙니다.`;
  return null;
}

async function assertApprovalDoc(id: string | null): Promise<string | null> {
  if (!id) return null;
  const { data, error } = await supabaseAdmin.from("approval_documents").select("id").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? null : "결재 문서를 찾을 수 없습니다.";
}

function docLabel(r: Record<string, unknown>): string {
  const no = textOrNull(r.doc_no_label) ?? (r.doc_no !== null && r.doc_no !== undefined ? `제${String(r.doc_no)}호` : null);
  const title = textOrNull(r.title) ?? "(제목 없음)";
  return no ? `${no} ${title}` : title;
}

// ---------------------------------------------------------------------
// 읽기
// ---------------------------------------------------------------------
function summaryOf(r: Record<string, unknown> | null): BudgetSummary {
  return {
    exp_original: num(r?.exp_original),
    exp_current: num(r?.exp_current),
    rev_planned: num(r?.rev_planned),
    executed: num(r?.executed),
    revenue_received: num(r?.revenue_received),
    exec_rate: numOrNull(r?.exec_rate),
    revenue_over_expected: numOrNull(r?.revenue_over_expected),
  };
}

export async function loadProgramBudget(programYearId: string): Promise<ProgramBudget | null> {
  const py = await loadPy(programYearId);
  if (!py) return null;
  const [lineRes, changeRes, sumRes, accRes, docRes] = await Promise.all([
    supabaseAdmin
      .from("business_program_budget_lines")
      .select("*")
      .eq("program_year_id", py.id)
      .order("side") // expenditure → revenue(지출 먼저)
      .order("sort_order")
      .order("created_at"),
    supabaseAdmin
      .from("business_program_budget_changes")
      .select("*")
      .eq("program_year_id", py.id)
      .order("changed_at", { ascending: false }),
    supabaseAdmin.from("v_program_year_budget").select("*").eq("program_year_id", py.id).maybeSingle(),
    supabaseAdmin
      .from("finance_accounts")
      .select("id,side,org_unit,hang_name,mok_name,semok_name,is_provisional,is_active,sort_order")
      .eq("fiscal_year", py.fiscal_year)
      .order("side")
      .order("sort_order")
      .order("code_path"),
    supabaseAdmin
      .from("approval_documents")
      .select("id,doc_no,doc_no_label,title,created_at")
      .eq("fiscal_year", py.fiscal_year)
      .order("created_at", { ascending: false })
      .limit(300),
  ]);
  for (const r of [lineRes, changeRes, sumRes, accRes, docRes]) if (r.error) throw new Error(r.error.message);

  const changes: BudgetChange[] = ((changeRes.data ?? []) as Record<string, unknown>[]).map((c) => ({
    id: String(c.id),
    line_id: (c.line_id as string | null) ?? null,
    change_kind: (isChangeKind(c.change_kind) ? c.change_kind : "revision") as ChangeKind,
    before_amount: num(c.before_amount),
    after_amount: num(c.after_amount),
    reason: String(c.reason ?? ""),
    approval_doc_id: (c.approval_doc_id as string | null) ?? null,
    changed_by_name: (c.changed_by_name as string | null) ?? null,
    changed_at: String(c.changed_at),
  }));

  // 변경 기록이 가리키는 결재 문서가 최근 300건 밖이면 따로 읽어 이름을 붙입니다.
  const docs = ((docRes.data ?? []) as Record<string, unknown>[]).map((d) => ({ id: String(d.id), label: docLabel(d) }));
  const known = new Set(docs.map((d) => d.id));
  const missing = [...new Set(changes.map((c) => c.approval_doc_id).filter((x): x is string => !!x && !known.has(x)))];
  if (missing.length) {
    const { data, error } = await supabaseAdmin.from("approval_documents").select("id,doc_no,doc_no_label,title").in("id", missing);
    if (error) throw new Error(error.message);
    for (const d of (data ?? []) as Record<string, unknown>[]) docs.push({ id: String(d.id), label: docLabel(d) });
  }

  return {
    programYearId: py.id,
    fiscalYear: py.fiscal_year,
    budget_kind: (isBudgetKind(py.budget_kind) ? py.budget_kind : "fixed") as BudgetKind,
    expected_revenue: py.expected_revenue,
    budget_locked_at: py.budget_locked_at,
    budget_locked_by: py.budget_locked_by,
    lines: ((lineRes.data ?? []) as Record<string, unknown>[]).map(lineOf),
    changes,
    summary: summaryOf((sumRes.data as Record<string, unknown> | null) ?? null),
    accounts: ((accRes.data ?? []) as Record<string, unknown>[]).map((a) => ({
      id: String(a.id),
      side: (isBudgetSide(a.side) ? a.side : "expenditure") as BudgetSide,
      org_unit: String(a.org_unit ?? ""),
      hang_name: String(a.hang_name ?? ""),
      mok_name: String(a.mok_name ?? ""),
      semok_name: (a.semok_name as string | null) ?? null,
      is_provisional: a.is_provisional === true,
      is_active: a.is_active !== false,
    })),
    approvalDocs: docs,
  };
}

// 목록 화면 — 사업별 현재 예산·집행률.
export async function loadBudgetBriefs(year: number): Promise<Record<string, BudgetBrief>> {
  const out: Record<string, BudgetBrief> = {};
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabaseAdmin
      .from("v_program_year_budget")
      .select("program_year_id,exp_current,exec_rate,budget_locked_at")
      .eq("fiscal_year", year)
      .order("program_year_id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const list = (data ?? []) as Record<string, unknown>[];
    for (const r of list)
      out[String(r.program_year_id)] = {
        exp_current: num(r.exp_current),
        exec_rate: numOrNull(r.exec_rate),
        locked: !!r.budget_locked_at,
      };
    if (list.length < PAGE) break;
  }
  return out;
}

// ---------------------------------------------------------------------
// 예산 성격(고정형/수입연동형) · 예상 수입
// ---------------------------------------------------------------------
export type BudgetSettingsInput = { budget_kind: string; expected_revenue: number | string | null };

export async function saveBudgetSettingsRow(
  actor: BusinessProgramActor,
  programYearId: string,
  input: BudgetSettingsInput,
): Promise<string | null> {
  const py = await loadPy(programYearId);
  if (!py) return "연도별 사업을 찾을 수 없습니다.";
  if (py.budget_locked_at && !actor.canManage) return "처음 계획을 확정한 뒤에는 관장·부장·사업 관리 담당만 바꿀 수 있습니다.";
  if (!isBudgetKind(input.budget_kind)) return "예산 성격을 고르세요.";
  const kind = input.budget_kind;
  const expected = kind === "revenue_linked" ? (intOrNull(input.expected_revenue) === null ? null : amountOf(input.expected_revenue, "예상 수입")) : null;
  const before = { budget_kind: py.budget_kind, expected_revenue: py.expected_revenue };
  const after = { budget_kind: kind, expected_revenue: expected };
  if (JSON.stringify(before) === JSON.stringify(after)) return null;
  const { error } = await supabaseAdmin
    .from("business_program_years")
    .update({ ...after, updated_at: new Date().toISOString() })
    .eq("id", py.id);
  if (error) throw new Error(error.message);
  await writeYearAudit({
    actor,
    action: "business_program_budget.settings",
    table: "business_program_years",
    id: py.id,
    summary: `예산 성격(${py.fiscal_year}): '${await pyName(py)}' — ${kind === "revenue_linked" ? `수입연동형(예상 수입 ${expected === null ? "없음" : `${expected.toLocaleString("ko-KR")}원`})` : "고정형"}`,
    before,
    after,
  });
  return null;
}

// ---------------------------------------------------------------------
// 예산 줄
// ---------------------------------------------------------------------
export type BudgetLineInput = {
  side: string;
  account_id: string | null;
  item_name: string;
  funding_source: string;
  subsidy_id?: string | null;
  unit_price: number | string | null;
  qty: number | string | null;
  times: number | string | null;
  amount: number | string | null; // 비우면 단가×인원×횟수
  calc_note: string | null;
  note: string | null;
};

// 확정 뒤 금액이 바뀌는 작업(새 줄·금액 변경)에 붙이는 변경 정보.
export type ChangeMeta = { change_kind: string; reason: string; approval_doc_id: string | null };

function linePatch(input: BudgetLineInput) {
  if (!isBudgetSide(input.side)) throw new Error("지출/수입을 고르세요.");
  if (!isFundingSource(input.funding_source)) throw new Error("재원을 고르세요.");
  const item = textOrNull(input.item_name);
  if (!item) throw new Error("항목 이름을 입력하세요.");
  const unit = intOrNull(input.unit_price);
  if (unit !== null && (unit < 0 || unit > MAX_AMOUNT)) throw new Error("단가가 올바르지 않습니다.");
  const qty = numOrNull(input.qty);
  const times = numOrNull(input.times);
  for (const [v, label] of [[qty, "인원(수량)"], [times, "횟수"]] as const)
    if (v !== null && (v < 0 || v > 1_000_000)) throw new Error(`${label}이(가) 올바르지 않습니다.`);
  const typed = intOrNull(input.amount);
  const amount = typed !== null ? amountOf(typed, "금액") : calcLineAmount(unit, qty, times) ?? 0;
  if (amount > MAX_AMOUNT) throw new Error("금액이 너무 큽니다.");
  return {
    descriptive: {
      side: input.side as BudgetSide,
      account_id: textOrNull(input.account_id),
      item_name: item,
      funding_source: input.funding_source as FundingSource,
      subsidy_id: textOrNull(input.subsidy_id ?? null),
      calc_note: textOrNull(input.calc_note),
      note: textOrNull(input.note),
    },
    calc: { unit_price: unit, qty, times },
    amount,
  };
}

function validMeta(meta: ChangeMeta | null | undefined): { change_kind: ChangeKind; reason: string; approval_doc_id: string | null } {
  if (!meta) throw new Error("확정 뒤 금액을 바꿀 때는 변경 종류와 사유를 입력해야 합니다.");
  if (!isChangeKind(meta.change_kind)) throw new Error("변경 종류를 고르세요.");
  const reason = textOrNull(meta.reason);
  if (!reason) throw new Error("변경 사유를 입력하세요.");
  return { change_kind: meta.change_kind, reason, approval_doc_id: textOrNull(meta.approval_doc_id) };
}

// DB 묶음 처리 함수(budget_lock · budget_change_line · budget_add_line_locked)가 던지는 오류 코드 → 쉬운 말.
//   한 함수 안에서 줄·기록이 함께 저장되거나 함께 취소됩니다(중간에 일부만 남지 않음).
const RPC_ERRORS: Record<string, string> = {
  stale_amount: "그 사이 다른 사람이 이 줄의 금액을 먼저 바꿨습니다. 화면을 새로 고친 뒤 다시 하세요.",
  transfer_insufficient: "상대 줄의 금액보다 많이 옮길 수 없습니다.",
  transfer_target_required: "'줄 사이 이동'은 금액을 주고받을 상대 줄(이 줄이 아닌 다른 줄)을 골라야 합니다.",
  transfer_target_not_found: "상대 줄을 찾을 수 없습니다. 화면을 새로 고친 뒤 다시 하세요.",
  transfer_other_program: "같은 사업 안의 줄끼리만 옮길 수 있습니다.",
  reason_required: "변경 사유를 입력하세요.",
  negative_amount: "금액은 0원 이상이어야 합니다.",
  line_not_found: "예산 줄을 찾을 수 없습니다. 화면을 새로 고친 뒤 다시 하세요.",
  no_lines: "예산 줄이 없습니다. 줄을 먼저 입력하세요.",
  already_locked: "이미 처음 계획을 확정했습니다. 화면을 새로 고쳐 보세요.",
  not_locked: "아직 처음 계획을 확정하지 않았습니다. 화면을 새로 고쳐 보세요.",
  program_year_not_found: "연도별 사업을 찾을 수 없습니다.",
};

// 알려진 코드면 쉬운 말을 돌려주고, 모르는 오류는 그대로 던집니다(서버 액션이 { ok:false } 로 바꿈).
function rpcError(error: { message: string }): string {
  const code = Object.keys(RPC_ERRORS).find((k) => error.message.includes(k));
  if (code) return RPC_ERRORS[code];
  throw new Error(error.message);
}

async function recentChanges(lineIds: string[], limit: number): Promise<Record<string, unknown>[]> {
  const { data, error } = await supabaseAdmin
    .from("business_program_budget_changes")
    .select("*")
    .in("line_id", lineIds)
    .order("changed_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []) as Record<string, unknown>[];
}

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

export async function createBudgetLineRow(
  actor: BusinessProgramActor,
  programYearId: string,
  input: BudgetLineInput,
  meta: ChangeMeta | null,
): Promise<{ id: string } | { error: string }> {
  const py = await loadPy(programYearId);
  if (!py) return { error: "연도별 사업을 찾을 수 없습니다." };
  const locked = !!py.budget_locked_at;
  if (locked && !actor.canManage) return { error: "처음 계획을 확정한 뒤에는 관장·부장·사업 관리 담당만 줄을 추가할 수 있습니다." };
  const p = linePatch(input);
  const m = locked ? validMeta(meta) : null;
  if (m?.change_kind === "transfer") return { error: "새 줄에는 '줄 사이 이동'을 쓸 수 없습니다. 기존 줄의 '금액 변경'에서 이동하세요." };
  for (const msg of [
    await assertAccount(p.descriptive.account_id, py.fiscal_year, p.descriptive.side),
    await assertSubsidy(p.descriptive.subsidy_id, py.fiscal_year),
    m ? await assertApprovalDoc(m.approval_doc_id) : null,
  ])
    if (msg) return { error: msg };

  const { data: maxRows, error: maxErr } = await supabaseAdmin
    .from("business_program_budget_lines")
    .select("sort_order")
    .eq("program_year_id", py.id)
    .order("sort_order", { ascending: false })
    .limit(1);
  if (maxErr) throw new Error(maxErr.message);
  const sort = num((maxRows?.[0] as { sort_order?: number } | undefined)?.sort_order) + 1;
  const name = await pyName(py);
  if (m) {
    // 확정 뒤 새 줄 — 줄(처음 0원)과 변경 기록(0 → 금액)을 DB 함수 하나로 함께 저장합니다.
    const { data: newId, error: rpcErr } = await supabaseAdmin.rpc("budget_add_line_locked", {
      p_program_year_id: py.id,
      p_line: { ...p.descriptive, ...p.calc, sort_order: sort },
      p_amount: p.amount,
      p_kind: m.change_kind,
      p_reason: m.reason,
      p_approval_doc_id: m.approval_doc_id,
      p_driver_id: actor.driverId,
      p_name: actor.name,
    });
    if (rpcErr) return { error: rpcError(rpcErr) };
    const id = String(newId);
    const [row, change] = await Promise.all([loadLineRow(id), recentChanges([id], 1)]);
    await writeYearAudit({
      actor,
      action: "business_program_budget.line_create",
      table: "business_program_budget_lines",
      id,
      summary: `예산 줄 추가(${py.fiscal_year}): '${name}' — ${p.descriptive.item_name} ${won(p.amount)} (확정 뒤 추가 · ${labelOf(
        CHANGE_KINDS,
        m.change_kind,
      )} · 사유: ${m.reason})`,
      before: null,
      after: { line: row, change: change[0] ?? null },
    });
    return { id };
  }
  // 확정 전 — 처음 = 현재 금액. 한 번의 insert 입니다.
  const { data, error } = await supabaseAdmin
    .from("business_program_budget_lines")
    .insert({
      ...p.descriptive,
      ...p.calc,
      program_year_id: py.id,
      original_amount: p.amount,
      current_amount: p.amount,
      sort_order: sort,
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  const row = data as Record<string, unknown>;
  await writeYearAudit({
    actor,
    action: "business_program_budget.line_create",
    table: "business_program_budget_lines",
    id: String(row.id),
    summary: `예산 줄 추가(${py.fiscal_year}): '${name}' — ${p.descriptive.item_name} ${won(p.amount)}`,
    before: null,
    after: row,
  });
  return { id: String(row.id) };
}

export async function updateBudgetLineRow(
  actor: BusinessProgramActor,
  lineId: string,
  input: BudgetLineInput,
): Promise<string | null> {
  const before = await loadLineRow(lineId);
  if (!before) return "예산 줄을 찾을 수 없습니다.";
  const py = await loadPy(String(before.program_year_id));
  if (!py) return "연도별 사업을 찾을 수 없습니다.";
  const locked = !!py.budget_locked_at;
  if (locked && !actor.canManage) return "처음 계획을 확정한 뒤에는 관장·부장·사업 관리 담당만 고칠 수 있습니다.";
  const p = linePatch(input);
  if (locked && p.descriptive.side !== before.side) return "확정 뒤에는 지출/수입 구분을 바꿀 수 없습니다.";
  for (const msg of [
    await assertAccount(p.descriptive.account_id, py.fiscal_year, p.descriptive.side),
    await assertSubsidy(p.descriptive.subsidy_id, py.fiscal_year),
  ])
    if (msg) return msg;
  // 확정 뒤에는 금액·단가·인원·횟수를 여기서 바꾸지 않습니다('금액 변경'으로만).
  const patch = locked
    ? { ...p.descriptive, updated_at: new Date().toISOString() }
    : { ...p.descriptive, ...p.calc, original_amount: p.amount, current_amount: p.amount, updated_at: new Date().toISOString() };
  // 확정 전 수정은 '아직 잠기지 않은 줄' 일 때만 — 그 사이 확정되면 금액을 덮어쓰지 않습니다.
  let q = supabaseAdmin.from("business_program_budget_lines").update(patch).eq("id", lineId);
  if (!locked) q = q.is("locked_at", null);
  const { data, error } = await q.select("*").maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return "그 사이 처음 계획이 확정되었습니다. 화면을 새로 고친 뒤 다시 하세요.";
  const after = data as Record<string, unknown>;
  const labels: Record<string, string> = {
    side: "구분",
    account_id: "과목",
    item_name: "항목",
    funding_source: "재원",
    unit_price: "단가",
    qty: "인원",
    times: "횟수",
    current_amount: "금액",
    calc_note: "산출 근거",
    note: "메모",
  };
  const changed = Object.keys(labels)
    .filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null))
    .map((k) => labels[k]);
  if (changed.length === 0) return null;
  await writeYearAudit({
    actor,
    action: "business_program_budget.line_update",
    table: "business_program_budget_lines",
    id: lineId,
    summary: `예산 줄 수정(${py.fiscal_year}): '${await pyName(py)}' — ${String(after.item_name)}: ${changed.join("·")}${
      changed.includes("금액") ? ` (${won(num(before.current_amount))} → ${won(num(after.current_amount))})` : ""
    }`,
    before,
    after,
  });
  return null;
}

export async function deleteBudgetLineRow(actor: BusinessProgramActor, lineId: string): Promise<string | null> {
  const before = await loadLineRow(lineId);
  if (!before) return "예산 줄을 찾을 수 없습니다.";
  const py = await loadPy(String(before.program_year_id));
  if (!py) return "연도별 사업을 찾을 수 없습니다.";
  if (py.budget_locked_at || before.locked_at)
    return "처음 계획을 확정한 뒤에는 줄을 지울 수 없습니다. '금액 변경'으로 0원으로 바꾸세요.";
  const { error } = await supabaseAdmin.from("business_program_budget_lines").delete().eq("id", lineId);
  if (error) throw new Error(error.message);
  await writeYearAudit({
    actor,
    action: "business_program_budget.line_delete",
    table: "business_program_budget_lines",
    id: lineId,
    summary: `예산 줄 삭제(${py.fiscal_year}): '${await pyName(py)}' — ${String(before.item_name)} ${won(num(before.current_amount))}`,
    before,
    after: null,
  });
  return null;
}

// ---------------------------------------------------------------------
// 처음 계획 확정(관리자만 — 서버 액션이 검사)
// ---------------------------------------------------------------------
export async function lockBudgetRow(actor: BusinessProgramActor, programYearId: string): Promise<string | null> {
  const py = await loadPy(programYearId);
  if (!py) return "연도별 사업을 찾을 수 없습니다.";
  if (py.budget_locked_at) return RPC_ERRORS.already_locked;
  // 확정은 DB 함수 하나(budget_lock)가 처리합니다 — 사업 행 잠금 · 줄 없음/이미 확정 검사 ·
  //   각 줄 original_amount = current_amount, locked_at · budget_locked_at·by 기록.
  const { error } = await supabaseAdmin.rpc("budget_lock", { p_program_year_id: py.id, p_by: actor.name });
  if (error) return rpcError(error);
  // 기록용 — 확정된 줄 합계(읽기만).
  const { data: lines, error: lErr } = await supabaseAdmin
    .from("business_program_budget_lines")
    .select("id,side,item_name,original_amount,current_amount")
    .eq("program_year_id", py.id);
  if (lErr) throw new Error(lErr.message);
  const list = (lines ?? []) as { id: string; side: string; current_amount: number }[];
  const exp = list.filter((l) => l.side === "expenditure").reduce((s, l) => s + num(l.current_amount), 0);
  const rev = list.filter((l) => l.side === "revenue").reduce((s, l) => s + num(l.current_amount), 0);
  const after = await loadPy(py.id);
  await writeYearAudit({
    actor,
    action: "business_program_budget.lock",
    table: "business_program_years",
    id: py.id,
    summary: `예산 처음 계획 확정(${py.fiscal_year}): '${await pyName(py)}' — 줄 ${list.length}개 · 지출 ${won(exp)} · 수입 ${won(rev)}`,
    before: { budget_locked_at: null, budget_locked_by: null },
    after: { budget_locked_at: after?.budget_locked_at ?? null, budget_locked_by: after?.budget_locked_by ?? actor.name, lines: list },
  });
  return null;
}

// ---------------------------------------------------------------------
// 확정 뒤 금액 변경(관리자만 — 서버 액션이 검사)
//   DB 함수 budget_change_line 하나로 처리합니다 — 줄 잠금 · expected_before 와 지금 금액 비교(stale_amount) ·
//   current_amount 갱신 · 변경 기록. transfer(줄 사이 이동)면 상대 줄을 반대로 옮기고 기록을 두 줄 남깁니다.
//   함수가 안 보는 것(확정 여부 · 같은 구분끼리 이동 · 결재 문서 존재)은 여기서 먼저 읽어서 막습니다.
//   단가·인원·횟수는 바꾸지 않습니다(처음 계획의 산출 그대로 — 화면 계산기는 바뀔 금액만 구함).
// ---------------------------------------------------------------------
export type AmountChangeInput = ChangeMeta & {
  after_amount: number | string;
  expected_before: number;
  counterpart_line_id?: string | null;
};

export async function changeBudgetAmountRow(
  actor: BusinessProgramActor,
  lineId: string,
  input: AmountChangeInput,
): Promise<string | null> {
  const line = await loadLineRow(lineId);
  if (!line) return RPC_ERRORS.line_not_found;
  const py = await loadPy(String(line.program_year_id));
  if (!py) return "연도별 사업을 찾을 수 없습니다.";
  if (!py.budget_locked_at) return "처음 계획을 확정하기 전에는 줄에서 금액을 바로 고치세요.";
  const m = validMeta(input);
  const docMsg = await assertApprovalDoc(m.approval_doc_id);
  if (docMsg) return docMsg;
  const before = Number(input.expected_before);
  if (!Number.isInteger(before)) return RPC_ERRORS.stale_amount;
  const after = amountOf(input.after_amount, "바뀔 금액");
  if (after === num(line.current_amount)) return "바뀔 금액이 지금 금액과 같습니다.";

  let other: Record<string, unknown> | null = null;
  if (m.change_kind === "transfer") {
    const cid = textOrNull(input.counterpart_line_id);
    if (!cid || cid === lineId) return RPC_ERRORS.transfer_target_required;
    other = await loadLineRow(cid);
    if (!other) return RPC_ERRORS.transfer_target_not_found;
    if (String(other.program_year_id) !== py.id) return RPC_ERRORS.transfer_other_program;
    if (other.side !== line.side) return "같은 구분(지출끼리·수입끼리)의 줄 사이에서만 옮길 수 있습니다.";
  }

  const { error } = await supabaseAdmin.rpc("budget_change_line", {
    p_line_id: lineId,
    p_new_amount: after,
    p_kind: m.change_kind,
    p_reason: m.reason,
    p_expected_current: before,
    p_approval_doc_id: m.approval_doc_id,
    p_driver_id: actor.driverId,
    p_name: actor.name,
    p_transfer_line_id: other ? String(other.id) : null,
  });
  if (error) return rpcError(error);

  // 기록용 — 바뀐 뒤 줄과 방금 남긴 변경 기록(읽기만).
  const ids = other ? [lineId, String(other.id)] : [lineId];
  const [lineAfter, otherAfter, changes] = await Promise.all([
    loadLineRow(lineId),
    other ? loadLineRow(String(other.id)) : Promise.resolve(null),
    recentChanges(ids, ids.length),
  ]);
  const otherNote = other
    ? ` · 상대 줄 '${String(other.item_name)}' ${won(num(other.current_amount))} → ${won(num(otherAfter?.current_amount))}`
    : "";
  await writeYearAudit({
    actor,
    action: "business_program_budget.change",
    table: "business_program_budget_lines",
    id: lineId,
    summary: `예산 금액 변경(${py.fiscal_year}): '${await pyName(py)}' — ${String(line.item_name)} ${won(before)} → ${won(after)} (${labelOf(
      CHANGE_KINDS,
      m.change_kind,
    )} · 사유: ${m.reason})${otherNote}`,
    before: other ? { line, other } : line,
    after: { line: lineAfter, other: otherAfter, changes },
  });
  return null;
}

// ---------------------------------------------------------------------
// 과목 맞춤 검사 — 과목별 사업 합계 / 연간 예산 / 차이 + 그 과목을 쓰는 사업
// ---------------------------------------------------------------------
export type MatchProgram = { programYearId: string; name: string; lineCount: number; amount: number };
export type MatchRow = {
  account_id: string;
  org_unit: string;
  label: string;
  hang_name: string;
  mok_name: string;
  semok_name: string | null;
  is_provisional: boolean;
  program_total: number;
  account_budget: number;
  diff: number;
  programs: MatchProgram[];
};
export type BudgetMatchData = {
  year: number;
  side: BudgetSide;
  years: number[];
  rows: MatchRow[];
  // 과목을 아직 고르지 않은 줄(이 연도·이 구분) — 맞춤 검사에서 빠지므로 따로 알립니다.
  unassigned: MatchProgram[];
};

export async function loadBudgetMatch(year: number, side: BudgetSide): Promise<BudgetMatchData> {
  const [yearRes, viewRes, accRes, pyRes] = await Promise.all([
    supabaseAdmin.from("finance_accounts").select("fiscal_year"),
    supabaseAdmin.from("v_account_budget_match").select("*").eq("fiscal_year", year).eq("side", side),
    supabaseAdmin
      .from("finance_accounts")
      .select("id,org_unit,hang_name,mok_name,semok_name,sort_order,code_path")
      .eq("fiscal_year", year)
      .eq("side", side),
    supabaseAdmin.from("business_program_years").select("id,program_id,display_name").eq("fiscal_year", year),
  ]);
  for (const r of [yearRes, viewRes, accRes, pyRes]) if (r.error) throw new Error(r.error.message);
  const years = [...new Set(((yearRes.data ?? []) as { fiscal_year: number }[]).map((r) => Number(r.fiscal_year)))].sort((a, b) => a - b);

  const pys = (pyRes.data ?? []) as { id: string; program_id: string; display_name: string | null }[];
  const pyIds = pys.map((p) => p.id);
  const progIds = [...new Set(pys.map((p) => p.program_id))];
  const progName = new Map<string, string>();
  for (let i = 0; i < progIds.length; i += 200) {
    const { data, error } = await supabaseAdmin.from("business_programs").select("id,name").in("id", progIds.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const p of (data ?? []) as { id: string; name: string }[]) progName.set(p.id, p.name);
  }
  const pyName = new Map(pys.map((p) => [p.id, p.display_name?.trim() || progName.get(p.program_id) || "(이름 없음)"]));

  // 이 연도 사업들의 이 구분 줄.
  const lines: { program_year_id: string; account_id: string | null; current_amount: number }[] = [];
  for (let i = 0; i < pyIds.length; i += 200) {
    const { data, error } = await supabaseAdmin
      .from("business_program_budget_lines")
      .select("program_year_id,account_id,current_amount")
      .eq("side", side)
      .in("program_year_id", pyIds.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const l of (data ?? []) as Record<string, unknown>[])
      lines.push({
        program_year_id: String(l.program_year_id),
        account_id: (l.account_id as string | null) ?? null,
        current_amount: num(l.current_amount),
      });
  }
  const group = (list: typeof lines): MatchProgram[] => {
    const m = new Map<string, MatchProgram>();
    for (const l of list) {
      const g = m.get(l.program_year_id) ?? { programYearId: l.program_year_id, name: pyName.get(l.program_year_id) ?? "", lineCount: 0, amount: 0 };
      g.lineCount += 1;
      g.amount += l.current_amount;
      m.set(l.program_year_id, g);
    }
    return [...m.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, "ko"));
  };
  const byAccount = new Map<string, typeof lines>();
  for (const l of lines) if (l.account_id) byAccount.set(l.account_id, [...(byAccount.get(l.account_id) ?? []), l]);

  const accInfo = new Map(((accRes.data ?? []) as Record<string, unknown>[]).map((a) => [String(a.id), a]));
  const rows: MatchRow[] = ((viewRes.data ?? []) as Record<string, unknown>[]).map((v) => {
    const a = accInfo.get(String(v.account_id)) ?? {};
    const hang = String(a.hang_name ?? "");
    const mok = String(v.mok_name ?? a.mok_name ?? "");
    const semok = ((v.semok_name ?? a.semok_name) as string | null) ?? null;
    const semokShown = semok && !semok.includes("미지정") ? semok : "";
    return {
      account_id: String(v.account_id),
      org_unit: String(v.org_unit ?? ""),
      label: [hang, mok, semokShown].filter(Boolean).join(" › "),
      hang_name: hang,
      mok_name: mok,
      semok_name: semok,
      is_provisional: v.is_provisional === true,
      program_total: num(v.program_total),
      account_budget: num(v.account_budget),
      diff: num(v.diff),
      programs: group(byAccount.get(String(v.account_id)) ?? []),
    };
  });
  const sortOf = (id: string) => num((accInfo.get(id) as Record<string, unknown> | undefined)?.sort_order);
  const pathOf = (id: string) => String((accInfo.get(id) as Record<string, unknown> | undefined)?.code_path ?? "");
  rows.sort(
    (x, y) =>
      x.org_unit.localeCompare(y.org_unit) ||
      sortOf(x.account_id) - sortOf(y.account_id) ||
      pathOf(x.account_id).localeCompare(pathOf(y.account_id)),
  );
  return { year, side, years, rows, unassigned: group(lines.filter((l) => !l.account_id)) };
}
