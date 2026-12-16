// =====================================================================
// 지출결의서(2027 회계부터 동업자씨) — 서버 전용.
//   ERP와 같은 두 번 결재:
//     ① 원인행위 — 기안자 → (팀장) → 부장 → 관장. 결재판 문서 doc_subtype 'expense_cause'. 승인 → 결의 번호(증YYYY-결N)
//     ② 지출     — 회계 담당 → 지출원(부장) → 관장. 'expense_pay'. 승인 → 지급명령 번호(제YYYY-N호)
//   상태: draft → cause_pending → cause_approved → payment_pending → approved → (통장 대조 뒤) paid
//   결재 결과는 결재 엔진이 finance_expense_sync 로 반영(여러 번 불러도 같음).
//   예산: 세목 × 예산출처 예산 칸(finance_budgets)의 현액 − 계약 − 결재 중 = 잔액. 원인행위 결재에 올릴 때 넘으면 막음(운영규정 제16조).
//   사업 예산 줄은 어느 사업 돈인지 표시용(선택).
//   계좌번호는 암호화(credentialCrypto)해 두고 화면에는 끝 4자리만.
// =====================================================================
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { encryptSecret, isCredentialKeyConfigured } from "@/lib/credentialCrypto";
import { hasRole } from "@/lib/employeeRolesServer";
import { availableFor, listBankAccounts, listFundingSources, loadExecution, type BankAccount, type FundingSource } from "@/lib/financeBudget";
import { activeOrgUnits, assertActiveOrg, headId, loadFinanceSettings, roleHolders, type OrgCode } from "@/lib/financeSettings";
import { createAndSubmitLinkedDoc, isUuid, runApprovalAction, type ApprovalMe } from "@/lib/approvalServer";
import { kstTodayYmd } from "@/lib/trainings";

export * from "@/lib/financeExpense.shared";
import type { ExpenseStatus, ExpenseItem, ExpenseAttachment, Expense } from "@/lib/financeExpense.shared";
import { resolutionLabel } from "@/lib/financeExpense.shared";
import { amountKorean } from "@/lib/financeExpense.shared";

const COLS =
  "id, org_unit, fiscal_year, kind, status, business_program_id, budget_line_id, account_id, funding_source_id, bank_account_id, amount, summary, content, details, payee_name, payee_bank, payee_account_last4, payment_method, needs_contract, needs_inspection, draft_document_id, round_id, attachments, resolution_no, payment_order_no, cause_document_id, payment_document_id, initiated_on, cause_recorded_on, payment_initiated_on, ledger_recorded_on, payment_ordered_on, drafter_driver_id, drafter_name, created_at, updated_at";

type Raw = Record<string, unknown>;
const num = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0) || 0);
const str = (v: unknown) => (v == null ? null : String(v));

export function accountLabelOf(a: Raw | null | undefined): string | null {
  if (!a) return null;
  return [a.hang_name, a.mok_name, a.semok_name].filter(Boolean).join(" > ") || null;
}

