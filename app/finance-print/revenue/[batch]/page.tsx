import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/app/actions";
import { resolveApprovalMe } from "@/lib/approvalServer";
import { amountKorean, isAccountingUser } from "@/lib/financeExpense";
import { canViewBatch, loadBatch, revResolutionLabel } from "@/lib/financeRevenue";
import { loadFinanceSettings, orgName } from "@/lib/financeSettings";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import PrintButton from "@/app/qr-sheet/[sessionId]/PrintButton";
import { RevenueSheet } from "../../FinanceSheets";
import { accountPath, sheetLines } from "../../load";

// 수입결의서 인쇄 — 묶음 안의 건마다 A4 한 장씩(ERP 와 같이 건별 서식).
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { absolute: "수입결의서 인쇄" }, robots: { index: false, follow: false } };

export default async function RevenuePrintPage({ params }: { params: Promise<{ batch: string }> }) {
  const session = await getSession();
  if (!session) redirect("/");
  const { batch } = await params;
  const me = await resolveApprovalMe();
  const rows = me ? await loadBatch(batch) : [];
  if (!me || !rows.length || !canViewBatch(me, rows, await isAccountingUser(me)))
    return <main className="mx-auto max-w-md px-4 py-10 text-center text-sm text-ink-muted">수입결의서를 찾을 수 없거나 볼 권한이 없습니다.</main>;
  const f = rows[0];
  const [settings, org, lines, src] = await Promise.all([
    loadFinanceSettings(),
    orgName(f.org_unit),
    sheetLines(f.revenue_document_id, me),
    supabaseAdmin.from("finance_revenues").select("source_kind").eq("id", f.id).maybeSingle(),
  ]);
  const account = await accountPath(f.account_id, org);
  const { data: bank } = f.bank_account_id ? await supabaseAdmin.from("finance_bank_accounts").select("alias, account_last4").eq("id", f.bank_account_id).maybeSingle() : { data: null };
  const bankLabel = bank ? `${(bank as Record<string, string>).alias}${(bank as Record<string, string>).account_last4 ? ` (${(bank as Record<string, string>).account_last4})` : ""}` : null;
  const sample = (src.data as { source_kind?: string } | null)?.source_kind === "erp_sample";
  return (
    <main className="mx-auto max-w-[800px] bg-white p-6 text-ink print:p-0">
      <style>{`@page { size: A4; margin: 12mm 14mm; } @media print { body { background: #fff; } .finance-a4 + .finance-a4 { break-before: page; } }`}</style>
      <div className="mb-4 flex items-center justify-end gap-3 print:hidden">
        <span className="text-xs text-ink-muted">{rows.length}건 — 건마다 한 장씩 인쇄됩니다.</span>
        <PrintButton />
      </div>
      <div className="space-y-10 print:space-y-0">
        {rows.map((r) => (
          <RevenueSheet
            key={r.id}
            d={{
              no: revResolutionLabel(r.fiscal_year, r.resolution_no, settings.rev_resolution_format),
              account,
              fundingName: r.funding_name,
              bankLabel,
              amount: r.amount,
              amountKorean: amountKorean(r.amount),
              summary: r.summary,
              applicant: r.applicant_name,
              payer: r.payer_name,
              note: r.note,
              electronic: r.is_electronic,
              dates: { initiated: r.initiated_on, receipt: r.receipt_recorded_on, ledger: r.ledger_recorded_on, deposited: r.deposited_on },
              lines,
              orgName: org,
              sample,
            }}
          />
        ))}
      </div>
    </main>
  );
}
