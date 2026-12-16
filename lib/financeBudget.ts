// =====================================================================
// 예산(2027~) — 서버 전용.
//   예산출처(재원·통장) · 예산집행내역 · 본예산/추경 버전(결재 → 이사회 승인일 → 확정) · 수시 변경(결재 → 자동 반영)
//   반영은 DB 함수가 합니다: finance_budget_version_confirm / finance_budget_change_sync / finance_budget_version_sync.
// =====================================================================
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { hasRole } from "@/lib/employeeRolesServer";
import { createAndSubmitLinkedDoc, type ApprovalMe } from "@/lib/approvalServer";
import { assertActiveOrg, loadFinanceSettings, orgName } from "@/lib/financeSettings";
import {
  CHANGE_KIND_LABEL,
  TRANSFER_LEVEL_ORDER,
  accountPath,
  isFundingKind,
  sum,
  transferLevel,
  zeros12,
  type AccountRef,
  type ExecRow,
  type OrgUnit,
  type RequestKind,
  type TransferLevel,
} from "@/lib/financeBudget.shared";

type Raw = Record<string, unknown>;
const num = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0) || 0);
const str = (v: unknown) => (v == null ? null : String(v));
const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// 보기: 관장·부장·회계 직무 / 고치기: 관장·회계 직무
export async function canViewBudget(me: ApprovalMe) {
  const s = await loadFinanceSettings();
  return me.isDirector || (!!me.rank && s.budget_viewer_ranks.includes(me.rank)) || (await hasRole(me.driverId, "accounting"));
}
export async function canEditBudget(me: ApprovalMe) {
  return me.isDirector || (await hasRole(me.driverId, "accounting"));
}

// ---------------------------------------------------------------------
// 예산출처(재원) · 통장
// ---------------------------------------------------------------------
export type FundingSource = {
  id: string;
  fiscal_year: number;
  org_unit: string;
  name: string;
  kind: string;
  subsidy_id: string | null;
  bank_account_id: string | null;
  bank_label: string | null;
  is_active: boolean;
  sort_order: number;
  note: string | null;
};
export type BankAccount = { id: string; org_unit: string; alias: string; bank_name: string | null; account_last4: string | null; is_active: boolean };

export async function listBankAccounts(): Promise<BankAccount[]> {
  const { data, error } = await supabaseAdmin.from("finance_bank_accounts").select("id, org_unit, alias, bank_name, account_last4, is_active").order("org_unit").order("sort_order");
  if (error) throw new Error(error.message);
  return ((data ?? []) as Raw[]).map((b) => ({
    id: String(b.id),
    org_unit: String(b.org_unit),
    alias: String(b.alias),
    bank_name: str(b.bank_name),
    account_last4: str(b.account_last4),
    is_active: !!b.is_active,
  }));
}
const bankLabel = (b: BankAccount | undefined) => (b ? `${b.alias}${b.bank_name ? ` · ${b.bank_name}` : ""}${b.account_last4 ? ` ${b.account_last4}` : ""}` : null);

export async function listFundingSources(year: number, org?: string): Promise<FundingSource[]> {
  let q = supabaseAdmin.from("finance_funding_sources").select("*").eq("fiscal_year", year).order("org_unit").order("sort_order").order("name");
  if (org) q = q.eq("org_unit", org);
  const [{ data, error }, banks] = await Promise.all([q, listBankAccounts()]);
  if (error) throw new Error(error.message);
  const bm = new Map(banks.map((b) => [b.id, b]));
  return ((data ?? []) as Raw[]).map((r) => ({
    id: String(r.id),
    fiscal_year: num(r.fiscal_year),
    org_unit: String(r.org_unit),
    name: String(r.name),
    kind: String(r.kind),
    subsidy_id: str(r.subsidy_id),
    bank_account_id: str(r.bank_account_id),
    bank_label: bankLabel(bm.get(String(r.bank_account_id))),
    is_active: !!r.is_active,
    sort_order: num(r.sort_order),
    note: str(r.note),
  }));
}