async function hydrate(rows: Raw[]): Promise<Expense[]> {
  const accIds = [...new Set(rows.map((r) => str(r.account_id)).filter((x): x is string => !!x))];
  const docIds = [...new Set(rows.map((r) => str(r.draft_document_id)).filter((x): x is string => !!x))];
  const lineIds = [...new Set(rows.map((r) => str(r.budget_line_id)).filter((x): x is string => !!x))];
  const fsIds = [...new Set(rows.map((r) => str(r.funding_source_id)).filter((x): x is string => !!x))];
  const fsRes = fsIds.length ? await supabaseAdmin.from("finance_funding_sources").select("id, name").in("id", fsIds) : { data: [] };
  const fsMap = new Map(((fsRes.data ?? []) as Raw[]).map((f) => [String(f.id), String(f.name)]));
  const [acc, docs, lines] = await Promise.all([
    accIds.length ? supabaseAdmin.from("finance_accounts").select("id, hang_name, mok_name, semok_name").in("id", accIds) : Promise.resolve({ data: [] }),
    docIds.length ? supabaseAdmin.from("approval_documents").select("id, doc_no_label, title").in("id", docIds) : Promise.resolve({ data: [] }),
    lineIds.length ? supabaseAdmin.from("business_program_budget_lines").select("id, program_year_id").in("id", lineIds) : Promise.resolve({ data: [] }),
  ]);
  const accMap = new Map(((acc.data ?? []) as Raw[]).map((a) => [String(a.id), a]));
  const docMap = new Map(((docs.data ?? []) as Raw[]).map((d) => [String(d.id), d]));
  const lineMap = new Map(((lines.data ?? []) as Raw[]).map((l) => [String(l.id), String(l.program_year_id)]));
  return rows.map((r) => {
    const d = docMap.get(String(r.draft_document_id));
    return {
      id: String(r.id),
      org_unit: String(r.org_unit) as OrgCode,
      fiscal_year: num(r.fiscal_year),
      kind: (r.kind === "refund" ? "refund" : "expenditure") as Expense["kind"],
      status: String(r.status) as ExpenseStatus,
      business_program_id: str(r.business_program_id),
      program_year_id: lineMap.get(String(r.budget_line_id)) ?? null,
      budget_line_id: str(r.budget_line_id),
      account_id: str(r.account_id),
      account_label: accountLabelOf(accMap.get(String(r.account_id))),
      funding_source_id: str(r.funding_source_id),
      funding_name: fsMap.get(String(r.funding_source_id)) ?? null,
      bank_account_id: str(r.bank_account_id),
      amount: num(r.amount),
      summary: String(r.summary ?? ""),
      content: str(r.content),
      details: Array.isArray(r.details) ? (r.details as ExpenseItem[]) : [],
      payee_name: str(r.payee_name),
      payee_bank: str(r.payee_bank),
      payee_account_last4: str(r.payee_account_last4),
      payment_method: str(r.payment_method),
      needs_contract: !!r.needs_contract,
      needs_inspection: !!r.needs_inspection,
      draft_document_id: str(r.draft_document_id),
      draft_doc_label: d ? `${d.doc_no_label ?? "번호 없음"} ${d.title ?? ""}`.trim() : null,
      round_id: str(r.round_id),
      attachments: Array.isArray(r.attachments) ? (r.attachments as ExpenseAttachment[]) : [],
      resolution_no: r.resolution_no == null ? null : num(r.resolution_no),
      payment_order_no: r.payment_order_no == null ? null : num(r.payment_order_no),
      cause_document_id: str(r.cause_document_id),
      payment_document_id: str(r.payment_document_id),
      initiated_on: str(r.initiated_on),
      cause_recorded_on: str(r.cause_recorded_on),
      payment_initiated_on: str(r.payment_initiated_on),
      ledger_recorded_on: str(r.ledger_recorded_on),
      payment_ordered_on: str(r.payment_ordered_on),
      drafter_driver_id: str(r.drafter_driver_id),
      drafter_name: str(r.drafter_name),
      created_at: String(r.created_at ?? ""),
      updated_at: String(r.updated_at ?? ""),
    };
  });
}

export async function isAccountingUser(me: ApprovalMe): Promise<boolean> {
  const s = await loadFinanceSettings();
  return me.isDirector || (!!me.rank && s.budget_viewer_ranks.includes(me.rank)) || (await hasRole(me.driverId, "accounting"));
}

export async function loadExpense(id: string): Promise<Expense | null> {
  if (!isUuid(id)) return null;
  const { data, error } = await supabaseAdmin.from("finance_expenditures").select(COLS).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? (await hydrate([data as Raw]))[0] : null;
}

export function canViewExpense(me: ApprovalMe, e: Expense, accounting: boolean): boolean {
  return accounting || e.drafter_driver_id === me.driverId;
}

export async function listExpenses(me: ApprovalMe, opts: { year: number; scope: "mine" | "all"; status?: string }): Promise<Expense[]> {
  const accounting = await isAccountingUser(me);
  let q = supabaseAdmin.from("finance_expenditures").select(COLS).eq("fiscal_year", opts.year).order("created_at", { ascending: false }).limit(500);
  if (opts.scope === "mine" || !accounting) q = q.eq("drafter_driver_id", me.driverId);
  if (opts.status) q = q.eq("status", opts.status);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return hydrate((data ?? []) as Raw[]);
}

// --- 작성 화면 재료 ------------------------------------------------------
export type BudgetLineOption = {
  id: string;
  program_year_id: string;
  program_name: string;
  account_id: string | null;
  account_label: string | null;
  item_name: string;
  current_amount: number;
  available: number;
};
export type AccountOption = { id: string; org_unit: string; label: string };
export type BudgetCellOption = { account_id: string; funding_source_id: string | null; budget: number; available: number };
export type { FundingSource, BankAccount };
export type DraftDocOption = { id: string; label: string; program_id: string | null };

