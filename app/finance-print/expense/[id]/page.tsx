import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/app/actions";
import { resolveApprovalMe } from "@/lib/approvalServer";
import { amountKorean, canViewExpense, isAccountingUser, loadExpense, payOrderLabel, resolutionLabel } from "@/lib/financeExpense";
import { loadFinanceSettings, orgName } from "@/lib/financeSettings";
import PrintButton from "@/app/qr-sheet/[sessionId]/PrintButton";
import A4Page, { A4_PRINT_CSS } from "@/app/components/A4Page";
import { ExpenseSheet } from "../../FinanceSheets";
import { accountPath, sheetLines } from "../../load";

// 지출결의서 인쇄·PDF — A4 한 장(사이드바 없음). 브라우저 인쇄 → PDF로 저장.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { absolute: "지출결의서 인쇄" }, robots: { index: false, follow: false } };

export default async function ExpensePrintPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ embed?: string }> }) {
  const session = await getSession();
  if (!session) redirect("/");
  const { id } = await params;
  const embed = (await searchParams).embed === "1";
  const me = await resolveApprovalMe();
  const e = me ? await loadExpense(id) : null;
  if (!me || !e || !canViewExpense(me, e, await isAccountingUser(me)))
    return <main className="mx-auto max-w-md px-4 py-10 text-center text-sm text-ink-muted">지출결의서를 찾을 수 없거나 볼 권한이 없습니다.</main>;
  const [settings, org, cause, pay] = await Promise.all([loadFinanceSettings(), orgName(e.org_unit), sheetLines(e.cause_document_id, me), sheetLines(e.payment_document_id, me)]);
  const actors = (await (async () => {
    const { supabaseAdmin } = await import("@/lib/supabaseAdmin");
    const { data } = await supabaseAdmin.from("finance_expenditures").select("action_actors, source_kind").eq("id", e.id).maybeSingle();
    return (data ?? {}) as { action_actors?: Record<string, string>; source_kind?: string };
  })());
  return (
    <main className="py-6 text-ink print:py-0">
      <style>{A4_PRINT_CSS}</style>
      <div className="no-print mx-auto mb-4 flex w-[210mm] items-center justify-end gap-3">
        {e.status !== "approved" && e.status !== "paid" && <span className="text-xs text-stamp">지급명령까지 끝나지 않은 지출결의입니다.</span>}
        {!embed && <PrintButton />}
      </div>
      <A4Page>
      <ExpenseSheet
        d={{
          no: resolutionLabel(e.fiscal_year, e.resolution_no, settings.exp_resolution_format),
          payOrderNo: payOrderLabel(e.fiscal_year, e.payment_order_no, settings.exp_payorder_format),
          account: await accountPath(e.account_id ?? "", org),
          fundingName: e.funding_name,
          amount: e.amount,
          amountKorean: amountKorean(e.amount),
          summary: e.summary,
          content: e.content,
          paymentMethod: e.payment_method,
          payee: e.payee_name,
          bank: e.payee_bank,
          last4: e.payee_account_last4,
          items: e.details,
          attachments: e.attachments.map((a) => a.name),
          needsContract: e.needs_contract,
          needsInspection: e.needs_inspection,
          dates: { initiated: e.initiated_on, cause: e.cause_recorded_on, payInit: e.payment_initiated_on, ledger: e.ledger_recorded_on, ordered: e.payment_ordered_on },
          actors: actors.action_actors ?? {},
          cause,
          pay,
          orgName: org,
          sample: actors.source_kind === "erp_sample",
        }}
      />
      </A4Page>
    </main>
  );
}