export async function saveFundingSource(input: {
  id: string | null;
  fiscal_year: number;
  org_unit: string;
  name: string;
  kind: string;
  bank_account_id: string | null;
  is_active: boolean;
  sort_order: number;
  note: string;
}) {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error("예산출처 이름을 적어 주세요.");
  if (!isFundingKind(input.kind)) throw new Error("재원 종류를 골라 주세요.");
  const org = await assertActiveOrg(input.org_unit);
  const row = {
    fiscal_year: input.fiscal_year,
    org_unit: org,
    name,
    kind: input.kind,
    bank_account_id: isUuid(input.bank_account_id) ? input.bank_account_id : null,
    is_active: input.is_active,
    sort_order: Math.trunc(input.sort_order) || 0,
    note: input.note.trim().slice(0, 500) || null,
    updated_at: new Date().toISOString(),
  };
  const res = input.id
    ? await supabaseAdmin.from("finance_funding_sources").update(row).eq("id", input.id)
    : await supabaseAdmin.from("finance_funding_sources").insert(row);
  if (res.error) throw new Error(/duplicate|unique/i.test(res.error.message) ? "같은 이름의 예산출처가 이미 있습니다." : res.error.message);
}

// 작년 예산출처를 올해로 복사(이름이 같은 건 건너뜀)
export async function copyFundingSources(fromYear: number, toYear: number): Promise<number> {
  const src = await listFundingSources(fromYear);
  const have = new Set((await listFundingSources(toYear)).map((s) => `${s.org_unit}|${s.name}`));
  const rows = src
    .filter((s) => !have.has(`${s.org_unit}|${s.name}`))
    .map((s) => ({ fiscal_year: toYear, org_unit: s.org_unit, name: s.name, kind: s.kind, bank_account_id: s.bank_account_id, is_active: s.is_active, sort_order: s.sort_order, note: s.note }));
  if (!rows.length) return 0;
  const { error } = await supabaseAdmin.from("finance_funding_sources").insert(rows);
  if (error) throw new Error(error.message);
  return rows.length;
}

export async function saveBankAccount(input: { id: string | null; org_unit: string; alias: string; bank_name: string; last4: string; is_active: boolean }) {
  const alias = input.alias.trim().slice(0, 60);
  if (!alias) throw new Error("통장 별명을 적어 주세요.");
  const last4 = input.last4.replace(/\D/g, "").slice(-4) || null;
  const row = { org_unit: await assertActiveOrg(input.org_unit), alias, bank_name: input.bank_name.trim().slice(0, 40) || null, account_last4: last4, is_active: input.is_active, updated_at: new Date().toISOString() };
  const res = input.id ? await supabaseAdmin.from("finance_bank_accounts").update(row).eq("id", input.id) : await supabaseAdmin.from("finance_bank_accounts").insert(row);
  if (res.error) throw new Error(/duplicate|unique/i.test(res.error.message) ? "같은 별명의 통장이 이미 있습니다." : res.error.message);
}

// ---------------------------------------------------------------------
// 과목
// ---------------------------------------------------------------------
export async function listAccounts(year: number, org: string, side?: "expenditure" | "revenue"): Promise<AccountRef[]> {
  let q = supabaseAdmin
    .from("finance_accounts")
    .select("id, org_unit, side, gwan_name, hang_name, mok_name, semok_name, sort_order")
    .eq("fiscal_year", year)
    .eq("org_unit", org)
    .eq("is_active", true)
    .order("sort_order")
    .order("id");
  if (side) q = q.eq("side", side);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return ((data ?? []) as Raw[]).map((a) => ({
    id: String(a.id),
    org_unit: String(a.org_unit),
    side: (a.side === "revenue" ? "revenue" : "expenditure") as AccountRef["side"],
    gwan_name: str(a.gwan_name),
    hang_name: str(a.hang_name),
    mok_name: str(a.mok_name),
    semok_name: str(a.semok_name),
    sort_order: num(a.sort_order),
  }));
}

// ---------------------------------------------------------------------
// 예산집행내역 — 예산 칸마다 현액·계약·잔액·지출·미지급·월별
// ---------------------------------------------------------------------
const EXP_COMMITTED = ["cause_approved", "payment_pending", "approved", "paid"];
const EXP_SPENT = ["approved", "paid"];
const REV_COMMITTED = ["approved", "deposited"];