export async function loadExpenseFormData(me: ApprovalMe, year: number) {
  const [py, lines, avail, accs, docs] = await Promise.all([
    supabaseAdmin.from("business_program_years").select("id, program_id, display_name, business_programs(name)").eq("fiscal_year", year),
    supabaseAdmin.from("business_program_budget_lines").select("id, program_year_id, account_id, item_name, current_amount").eq("side", "expenditure"),
    supabaseAdmin.from("v_budget_line_available").select("budget_line_id, available"),
    supabaseAdmin
      .from("finance_accounts")
      .select("id, org_unit, hang_name, mok_name, semok_name, sort_order")
      .eq("fiscal_year", year)
      .eq("side", "expenditure")
      .eq("is_active", true)
      .order("sort_order"),
    supabaseAdmin
      .from("approval_documents")
      .select("id, doc_no_label, title, business_program_id, drafter_driver_id, completed_at")
      .eq("status", "approved")
      .eq("doc_type", "draft")
      .eq("doc_subtype", "general")
      .order("completed_at", { ascending: false })
      .limit(300),
  ]);
  const pyMap = new Map(
    ((py.data ?? []) as Raw[]).map((p) => {
      const bp = (Array.isArray(p.business_programs) ? p.business_programs[0] : p.business_programs) as Raw | null;
      return [String(p.id), { program_id: String(p.program_id), name: String(p.display_name ?? bp?.name ?? "사업") }];
    }),
  );
  const accMap = new Map(((accs.data ?? []) as Raw[]).map((a) => [String(a.id), a]));
  const availMap = new Map(((avail.data ?? []) as Raw[]).map((a) => [String(a.budget_line_id), num(a.available)]));
  const budgetLines: BudgetLineOption[] = ((lines.data ?? []) as Raw[])
    .filter((l) => pyMap.has(String(l.program_year_id)))
    .map((l) => ({
      id: String(l.id),
      program_year_id: String(l.program_year_id),
      program_name: pyMap.get(String(l.program_year_id))!.name,
      account_id: str(l.account_id),
      account_label: accountLabelOf(accMap.get(String(l.account_id))),
      item_name: String(l.item_name),
      current_amount: num(l.current_amount),
      available: availMap.get(String(l.id)) ?? num(l.current_amount),
    }));
  // 과목 목록 + 예산 칸(세목 × 예산출처)별 잔액
  const units = await activeOrgUnits();
  const [execs, fundingSources, bankAccounts] = await Promise.all([
    Promise.all(units.map((u) => loadExecution(year, u.code, "expenditure"))),
    listFundingSources(year),
    listBankAccounts(),
  ]);
  const cells: BudgetCellOption[] = execs
    .flatMap((x) => x.rows)
    .filter((r) => r.budget !== 0 || r.committed !== 0)
    .map((r) => ({ account_id: r.account.id, funding_source_id: r.funding_source_id, budget: r.budget, available: r.budget - r.committed - r.pending }));
  const accounts: AccountOption[] = ((accs.data ?? []) as Raw[]).map((a) => ({
    id: String(a.id),
    org_unit: String(a.org_unit),
    label: accountLabelOf(a) ?? "",
  }));
  const programs = [...pyMap.entries()].map(([id, v]) => ({ id, program_id: v.program_id, name: v.name })).sort((a, b) => a.name.localeCompare(b.name, "ko"));
  const draftDocs: DraftDocOption[] = ((docs.data ?? []) as Raw[]).map((d) => ({
    id: String(d.id),
    label: `${d.doc_no_label ?? "번호 없음"} ${d.title ?? ""}`.trim(),
    program_id: str(d.business_program_id),
  }));
  return { programs, budgetLines, accounts, draftDocs, cells, fundingSources: fundingSources.filter((f) => f.is_active), bankAccounts: bankAccounts.filter((b) => b.is_active) };
}

// --- 저장 ----------------------------------------------------------------
export type ExpenseInput = {
  id: string | null;
  org_unit: OrgCode;
  fiscal_year: number;
  kind: "expenditure" | "refund";
  program_year_id: string | null;
  budget_line_id: string | null;
  account_id: string | null;
  funding_source_id: string | null;
  bank_account_id: string | null;
  summary: string;
  content: string;
  details: ExpenseItem[];
  payee_name: string;
  payee_bank: string;
  payee_account: string; // 새로 입력할 때만(비우면 기존 그대로)
  payment_method: string;
  needs_contract: boolean;
  needs_inspection: boolean;
  draft_document_id: string | null;
  round_id: string | null;
};

