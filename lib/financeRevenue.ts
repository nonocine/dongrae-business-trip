// =====================================================================
// 수입결의서(2027~) — 서버 전용.
//   묶음(batch) 단위로 작성·결재: 담당 → (팀장) → 관장, 결재 문서 doc_subtype 'revenue'.
//   승인되면 건마다 결의 번호(증YYYY-수결N)·접수대장·계정원장 날짜(DB 함수 finance_revenue_sync).
//   예치(통장 입금 확인)는 회계 담당이 건마다 표시 → 1월부터 통장 대조로 자동화.
//   금액은 0이 아니면 됨(환불·반납은 −).
// =====================================================================
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { createAndSubmitLinkedDoc, runApprovalAction, type ApprovalMe } from "@/lib/approvalServer";
import { accountLabelOf, amountKorean, isAccountingUser } from "@/lib/financeExpense";
import { listBankAccounts, listFundingSources } from "@/lib/financeBudget";
import { kstTodayYmd } from "@/lib/trainings";
import { assertActiveOrg, roleHolders, type OrgCode } from "@/lib/financeSettings";
import { revResolutionLabel, type RevenueLineInput, type RevenueRow, type RevenueStatus } from "@/lib/financeRevenue.shared";

export * from "@/lib/financeRevenue.shared";

type Raw = Record<string, unknown>;
const num = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0) || 0);
const str = (v: unknown) => (v == null ? null : String(v));
const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const COLS =
  "id, batch_id, org_unit, fiscal_year, account_id, funding_source_id, bank_account_id, business_program_id, amount, summary, note, payer_name, applicant_name, is_electronic, status, resolution_no, revenue_document_id, initiated_on, receipt_recorded_on, ledger_recorded_on, deposited_on, drafter_driver_id, drafter_name, created_at";

async function hydrate(rows: Raw[]): Promise<RevenueRow[]> {
  const accIds = [...new Set(rows.map((r) => String(r.account_id)))];
  const fsIds = [...new Set(rows.map((r) => str(r.funding_source_id)).filter((x): x is string => !!x))];
  const [acc, fs] = await Promise.all([
    accIds.length ? supabaseAdmin.from("finance_accounts").select("id, hang_name, mok_name, semok_name").in("id", accIds) : Promise.resolve({ data: [] }),
    fsIds.length ? supabaseAdmin.from("finance_funding_sources").select("id, name").in("id", fsIds) : Promise.resolve({ data: [] }),
  ]);
  const accMap = new Map(((acc.data ?? []) as Raw[]).map((a) => [String(a.id), a]));
  const fsMap = new Map(((fs.data ?? []) as Raw[]).map((f) => [String(f.id), String(f.name)]));
  return rows.map((r) => ({
    id: String(r.id),
    batch_id: str(r.batch_id),
    org_unit: String(r.org_unit) as OrgCode,
    fiscal_year: num(r.fiscal_year),
    account_id: String(r.account_id),
    account_label: accountLabelOf(accMap.get(String(r.account_id))) ?? "",
    funding_source_id: str(r.funding_source_id),
    funding_name: fsMap.get(String(r.funding_source_id)) ?? null,
    bank_account_id: str(r.bank_account_id),
    business_program_id: str(r.business_program_id),
    amount: num(r.amount),
    summary: String(r.summary ?? ""),
    note: str(r.note),
    payer_name: str(r.payer_name),
    applicant_name: str(r.applicant_name),
    is_electronic: !!r.is_electronic,
    status: String(r.status) as RevenueStatus,
    resolution_no: r.resolution_no == null ? null : num(r.resolution_no),
    revenue_document_id: str(r.revenue_document_id),
    initiated_on: str(r.initiated_on),
    receipt_recorded_on: str(r.receipt_recorded_on),
    ledger_recorded_on: str(r.ledger_recorded_on),
    deposited_on: str(r.deposited_on),
    drafter_driver_id: str(r.drafter_driver_id),
    drafter_name: str(r.drafter_name),
    created_at: String(r.created_at ?? ""),
  }));
}

export async function loadBatch(batchId: string): Promise<RevenueRow[]> {
  if (!isUuid(batchId)) return [];
  const { data, error } = await supabaseAdmin.from("finance_revenues").select(COLS).eq("batch_id", batchId).order("created_at").order("id");
  if (error) throw new Error(error.message);
  return hydrate((data ?? []) as Raw[]);
}