export async function loadExecution(year: number, org: OrgUnit, side: "expenditure" | "revenue"): Promise<{ rows: ExecRow[]; sources: FundingSource[] }> {
  const [accounts, sources] = await Promise.all([listAccounts(year, org, side), listFundingSources(year, org)]);
  const accIds = accounts.map((a) => a.id);
  const srcName = new Map(sources.map((s) => [s.id, s.name]));
  if (!accIds.length) return { rows: [], sources };
  const [budRes, docRes] = await Promise.all([
    supabaseAdmin.from("finance_budgets").select("account_id, funding_source_id, amount, original_amount, monthly_plan").in("account_id", accIds),
    side === "expenditure"
      ? supabaseAdmin
          .from("finance_expenditures")
          .select("account_id, funding_source_id, amount, status, payment_ordered_on")
          .eq("fiscal_year", year)
          .eq("org_unit", org)
          .in("status", [...EXP_COMMITTED, "cause_pending"])
      : supabaseAdmin
          .from("finance_revenues")
          .select("account_id, funding_source_id, amount, status, deposited_on")
          .eq("fiscal_year", year)
          .eq("org_unit", org)
          .in("status", [...REV_COMMITTED, "pending"]),
  ]);
  if (budRes.error) throw new Error(budRes.error.message);
  if (docRes.error) throw new Error(docRes.error.message);
  const accMap = new Map(accounts.map((a) => [a.id, a]));
  const rows = new Map<string, ExecRow>();
  const keyOf = (a: string, f: string | null) => `${a}|${f ?? ""}`;
  const ensure = (accountId: string, fs: string | null): ExecRow | null => {
    const acc = accMap.get(accountId);
    if (!acc) return null;
    const k = keyOf(accountId, fs);
    let r = rows.get(k);
    if (!r) {
      r = {
        key: k,
        account: acc,
        funding_source_id: fs,
        funding_name: fs ? (srcName.get(fs) ?? "(예산출처 없음)") : "(예산출처 미지정)",
        original: 0,
        budget: 0,
        plan: zeros12(),
        committed: 0,
        pending: 0,
        spent: 0,
        monthly: zeros12(),
      };
      rows.set(k, r);
    }
    return r;
  };
  for (const b of (budRes.data ?? []) as Raw[]) {
    const r = ensure(String(b.account_id), str(b.funding_source_id));
    if (!r) continue;
    r.budget += num(b.amount);
    r.original += num(b.original_amount);
    const plan = Array.isArray(b.monthly_plan) ? (b.monthly_plan as unknown[]).map(num) : zeros12();
    r.plan = r.plan.map((x, i) => x + (plan[i] ?? 0));
  }
  for (const d of (docRes.data ?? []) as Raw[]) {
    const r = ensure(String(d.account_id), str(d.funding_source_id));
    if (!r) continue;
    const amt = num(d.amount);
    const st = String(d.status);
    if (side === "expenditure") {
      if (st === "cause_pending") r.pending += amt;
      if (EXP_COMMITTED.includes(st)) r.committed += amt;
      if (EXP_SPENT.includes(st)) {
        r.spent += amt;
        const m = Number(String(d.payment_ordered_on ?? "").slice(5, 7));
        if (m >= 1 && m <= 12) r.monthly[m - 1] += amt;
      }
    } else {
      if (st === "pending") r.pending += amt;
      if (REV_COMMITTED.includes(st)) r.committed += amt;
      if (st === "deposited") {
        r.spent += amt;
        const m = Number(String(d.deposited_on ?? "").slice(5, 7));
        if (m >= 1 && m <= 12) r.monthly[m - 1] += amt;
      }
    }
  }
  const order = new Map(accounts.map((a, i) => [a.id, i]));
  const srcOrder = new Map(sources.map((s, i) => [s.id, i]));
  return {
    rows: [...rows.values()].sort(
      (a, b) => (order.get(a.account.id)! - order.get(b.account.id)!) || ((srcOrder.get(a.funding_source_id ?? "") ?? 999) - (srcOrder.get(b.funding_source_id ?? "") ?? 999)),
    ),
    sources,
  };
}