function cleanItems(items: ExpenseItem[]): ExpenseItem[] {
  return (items ?? [])
    .map((i) => {
      const qty = Number(i.qty) || 0;
      const unit = Math.trunc(Number(i.unit_price) || 0);
      const amount = Math.trunc(Number(i.amount) || qty * unit);
      return { item: String(i.item ?? "").trim().slice(0, 100), qty, unit_price: unit, amount, note: String(i.note ?? "").trim().slice(0, 100) };
    })
    .filter((i) => i.item && i.amount)
    .slice(0, 50);
}

export async function saveExpense(me: ApprovalMe, input: ExpenseInput): Promise<{ id: string; warn: string | null }> {
  const items = cleanItems(input.details);
  const total = items.reduce((s, i) => s + i.amount, 0);
  const amount = input.kind === "refund" ? -Math.abs(total) : total;
  if (!input.summary.trim()) throw new Error("적요를 적어 주세요.");
  if (!items.length || !amount) throw new Error("지출명세를 한 줄 이상, 금액과 함께 적어 주세요.");
  let accountId = input.account_id;
  let programId: string | null = null;
  let warn: string | null = null;

  if (input.budget_line_id) {
    const { data: line } = await supabaseAdmin
      .from("business_program_budget_lines")
      .select("id, account_id, program_year_id, current_amount")
      .eq("id", input.budget_line_id)
      .maybeSingle();
    if (!line) throw new Error("예산 줄을 찾을 수 없습니다.");
    accountId = str((line as Raw).account_id) ?? accountId;
    const { data: py } = await supabaseAdmin.from("business_program_years").select("program_id").eq("id", String((line as Raw).program_year_id)).maybeSingle();
    programId = str((py as Raw | null)?.program_id);
  } else if (input.program_year_id) {
    const { data: py } = await supabaseAdmin.from("business_program_years").select("program_id").eq("id", input.program_year_id).maybeSingle();
    programId = str((py as Raw | null)?.program_id);
  }
  if (!accountId) throw new Error("세출과목(또는 사업 예산 줄)을 골라 주세요.");
  // 예산출처: 이 회계·연도에 예산출처가 등록돼 있으면 꼭 고름. 통장은 고르지 않으면 예산출처의 통장.
  const sources = (await listFundingSources(input.fiscal_year, input.org_unit)).filter((f) => f.is_active);
  let fundingSourceId: string | null = input.funding_source_id && sources.some((f) => f.id === input.funding_source_id) ? input.funding_source_id : null;
  if (!fundingSourceId && sources.length === 1) fundingSourceId = sources[0].id;
  if (!fundingSourceId && sources.length > 1) throw new Error("예산출처(재원)를 골라 주세요.");
  const bankAccountId = isUuid(input.bank_account_id) ? input.bank_account_id : (sources.find((f) => f.id === fundingSourceId)?.bank_account_id ?? null);

  let enc: Record<string, unknown> = {};
  const acct = input.payee_account.replace(/[^0-9-]/g, "");
  if (acct) {
    if (!isCredentialKeyConfigured()) throw new Error("계좌 암호화 키가 없어 계좌번호를 저장할 수 없습니다.");
    enc = { payee_account_enc: encryptSecret(acct), payee_account_last4: acct.replace(/-/g, "").slice(-4) };
  }

  const row = {
    org_unit: await assertActiveOrg(input.org_unit),
    fiscal_year: input.fiscal_year,
    kind: input.kind,
    business_program_id: programId,
    budget_line_id: input.budget_line_id || null,
    account_id: accountId,
    funding_source_id: fundingSourceId,
    bank_account_id: bankAccountId,
    amount,
    summary: input.summary.trim().slice(0, 200),
    content: input.content.trim().slice(0, 4000) || null,
    details: items,
    payee_name: input.payee_name.trim().slice(0, 100) || null,
    payee_bank: input.payee_bank.trim().slice(0, 50) || null,
    payment_method: input.payment_method ? ((await loadFinanceSettings()).payment_methods.includes(input.payment_method) ? input.payment_method : null) : null,
    needs_contract: input.needs_contract,
    needs_inspection: input.needs_inspection,
    draft_document_id: isUuid(input.draft_document_id) ? input.draft_document_id : null,
    round_id: isUuid(input.round_id) ? input.round_id : null,
    updated_at: new Date().toISOString(),
    ...enc,
  };

  if (input.id) {
    const cur = await loadExpense(input.id);
    if (!cur) throw new Error("지출결의를 찾을 수 없습니다.");
    if (cur.drafter_driver_id !== me.driverId) throw new Error("작성자만 고칠 수 있습니다.");
    if (cur.status !== "draft" && cur.status !== "rejected") throw new Error("결재 중이거나 끝난 지출결의는 고칠 수 없습니다.");
    const { error } = await supabaseAdmin.from("finance_expenditures").update({ ...row, status: "draft", cause_document_id: null }).eq("id", input.id);
    if (error) throw new Error(error.message);
    warn = await budgetWarning(input.id);
    return { id: input.id, warn };
  }
  const { data, error } = await supabaseAdmin
    .from("finance_expenditures")
    .insert({ ...row, status: "draft", visibility: "public", drafter_driver_id: me.driverId, drafter_name: me.name, source_kind: "app" })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  const id = String((data as Raw).id);
  warn = await budgetWarning(id);
  return { id, warn };
}