export function canViewBatch(me: ApprovalMe, rows: RevenueRow[], accounting: boolean) {
  return accounting || rows.some((r) => r.drafter_driver_id === me.driverId);
}

export async function listRevenues(me: ApprovalMe, opts: { year: number; scope: "mine" | "all"; status?: RevenueStatus }): Promise<RevenueRow[]> {
  const accounting = await isAccountingUser(me);
  let q = supabaseAdmin.from("finance_revenues").select(COLS).eq("fiscal_year", opts.year).order("created_at", { ascending: false }).limit(1000);
  if (opts.scope === "mine" || !accounting) q = q.eq("drafter_driver_id", me.driverId);
  if (opts.status) q = q.eq("status", opts.status);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return hydrate((data ?? []) as Raw[]);
}

export async function loadRevenueFormData(year: number) {
  const [accs, py, fundingSources, bankAccounts] = await Promise.all([
    supabaseAdmin
      .from("finance_accounts")
      .select("id, org_unit, hang_name, mok_name, semok_name, sort_order")
      .eq("fiscal_year", year)
      .eq("side", "revenue")
      .eq("is_active", true)
      .order("sort_order")
      .order("id"),
    supabaseAdmin.from("business_program_years").select("program_id, display_name, business_programs(name)").eq("fiscal_year", year),
    listFundingSources(year),
    listBankAccounts(),
  ]);
  const accounts = ((accs.data ?? []) as Raw[]).map((a) => ({ id: String(a.id), org_unit: String(a.org_unit), label: accountLabelOf(a) ?? "" }));
  const programs = ((py.data ?? []) as Raw[])
    .map((p) => {
      const bp = (Array.isArray(p.business_programs) ? p.business_programs[0] : p.business_programs) as Raw | null;
      return { id: String(p.program_id), name: String(p.display_name ?? bp?.name ?? "사업") };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ko"));
  return {
    accounts,
    programs,
    fundingSources: fundingSources.filter((f) => f.is_active).map((f) => ({ id: f.id, org_unit: f.org_unit, name: f.name, bank_account_id: f.bank_account_id })),
    bankAccounts: bankAccounts.filter((b) => b.is_active).map((b) => ({ id: b.id, org_unit: b.org_unit, label: `${b.alias}${b.account_last4 ? ` (${b.account_last4})` : ""}` })),
  };
}

export type BatchInput = {
  batch_id: string | null;
  org_unit: OrgCode;
  fiscal_year: number;
  account_id: string;
  funding_source_id: string | null;
  bank_account_id: string | null;
  business_program_id: string | null;
  is_electronic: boolean;
  lines: RevenueLineInput[];
};

export async function saveBatch(me: ApprovalMe, input: BatchInput): Promise<{ batchId: string }> {
  const lines = (input.lines ?? [])
    .map((l) => ({
      id: isUuid(l.id) ? l.id : null,
      applicant_name: String(l.applicant_name ?? "").trim().slice(0, 60),
      payer_name: String(l.payer_name ?? "").trim().slice(0, 60),
      summary: String(l.summary ?? "").trim().slice(0, 200),
      amount: Math.trunc(Number(l.amount) || 0),
      note: String(l.note ?? "").trim().slice(0, 300),
    }))
    .filter((l) => l.amount !== 0 || l.summary || l.applicant_name);
  if (!lines.length) throw new Error("수입 건을 한 줄 이상 적어 주세요.");
  if (lines.length > 300) throw new Error("한 번에 300건까지 올릴 수 있습니다.");
  for (const [i, l] of lines.entries()) {
    if (!l.amount) throw new Error(`${i + 1}번째 줄 금액을 적어 주세요(환불은 −).`);
    if (!l.summary) throw new Error(`${i + 1}번째 줄 적요를 적어 주세요.`);
  }
  await assertActiveOrg(input.org_unit);
  const { data: acc } = await supabaseAdmin.from("finance_accounts").select("id, org_unit, side, fiscal_year").eq("id", input.account_id).maybeSingle();
  if (!acc || (acc as Raw).side !== "revenue" || (acc as Raw).org_unit !== input.org_unit || num((acc as Raw).fiscal_year) !== input.fiscal_year)
    throw new Error("이 회계·연도의 세입과목을 골라 주세요.");
  const sources = (await listFundingSources(input.fiscal_year, input.org_unit)).filter((f) => f.is_active);
  let fundingSourceId: string | null = input.funding_source_id && sources.some((f) => f.id === input.funding_source_id) ? input.funding_source_id : null;
  if (!fundingSourceId && sources.length === 1) fundingSourceId = sources[0].id;
  if (!fundingSourceId && sources.length > 1) throw new Error("예산출처(재원)를 골라 주세요.");
  const bankAccountId = isUuid(input.bank_account_id) ? input.bank_account_id : (sources.find((f) => f.id === fundingSourceId)?.bank_account_id ?? null);

  let batchId = input.batch_id;
  if (batchId) {
    const cur = await loadBatch(batchId);
    if (!cur.length) throw new Error("수입결의를 찾을 수 없습니다.");
    if (cur.some((r) => r.drafter_driver_id !== me.driverId)) throw new Error("작성자만 고칠 수 있습니다.");
    if (cur.some((r) => r.status !== "draft" && r.status !== "rejected")) throw new Error("결재 중이거나 끝난 수입결의는 고칠 수 없습니다.");
    const keep = new Set(lines.map((l) => l.id).filter(Boolean));
    const drop = cur.filter((r) => !keep.has(r.id)).map((r) => r.id);
    if (drop.length) {
      const { error } = await supabaseAdmin.from("finance_revenues").delete().in("id", drop);
      if (error) throw new Error(error.message);
    }
  } else batchId = crypto.randomUUID();

  const common = {
    batch_id: batchId,
    org_unit: input.org_unit,
    fiscal_year: input.fiscal_year,
    account_id: input.account_id,
    funding_source_id: fundingSourceId,
    bank_account_id: bankAccountId,
    business_program_id: isUuid(input.business_program_id) ? input.business_program_id : null,
    is_electronic: input.is_electronic,
    status: "draft",
    revenue_document_id: null,
    updated_at: new Date().toISOString(),
  };
  const now = Date.now();
  for (const [i, l] of lines.entries()) {
    const row = { ...common, applicant_name: l.applicant_name || null, payer_name: l.payer_name || null, summary: l.summary, amount: l.amount, note: l.note || null };
    if (l.id) {
      const { error } = await supabaseAdmin.from("finance_revenues").update(row).eq("id", l.id).eq("batch_id", batchId);
      if (error) throw new Error(error.message);
    } else {
      // created_at 으로 줄 순서를 지킴(번호도 이 순서)
      const { error } = await supabaseAdmin
        .from("finance_revenues")
        .insert({ ...row, drafter_driver_id: me.driverId, drafter_name: me.name, source_kind: "app", created_at: new Date(now + i).toISOString() });
      if (error) throw new Error(error.message);
    }
  }
  return { batchId };
}

export async function deleteBatch(me: ApprovalMe, batchId: string) {
  const cur = await loadBatch(batchId);
  if (!cur.length) return;
  if (cur.some((r) => r.drafter_driver_id !== me.driverId)) throw new Error("작성자만 지울 수 있습니다.");
  if (cur.some((r) => r.status !== "draft")) throw new Error("작성 중인 수입결의만 지울 수 있습니다.");
  const { error } = await supabaseAdmin.from("finance_revenues").delete().eq("batch_id", batchId).eq("status", "draft");
  if (error) throw new Error(error.message);
}

function batchHtml(rows: RevenueRow[], bankLabel: string | null, programName: string | null): string {
  const f = rows[0];
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const tr = (k: string, v: string) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`;
  const body = rows
    .map(
      (r, i) =>
        `<tr><td>${i + 1}</td><td>${esc(r.applicant_name ?? "")}</td><td>${esc(r.payer_name ?? "")}</td><td>${esc(r.summary)}</td><td>${r.amount.toLocaleString()}</td><td>${esc(r.note ?? "")}</td></tr>`,
    )
    .join("");
  return [
    "<p>1. 아래와 같이 수입을 결의하고자 합니다.</p>",
    "<table><tbody>",
    tr("세입과목", esc(f.account_label)),
    f.funding_name ? tr("예산출처", esc(f.funding_name)) : "",
    bankLabel ? tr("입금 통장", esc(bankLabel)) : "",
    programName ? tr("사업", esc(programName)) : "",
    tr("건수 · 합계", `${rows.length}건 · <strong>${esc(amountKorean(total))}</strong> (${total.toLocaleString()}원)`),
    tr("구분", f.is_electronic ? "전자" : "비전자"),
    "</tbody></table>",
    "<p>2. 수입 명세(건마다 결의 번호가 따로 붙습니다)</p>",
    `<table><tbody><tr><th>연번</th><th>신청자</th><th>입금자</th><th>적요</th><th>금액</th><th>비고</th></tr>${body}<tr><th></th><th>합계</th><th></th><th></th><th>${total.toLocaleString()}</th><th></th></tr></tbody></table>`,
    "<p>끝.</p>",
  ].join("");
}

export async function submitBatch(me: ApprovalMe, batchId: string, approvers: string[]): Promise<{ docId: string }> {
  const rows = await loadBatch(batchId);
  if (!rows.length) throw new Error("수입결의를 찾을 수 없습니다.");
  if (rows.some((r) => r.drafter_driver_id !== me.driverId)) throw new Error("작성자만 올릴 수 있습니다.");
  if (rows.some((r) => r.status !== "draft" && r.status !== "rejected")) throw new Error("이미 결재에 올린 수입결의입니다.");
  const f = rows[0];
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const [{ data: bank }, { data: prog }] = await Promise.all([
    f.bank_account_id ? supabaseAdmin.from("finance_bank_accounts").select("alias, account_last4").eq("id", f.bank_account_id).maybeSingle() : Promise.resolve({ data: null }),
    f.business_program_id ? supabaseAdmin.from("business_programs").select("name").eq("id", f.business_program_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const bankLabel = bank ? `${(bank as Raw).alias}${(bank as Raw).account_last4 ? ` (${(bank as Raw).account_last4})` : ""}` : null;
  const first = rows[0].summary;
  // 수입원(직무, 회계 설정)이 지정돼 있으면 마지막 결재자 앞에 넣음. 비어 있으면 기본 결재선 그대로.
  const officer = (await roleHolders("revenue_officer"))[0];
  let line = approvers.filter(Boolean);
  if (officer && officer.id !== me.driverId && !line.includes(officer.id)) line = line.length ? [...line.slice(0, -1), officer.id, line[line.length - 1]] : [officer.id];
  const made = await createAndSubmitLinkedDoc(me, {
    title: `[수입결의] ${first}${rows.length > 1 ? ` 외 ${rows.length - 1}건` : ""} — ${total.toLocaleString()}원`.slice(0, 200),
    html: batchHtml(rows, bankLabel, prog ? String((prog as Raw).name) : null),
    subtype: "revenue",
    org_unit: f.org_unit,
    retention: "5y",
    meta: { source: "finance_revenue", batch_id: batchId },
    approvers: line,
  });
  if ("error" in made) throw new Error(made.error);
  if (f.business_program_id) await supabaseAdmin.from("approval_documents").update({ business_program_id: f.business_program_id }).eq("id", made.id);
  const { error } = await supabaseAdmin.from("finance_revenues").update({ revenue_document_id: made.id, status: "draft" }).eq("batch_id", batchId);
  if (error) throw new Error(error.message);
  await supabaseAdmin.rpc("finance_revenue_sync", { p_doc: made.id });
  return { docId: made.id };
}

export async function withdrawBatch(me: ApprovalMe, batchId: string) {
  const rows = await loadBatch(batchId);
  const docId = rows.find((r) => r.status === "pending")?.revenue_document_id;
  if (!docId) throw new Error("결재 중인 수입결의가 아닙니다.");
  const r = await runApprovalAction(me, docId, "withdraw");
  if (!r.ok) throw new Error(r.message);
  await supabaseAdmin.rpc("finance_revenue_sync", { p_doc: docId });
}

// 예치(통장 입금 확인) — 회계 담당. 결의(approved) 건만. ymd 비우면 오늘.
export async function markDeposited(me: ApprovalMe, ids: string[], ymd: string | null, undo = false) {
  if (!(await isAccountingUser(me))) throw new Error("예치 확인은 회계 담당만 할 수 있습니다.");
  const list = ids.filter(isUuid);
  if (!list.length) throw new Error("건을 골라 주세요.");
  if (undo) {
    const { error } = await supabaseAdmin.from("finance_revenues").update({ status: "approved", deposited_on: null, updated_at: new Date().toISOString() }).in("id", list).eq("status", "deposited");
    if (error) throw new Error(error.message);
    return;
  }
  const day = ymd && /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd : kstTodayYmd();
  const { error } = await supabaseAdmin.from("finance_revenues").update({ status: "deposited", deposited_on: day, updated_at: new Date().toISOString() }).in("id", list).eq("status", "approved");
  if (error) throw new Error(error.message);
}

export { revResolutionLabel };