// 지결 원인행위 때 잔액(현액 − 계약 − 결재 중). 예산 칸이 없으면 budget 0.
export async function availableFor(accountId: string, fundingSourceId: string | null, exceptExpenseId?: string) {
  let bq = supabaseAdmin.from("finance_budgets").select("amount").eq("account_id", accountId);
  bq = fundingSourceId ? bq.eq("funding_source_id", fundingSourceId) : bq.is("funding_source_id", null);
  let eq = supabaseAdmin
    .from("finance_expenditures")
    .select("amount")
    .eq("account_id", accountId)
    .in("status", [...EXP_COMMITTED, "cause_pending"]);
  eq = fundingSourceId ? eq.eq("funding_source_id", fundingSourceId) : eq.is("funding_source_id", null);
  if (exceptExpenseId) eq = eq.neq("id", exceptExpenseId);
  const [b, e] = await Promise.all([bq, eq]);
  if (b.error) throw new Error(b.error.message);
  if (e.error) throw new Error(e.error.message);
  const budget = ((b.data ?? []) as Raw[]).reduce((s, x) => s + num(x.amount), 0);
  const used = ((e.data ?? []) as Raw[]).reduce((s, x) => s + num(x.amount), 0);
  return { budget, used, available: budget - used, hasBudget: (b.data ?? []).length > 0 };
}

// ---------------------------------------------------------------------
// 본예산 · 추경 버전
// ---------------------------------------------------------------------
export type BudgetVersion = {
  id: string;
  year: number;
  org_unit: string;
  version_no: number;
  name: string;
  kind: "original" | "supplementary";
  status: string;
  approval_document_id: string | null;
  board_approved_on: string | null;
  confirmed_at: string | null;
  confirmed_by: string | null;
  memo: string | null;
  created_at: string;
};
const toVersion = (r: Raw): BudgetVersion => ({
  id: String(r.id),
  year: num(r.year),
  org_unit: String(r.org_unit ?? ""),
  version_no: num(r.version_no),
  name: String(r.name),
  kind: r.kind === "original" ? "original" : "supplementary",
  status: String(r.status),
  approval_document_id: str(r.approval_document_id),
  board_approved_on: str(r.board_approved_on),
  confirmed_at: str(r.confirmed_at),
  confirmed_by: str(r.confirmed_by),
  memo: str(r.memo),
  created_at: String(r.created_at ?? ""),
});

export async function listVersions(year: number, org?: string): Promise<BudgetVersion[]> {
  let q = supabaseAdmin.from("finance_budget_versions").select("*").eq("source", "app").eq("year", year).order("org_unit").order("version_no");
  if (org) q = q.eq("org_unit", org);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return ((data ?? []) as Raw[]).map(toVersion);
}
export async function loadVersion(id: string): Promise<BudgetVersion | null> {
  if (!isUuid(id)) return null;
  const { data } = await supabaseAdmin.from("finance_budget_versions").select("*").eq("id", id).eq("source", "app").maybeSingle();
  return data ? toVersion(data as Raw) : null;
}

export type VersionLine = { account_id: string; funding_source_id: string | null; amount: number; monthly_plan: number[]; memo: string | null };
export async function loadVersionLines(versionId: string): Promise<VersionLine[]> {
  const { data, error } = await supabaseAdmin.from("finance_budget_lines").select("account_id, funding_source_id, amount, monthly_plan, memo").eq("version_id", versionId);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Raw[])
    .filter((l) => l.account_id)
    .map((l) => ({
      account_id: String(l.account_id),
      funding_source_id: str(l.funding_source_id),
      amount: num(l.amount),
      monthly_plan: Array.isArray(l.monthly_plan) ? (l.monthly_plan as unknown[]).map(num) : zeros12(),
      memo: str(l.memo),
    }));
}

// 지금 반영된 예산(비교 기준 · 새 추경의 출발점)
export async function currentBudgetLines(year: number, org: string): Promise<VersionLine[]> {
  const accs = await listAccounts(year, org);
  if (!accs.length) return [];
  const { data, error } = await supabaseAdmin
    .from("finance_budgets")
    .select("account_id, funding_source_id, amount, monthly_plan, memo")
    .in(
      "account_id",
      accs.map((a) => a.id),
    );
  if (error) throw new Error(error.message);
  return ((data ?? []) as Raw[]).map((l) => ({
    account_id: String(l.account_id),
    funding_source_id: str(l.funding_source_id),
    amount: num(l.amount),
    monthly_plan: Array.isArray(l.monthly_plan) ? (l.monthly_plan as unknown[]).map(num) : zeros12(),
    memo: str(l.memo),
  }));
}