// 예산 확인 — 세목 × 예산출처 예산 칸의 현액 − (계약 + 결재 중). 반납(−)은 확인하지 않음.
//   예산 칸이 없을 때: 이 회계·연도 본예산이 확정됐으면 막고, 아직이면(2027 편성 전) 경고만.
export async function budgetCheck(e: Expense): Promise<{ block: string | null; warn: string | null }> {
  if (e.kind === "refund" || e.amount <= 0) return { block: null, warn: null };
  if (!e.account_id) return { block: "세출과목이 없습니다.", warn: null };
  const a = await availableFor(e.account_id, e.funding_source_id, e.id);
  if (!a.hasBudget) {
    const { count } = await supabaseAdmin
      .from("finance_budget_versions")
      .select("id", { count: "exact", head: true })
      .eq("source", "app")
      .eq("year", e.fiscal_year)
      .eq("org_unit", e.org_unit)
      .eq("kind", "original")
      .eq("status", "confirmed");
    if (count) return { block: `이 과목·예산출처(${e.funding_name ?? "미지정"})에는 편성된 예산이 없습니다. 예산 변경(전용·교부액 변경)을 먼저 하세요.`, warn: null };
    return { block: null, warn: "아직 본예산이 확정되지 않아 잔액을 확인하지 않았습니다. 본예산이 확정되면 잔액을 넘으면 올릴 수 없습니다." };
  }
  if (e.amount > a.available)
    return { block: `잔액 ${a.available.toLocaleString()}원을 넘습니다(${e.amount.toLocaleString()}원). 현액 ${a.budget.toLocaleString()}원 · 계약·결재 중 ${a.used.toLocaleString()}원.`, warn: null };
  return { block: null, warn: null };
}

async function budgetWarning(id: string): Promise<string | null> {
  const e = await loadExpense(id);
  if (!e) return null;
  const c = await budgetCheck(e);
  return c.block ?? c.warn;
}

export async function deleteExpenseDraft(me: ApprovalMe, id: string): Promise<void> {
  const e = await loadExpense(id);
  if (!e) return;
  if (e.drafter_driver_id !== me.driverId) throw new Error("작성자만 지울 수 있습니다.");
  if (e.status !== "draft") throw new Error("작성 중인 지출결의만 지울 수 있습니다.");
  if (e.attachments.length) await supabaseAdmin.storage.from("approval-files").remove(e.attachments.map((a) => a.path));
  const { error } = await supabaseAdmin.from("finance_expenditures").delete().eq("id", id).eq("status", "draft");
  if (error) throw new Error(error.message);
}

