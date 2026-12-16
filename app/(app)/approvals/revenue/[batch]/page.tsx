import Link from "next/link";
import { notFound } from "next/navigation";
import { enforcePasswordChange } from "@/app/actions";
import { composeDefaults, resolveApprovalMe } from "@/lib/approvalServer";
import { isAccountingUser, thisFiscalYear } from "@/lib/financeExpense";
import { canViewBatch, loadBatch, loadRevenueFormData } from "@/lib/financeRevenue";
import { noticeError } from "@/lib/ui";
import RevenueEditor from "./RevenueEditor";

export const dynamic = "force-dynamic";

export default async function RevenueBatchPage({ params, searchParams }: { params: Promise<{ batch: string }>; searchParams: Promise<{ year?: string }> }) {
  await enforcePasswordChange();
  const { batch } = await params;
  const sp = await searchParams;
  const me = await resolveApprovalMe();
  if (!me) return <p className={`${noticeError} m-6`}>재직 중인 직원만 쓸 수 있습니다.</p>;
  const isNew = batch === "new";
  const rows = isNew ? [] : await loadBatch(batch);
  const accounting = await isAccountingUser(me);
  if (!isNew && (!rows.length || !canViewBatch(me, rows, accounting))) notFound();
  const year = rows[0]?.fiscal_year ?? (Number(sp.year) || Math.max(2027, thisFiscalYear()));
  const [form, defaults] = await Promise.all([loadRevenueFormData(year), composeDefaults(me, null)]);
  const staffName = new Map(defaults.staff.map((s) => [s.id, `${s.rank ?? ""} ${s.name}`.trim()]));
  return (
    <div className="mx-auto w-full max-w-6xl space-y-3 px-4 py-6">
      <Link href="/approvals/revenue" className="text-sm text-ink-muted hover:underline">
        ← 수입결의서 목록
      </Link>
      <RevenueEditor
        batchId={isNew ? null : batch}
        rows={rows}
        year={year}
        meId={me.driverId}
        defaultOrg={/방과후/.test(me.department ?? "") ? "G3" : "G1"}
        approverLine={defaults.approvers.filter(Boolean).map((id) => ({ id, label: staffName.get(id) ?? "" }))}
        accounts={form.accounts}
        programs={form.programs}
        fundingSources={form.fundingSources}
        bankAccounts={form.bankAccounts}
      />
    </div>
  );
}