export async function createVersion(me: ApprovalMe, year: number, org: OrgUnit, kind: "original" | "supplementary"): Promise<string> {
  await assertActiveOrg(org);
  const versions = await listVersions(year, org);
  if (versions.some((v) => v.status !== "confirmed" && v.status !== "rejected")) throw new Error("끝나지 않은 예산안이 있습니다. 그 예산안을 먼저 확정하거나 지워 주세요.");
  const hasOriginal = versions.some((v) => v.kind === "original" && v.status === "confirmed");
  if (kind === "original" && hasOriginal) throw new Error("본예산은 이미 확정되었습니다. 바꾸려면 추경을 만드세요.");
  if (kind === "supplementary" && !hasOriginal) throw new Error("본예산을 먼저 확정해야 추경을 만들 수 있습니다.");
  const nextNo = kind === "original" ? 0 : Math.max(0, ...versions.filter((v) => v.status === "confirmed").map((v) => v.version_no)) + 1;
  const name = kind === "original" ? `${year}년 본예산` : `${year}년 제${nextNo}차 추가경정예산`;
  const { data, error } = await supabaseAdmin
    .from("finance_budget_versions")
    .insert({ year, org_unit: org, version_no: nextNo, name, kind, status: "draft", source: "app", created_by: me.name, created_by_driver_id: me.driverId })
    .select("id")
    .single();
  if (error) throw new Error(/duplicate|unique/i.test(error.message) ? "같은 차수의 예산안이 이미 있습니다." : error.message);
  const id = String((data as Raw).id);
  // 출발점: 추경은 지금 예산, 본예산은 사업 예산 줄을 과목·재원으로 더한 값이 아니라 빈 칸에서(직접 입력).
  if (kind === "supplementary") {
    const cur = (await currentBudgetLines(year, org)).filter((l) => l.amount !== 0);
    if (cur.length) {
      const { error: e2 } = await supabaseAdmin.from("finance_budget_lines").insert(
        cur.map((l) => ({ version_id: id, kind: "expenditure", account_id: l.account_id, funding_source_id: l.funding_source_id, amount: l.amount, monthly_plan: l.monthly_plan, memo: l.memo })),
      );
      if (e2) throw new Error(e2.message);
    }
  }
  return id;
}

export async function saveVersionLines(versionId: string, lines: VersionLine[], memo: string) {
  const v = await loadVersion(versionId);
  if (!v) throw new Error("예산안을 찾을 수 없습니다.");
  if (v.status !== "draft" && v.status !== "rejected") throw new Error("결재에 올린 예산안은 고칠 수 없습니다. 회수한 뒤 고치세요.");
  const accs = new Map((await listAccounts(v.year, v.org_unit)).map((a) => [a.id, a]));
  const seen = new Set<string>();
  const rows = [];
  for (const l of lines) {
    const acc = accs.get(l.account_id);
    if (!acc) continue;
    const k = `${l.account_id}|${l.funding_source_id ?? ""}`;
    if (seen.has(k)) throw new Error(`같은 과목·예산출처가 두 번 있습니다: ${accountPath(acc)}`);
    seen.add(k);
    const plan = Array.from({ length: 12 }, (_, i) => Math.trunc(Number(l.monthly_plan?.[i]) || 0));
    const amount = Math.trunc(Number(l.amount) || 0);
    if (amount < 0) throw new Error(`금액은 0 이상이어야 합니다: ${accountPath(acc)}`);
    if (amount === 0 && sum(plan) === 0) continue;
    rows.push({ version_id: versionId, kind: acc.side, account_id: l.account_id, funding_source_id: l.funding_source_id, amount, monthly_plan: plan, memo: (l.memo ?? "").slice(0, 300) || null });
  }
  const del = await supabaseAdmin.from("finance_budget_lines").delete().eq("version_id", versionId);
  if (del.error) throw new Error(del.error.message);
  if (rows.length) {
    const ins = await supabaseAdmin.from("finance_budget_lines").insert(rows);
    if (ins.error) throw new Error(ins.error.message);
  }
  await supabaseAdmin.from("finance_budget_versions").update({ memo: memo.slice(0, 2000) || null, status: "draft" }).eq("id", versionId);
}

export async function deleteVersion(versionId: string) {
  const v = await loadVersion(versionId);
  if (!v) return;
  if (v.status !== "draft" && v.status !== "rejected") throw new Error("작성 중이거나 반려된 예산안만 지울 수 있습니다.");
  const { error } = await supabaseAdmin.from("finance_budget_versions").delete().eq("id", versionId);
  if (error) throw new Error(error.message);
}