// --- 첨부(증빙) — approval-files 버킷 expense/<id>/… ------------------------
export async function prepareExpenseAttachment(me: ApprovalMe, id: string, filename: string) {
  const e = await loadExpense(id);
  if (!e || e.drafter_driver_id !== me.driverId) throw new Error("먼저 임시저장해 주세요.");
  if (e.status !== "draft" && e.status !== "rejected") throw new Error("결재에 올린 뒤에는 첨부를 더할 수 없습니다.");
  const safe = filename.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(-120) || "file";
  const path = `expense/${id}/${crypto.randomUUID()}-${safe}`;
  const { data, error } = await supabaseAdmin.storage.from("approval-files").createSignedUploadUrl(path);
  if (error || !data) throw new Error(error?.message ?? "올릴 주소를 만들지 못했습니다.");
  return { path, token: data.token };
}
export async function confirmExpenseAttachment(me: ApprovalMe, id: string, meta: ExpenseAttachment) {
  const e = await loadExpense(id);
  if (!e || e.drafter_driver_id !== me.driverId) throw new Error("지출결의를 찾을 수 없습니다.");
  if (!meta.path.startsWith(`expense/${id}/`)) throw new Error("첨부 경로가 올바르지 않습니다.");
  const attachments = [...e.attachments, { path: meta.path, name: meta.name.slice(0, 200), size: meta.size, mime: meta.mime }].slice(0, 20);
  const { error } = await supabaseAdmin.from("finance_expenditures").update({ attachments }).eq("id", id);
  if (error) throw new Error(error.message);
}
export async function dropExpenseAttachment(me: ApprovalMe, id: string, path: string) {
  const e = await loadExpense(id);
  if (!e || e.drafter_driver_id !== me.driverId) throw new Error("지출결의를 찾을 수 없습니다.");
  if (e.status !== "draft" && e.status !== "rejected") throw new Error("결재에 올린 뒤에는 첨부를 뺄 수 없습니다.");
  await supabaseAdmin.storage.from("approval-files").remove([path]);
  const { error } = await supabaseAdmin.from("finance_expenditures").update({ attachments: e.attachments.filter((a) => a.path !== path) }).eq("id", id);
  if (error) throw new Error(error.message);
}

// --- 결재 문서 본문(ERP 지출결의서 모양) ------------------------------------
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export function expenseHtml(e: Expense, stage: "cause" | "pay", resFmt?: string): string {
  const row = (k: string, v: string) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`;
  const items = e.details
    .map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.item)}</td><td>${i.qty}</td><td>${i.unit_price.toLocaleString()}</td><td>${i.amount.toLocaleString()}</td><td>${esc(i.note)}</td></tr>`)
    .join("");
  return [
    `<p>${stage === "cause" ? "1. 아래와 같이 지출(원인행위)하고자 합니다." : `1. 아래 지출결의(${resolutionLabel(e.fiscal_year, e.resolution_no, resFmt) ?? ""})에 대하여 지출하고자 합니다.`}</p>`,
    "<table><tbody>",
    row("세출과목", esc(e.account_label ?? "")),
    e.funding_name ? row("예산출처", esc(e.funding_name)) : "",
    row("금액", `<strong>${esc(amountKorean(e.amount))}</strong> (${e.amount.toLocaleString()}원)`),
    row("적요", esc(e.summary)),
    e.content ? row("내용", esc(e.content).replace(/\n/g, "<br>")) : "",
    row("결제방법", esc(e.payment_method ?? "")),
    e.payee_name ? row("받는 분", `${esc(e.payee_name)}${e.payee_bank ? ` · ${esc(e.payee_bank)}` : ""}${e.payee_account_last4 ? ` · 계좌 끝자리 ${esc(e.payee_account_last4)}` : ""}`) : "",
    e.draft_doc_label ? row("관련 기안", esc(e.draft_doc_label)) : "",
    e.needs_contract || e.needs_inspection ? row("확인", [e.needs_contract ? "계약 필요" : "", e.needs_inspection ? "검수 필요" : ""].filter(Boolean).join(" · ")) : "",
    "</tbody></table>",
    "<p>2. 지출명세</p>",
    `<table><tbody><tr><th>연번</th><th>품목</th><th>수량</th><th>단가</th><th>금액</th><th>비고</th></tr>${items}<tr><th></th><th>합계</th><th></th><th></th><th>${e.amount.toLocaleString()}</th><th></th></tr></tbody></table>`,
    e.attachments.length ? `<p>붙임　${e.attachments.map((a) => esc(a.name)).join(", ")}.　끝.</p>` : "<p>끝.</p>",
  ].join("");
}