// 비교표(현재 예산 ↔ 이 예산안) — 결재 본문·화면 공용
export type CompareRow = { account: AccountRef; funding_name: string; before: number; after: number };
export async function compareVersion(v: BudgetVersion): Promise<CompareRow[]> {
  const [lines, cur, accs, srcs] = await Promise.all([loadVersionLines(v.id), currentBudgetLines(v.year, v.org_unit), listAccounts(v.year, v.org_unit), listFundingSources(v.year, v.org_unit)]);
  const accMap = new Map(accs.map((a) => [a.id, a]));
  const srcMap = new Map(srcs.map((s) => [s.id, s.name]));
  const m = new Map<string, CompareRow>();
  const put = (l: VersionLine, field: "before" | "after") => {
    const acc = accMap.get(l.account_id);
    if (!acc) return;
    const k = `${l.account_id}|${l.funding_source_id ?? ""}`;
    const r = m.get(k) ?? { account: acc, funding_name: l.funding_source_id ? (srcMap.get(l.funding_source_id) ?? "") : "(미지정)", before: 0, after: 0 };
    r[field] += l.amount;
    m.set(k, r);
  };
  if (v.kind === "supplementary") for (const l of cur) put(l, "before");
  for (const l of lines) put(l, "after");
  const order = new Map(accs.map((a, i) => [a.id, i]));
  return [...m.values()].filter((r) => r.before || r.after).sort((a, b) => order.get(a.account.id)! - order.get(b.account.id)!);
}

function compareHtml(v: BudgetVersion, rows: CompareRow[], orgTitle: string, suppNote: string): string {
  const block = (side: "revenue" | "expenditure", title: string) => {
    const rs = rows.filter((r) => r.account.side === side);
    if (!rs.length) return "";
    const tb = rs.reduce((s, r) => s + r.before, 0);
    const ta = rs.reduce((s, r) => s + r.after, 0);
    const body = rs
      .map(
        (r) =>
          `<tr><td>${esc(accountPath(r.account))}</td><td>${esc(r.funding_name)}</td>${v.kind === "supplementary" ? `<td>${r.before.toLocaleString()}</td>` : ""}<td>${r.after.toLocaleString()}</td>${v.kind === "supplementary" ? `<td>${(r.after - r.before).toLocaleString()}</td>` : ""}</tr>`,
      )
      .join("");
    const head = v.kind === "supplementary" ? "<th>과목</th><th>예산출처</th><th>기정액</th><th>추경액</th><th>증감</th>" : "<th>과목</th><th>예산출처</th><th>예산액</th>";
    const foot = v.kind === "supplementary" ? `<tr><th>합계</th><th></th><th>${tb.toLocaleString()}</th><th>${ta.toLocaleString()}</th><th>${(ta - tb).toLocaleString()}</th></tr>` : `<tr><th>합계</th><th></th><th>${ta.toLocaleString()}</th></tr>`;
    return `<p>${title}</p><table><tbody><tr>${head}</tr>${body}${foot}</tbody></table>`;
  };
  return [
    `<p>1. ${esc(orgTitle)} ${esc(v.name)}을(를) 아래와 같이 편성하고자 합니다.</p>`,
    v.memo ? `<p>2. 편성 사유: ${esc(v.memo).replace(/\n/g, "<br>")}</p>` : "",
    block("revenue", "가. 세입"),
    block("expenditure", "나. 세출"),
    v.kind === "supplementary" ? `<p>※ ${esc(suppNote)}</p>` : "<p>※ 결재 후 확정하면 예산에 반영됩니다.</p>",
    "<p>끝.</p>",
  ].join("");
}

export async function submitVersion(me: ApprovalMe, versionId: string, approvers: string[]) {
  const v = await loadVersion(versionId);
  if (!v) throw new Error("예산안을 찾을 수 없습니다.");
  if (v.status !== "draft" && v.status !== "rejected") throw new Error("이미 결재에 올린 예산안입니다.");
  const rows = await compareVersion(v);
  if (!rows.some((r) => r.after)) throw new Error("예산 금액을 먼저 입력해 주세요.");
  const made = await createAndSubmitLinkedDoc(me, {
    title: `[예산] ${await orgName(v.org_unit)} ${v.name}`.slice(0, 200),
    html: compareHtml(v, rows, await orgName(v.org_unit), (await loadFinanceSettings()).supplementary_note),
    subtype: "budget_version",
    org_unit: v.org_unit as OrgUnit,
    retention: "permanent",
    meta: { source: "finance_budget_version", version_id: v.id },
    approvers,
  });
  if ("error" in made) throw new Error(made.error);
  await supabaseAdmin.from("finance_budget_versions").update({ approval_document_id: made.id, status: "pending" }).eq("id", v.id);
  await supabaseAdmin.rpc("finance_budget_version_sync", { p_doc: made.id });
  return made.id;
}

export async function setBoardDate(versionId: string, ymd: string | null) {
  if (ymd && !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) throw new Error("날짜 형식이 올바르지 않습니다.");
  const { error } = await supabaseAdmin.from("finance_budget_versions").update({ board_approved_on: ymd }).eq("id", versionId).neq("status", "confirmed");
  if (error) throw new Error(error.message);
}

export async function confirmVersion(me: ApprovalMe, versionId: string) {
  const { error } = await supabaseAdmin.rpc("finance_budget_version_confirm", { p_version: versionId, p_actor_driver: me.driverId, p_actor_name: me.name });
  if (error) throw new Error(error.message);
}

// ---------------------------------------------------------------------
// 수시 변경(교부액 변경 · 전용 · 예비비 · 정정) — 결재 승인되면 자동 반영
// ---------------------------------------------------------------------
export type ChangeRowInput = { account_id: string; funding_source_id: string | null; delta: number };
export type BudgetChange = {
  id: string;
  group_id: string | null;
  kind: string;
  status: string;
  account_label: string;
  funding_name: string;
  before_amount: number;
  after_amount: number;
  delta: number;
  reason: string;
  transfer_level: string | null;
  approval_document_id: string | null;
  version_id: string | null;
  changed_by_name: string | null;
  changed_at: string;
  applied_at: string | null;
  fail_note: string | null;
};

export async function listChanges(year: number, org: string): Promise<BudgetChange[]> {
  const accs = await listAccounts(year, org);
  if (!accs.length) return [];
  const accMap = new Map(accs.map((a) => [a.id, a]));
  const srcs = new Map((await listFundingSources(year, org)).map((s) => [s.id, s.name]));
  const { data, error } = await supabaseAdmin
    .from("finance_budget_changes")
    .select("*")
    .in(
      "account_id",
      accs.map((a) => a.id),
    )
    .order("changed_at", { ascending: false })
    .limit(1000);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Raw[]).map((c) => ({
    id: String(c.id),
    group_id: str(c.group_id),
    kind: String(c.kind),
    status: String(c.status),
    account_label: accMap.get(String(c.account_id)) ? accountPath(accMap.get(String(c.account_id))!) : "",
    funding_name: c.funding_source_id ? (srcs.get(String(c.funding_source_id)) ?? "") : "(미지정)",
    before_amount: num(c.before_amount),
    after_amount: num(c.after_amount),
    delta: num(c.delta),
    reason: String(c.reason ?? ""),
    transfer_level: str(c.transfer_level),
    approval_document_id: str(c.approval_document_id),
    version_id: str(c.version_id),
    changed_by_name: str(c.changed_by_name),
    changed_at: String(c.changed_at ?? ""),
    applied_at: str(c.applied_at),
    fail_note: str(c.fail_note),
  }));
}