// --- 결재 올리기 ①원인행위 ------------------------------------------------
export async function submitExpense(me: ApprovalMe, id: string, approvers: string[]): Promise<{ docId: string }> {
  const e = await loadExpense(id);
  if (!e) throw new Error("지출결의를 찾을 수 없습니다.");
  if (e.drafter_driver_id !== me.driverId) throw new Error("작성자만 올릴 수 있습니다.");
  if (e.status !== "draft" && e.status !== "rejected") throw new Error("이미 결재에 올린 지출결의입니다.");
  const chk = await budgetCheck(e);
  if (chk.block) throw new Error(chk.block);
  if (e.status === "rejected") await supabaseAdmin.from("finance_expenditures").update({ status: "draft", cause_document_id: null }).eq("id", id);
  const made = await createAndSubmitLinkedDoc(me, {
    title: `[지출결의] ${e.summary} — ${e.amount.toLocaleString()}원`.slice(0, 200),
    html: expenseHtml(e, "cause"),
    subtype: "expense_cause",
    org_unit: e.org_unit,
    retention: "5y",
    meta: { source: "finance_expense", expense_id: id, stage: "cause" },
    approvers,
  });
  if ("error" in made) throw new Error(made.error);
  await supabaseAdmin.from("approval_documents").update({ attachments: e.attachments, business_program_id: e.business_program_id, round_id: e.round_id }).eq("id", made.id);
  await supabaseAdmin.from("finance_expenditures").update({ cause_document_id: made.id }).eq("id", id);
  await supabaseAdmin.rpc("finance_expense_sync", { p_id: id });
  return { docId: made.id };
}

// --- 결재 올리기 ②지출(회계 담당) -----------------------------------------
export async function requestPayment(me: ApprovalMe, id: string): Promise<{ docId: string }> {
  if (!(await isAccountingUser(me))) throw new Error("지출 결재는 회계 담당만 올릴 수 있습니다.");
  const e = await loadExpense(id);
  if (!e) throw new Error("지출결의를 찾을 수 없습니다.");
  if (e.status !== "cause_approved") throw new Error("원인행위 결재가 끝난 지출결의만 지출 결재에 올릴 수 있습니다.");
  // 지출원(직무 '지출원', 회계 설정) → 기관장. 올리는 사람이 지출원이면 기관장만.
  const settings = await loadFinanceSettings();
  const officers = await roleHolders("expense_officer");
  if (!officers.length) throw new Error("지출원이 지정되지 않았습니다. 권한·직무 지정에서 '지출원' 직무를 먼저 지정해 주세요.");
  const head = await headId();
  if (!head) throw new Error(`기관장(${settings.head_rank})을 찾지 못했습니다. 회계 설정의 기관장 직급을 확인해 주세요.`);
  const approvers = [officers[0].id, head].filter((x, i, a) => x !== me.driverId && a.indexOf(x) === i);
  if (!approvers.length) throw new Error("지출 결재선을 만들지 못했습니다.");
  const made = await createAndSubmitLinkedDoc(me, {
    title: `[지출] ${resolutionLabel(e.fiscal_year, e.resolution_no, settings.exp_resolution_format) ?? ""} ${e.summary} — ${e.amount.toLocaleString()}원`.slice(0, 200),
    html: expenseHtml(e, "pay", settings.exp_resolution_format),
    subtype: "expense_pay",
    org_unit: e.org_unit,
    retention: "5y",
    meta: { source: "finance_expense", expense_id: id, stage: "pay" },
    approvers,
  });
  if ("error" in made) throw new Error(made.error);
  await supabaseAdmin.from("approval_documents").update({ attachments: e.attachments, business_program_id: e.business_program_id, round_id: e.round_id }).eq("id", made.id);
  await supabaseAdmin.from("finance_expenditures").update({ payment_document_id: made.id }).eq("id", id);
  await supabaseAdmin.rpc("finance_expense_sync", { p_id: id });
  return { docId: made.id };
}

export async function withdrawExpense(me: ApprovalMe, id: string): Promise<void> {
  const e = await loadExpense(id);
  if (!e) throw new Error("지출결의를 찾을 수 없습니다.");
  const docId = e.status === "cause_pending" ? e.cause_document_id : e.status === "payment_pending" ? e.payment_document_id : null;
  if (!docId) throw new Error("결재 중인 지출결의가 아닙니다.");
  const r = await runApprovalAction(me, docId, "withdraw");
  if (!r.ok) throw new Error(r.message);
  await supabaseAdmin.rpc("finance_expense_sync", { p_id: id });
}

export const thisFiscalYear = () => Number(kstTodayYmd().slice(0, 4));