export async function submitChange(
  me: ApprovalMe,
  input: { year: number; org: OrgUnit; kind: RequestKind; reason: string; rows: ChangeRowInput[]; approvers: string[]; basis: string },
): Promise<string> {
  const reason = input.reason.trim();
  if (!reason) throw new Error("변경 사유를 적어 주세요.");
  const settings = await loadFinanceSettings();
  await assertActiveOrg(input.org);
  const accs = new Map((await listAccounts(input.year, input.org)).map((a) => [a.id, a]));
  const srcs = new Map((await listFundingSources(input.year, input.org)).map((s) => [s.id, s.name]));
  const rows = input.rows
    .map((r) => ({ ...r, delta: Math.trunc(Number(r.delta) || 0) }))
    .filter((r) => r.delta !== 0 && accs.has(r.account_id));
  if (!rows.length) throw new Error("바꿀 과목과 증감 금액을 적어 주세요.");
  const total = rows.reduce((s, r) => s + r.delta, 0);
  let level: TransferLevel | null = null;
  if (input.kind === "transfer" || input.kind === "reserve") {
    if (total !== 0) throw new Error(`${CHANGE_KIND_LABEL[input.kind]}은(는) 늘리는 금액과 줄이는 금액이 같아야 합니다(차이 ${total.toLocaleString()}원).`);
    const ups = rows.filter((r) => r.delta > 0).map((r) => accs.get(r.account_id)!);
    const downs = rows.filter((r) => r.delta < 0).map((r) => accs.get(r.account_id)!);
    for (const u of ups)
      for (const d of downs) {
        const lv = transferLevel(u, d);
        if (!level || TRANSFER_LEVEL_ORDER.indexOf(lv) > TRANSFER_LEVEL_ORDER.indexOf(level)) level = lv;
      }
    if (level && settings.transfer_basis_required.includes(level) && !input.basis.trim()) throw new Error(`${settings.transfer_rules[level]}. 승인 근거(이사회 의결일·승인 문서 번호 등)를 적어 주세요.`);
  }
  // 감액이 현재 예산을 넘지 않는지 미리 확인(반영 때도 DB가 다시 확인)
  const before = new Map<string, number>();
  for (const r of rows) {
    const a = await availableFor(r.account_id, r.funding_source_id);
    before.set(`${r.account_id}|${r.funding_source_id ?? ""}`, a.budget);
    if (r.delta < 0 && a.available + r.delta < 0)
      throw new Error(`${accountPath(accs.get(r.account_id)!)} — 쓸 수 있는 잔액 ${a.available.toLocaleString()}원보다 많이 줄일 수 없습니다.`);
  }
  const groupId = crypto.randomUUID();
  const fullReason = input.basis.trim() ? `${reason} (근거: ${input.basis.trim()})` : reason;
  const html = [
    `<p>1. ${esc(await orgName(input.org))} ${input.year}년 예산을 아래와 같이 변경(${esc(CHANGE_KIND_LABEL[input.kind])})하고자 합니다.</p>`,
    `<p>2. 사유: ${esc(reason).replace(/\n/g, "<br>")}</p>`,
    input.basis.trim() ? `<p>3. 근거: ${esc(input.basis.trim())}</p>` : "",
    level ? `<p>※ ${esc(settings.transfer_rules[level])}</p>` : "",
    "<table><tbody><tr><th>과목</th><th>예산출처</th><th>변경 전</th><th>증감</th><th>변경 후</th></tr>",
    rows
      .map((r) => {
        const b = before.get(`${r.account_id}|${r.funding_source_id ?? ""}`) ?? 0;
        return `<tr><td>${esc(accountPath(accs.get(r.account_id)!))}</td><td>${esc(r.funding_source_id ? (srcs.get(r.funding_source_id) ?? "") : "(미지정)")}</td><td>${b.toLocaleString()}</td><td>${r.delta.toLocaleString()}</td><td>${(b + r.delta).toLocaleString()}</td></tr>`;
      })
      .join(""),
    `<tr><th>합계</th><th></th><th></th><th>${total.toLocaleString()}</th><th></th></tr></tbody></table>`,
    "<p>※ 결재가 끝나면 예산에 자동으로 반영됩니다.</p><p>끝.</p>",
  ].join("");
  const made = await createAndSubmitLinkedDoc(me, {
    title: `[예산 변경] ${CHANGE_KIND_LABEL[input.kind]} — ${reason}`.slice(0, 200),
    html,
    subtype: "budget_change",
    org_unit: input.org,
    retention: "permanent",
    meta: { source: "finance_budget_change", group_id: groupId },
    approvers: input.approvers,
  });
  if ("error" in made) throw new Error(made.error);
  const { error } = await supabaseAdmin.from("finance_budget_changes").insert(
    rows.map((r) => {
      const b = before.get(`${r.account_id}|${r.funding_source_id ?? ""}`) ?? 0;
      return {
        account_id: r.account_id,
        funding_source_id: r.funding_source_id,
        kind: input.kind,
        status: "pending",
        before_amount: b,
        after_amount: b + r.delta,
        delta: r.delta,
        reason: fullReason.slice(0, 1000),
        group_id: groupId,
        transfer_level: level,
        approval_document_id: made.id,
        changed_by_driver_id: me.driverId,
        changed_by_name: me.name,
      };
    }),
  );
  if (error) throw new Error(error.message);
  return made.id;
}
