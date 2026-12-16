import Link from "next/link";
import { notFound } from "next/navigation";
import { enforcePasswordChange } from "@/app/actions";
import { requireLogin } from "@/lib/requireLogin";
import { composeDefaults, resolveApprovalMe } from "@/lib/approvalServer";
import { isAccountingUser, thisFiscalYear } from "@/lib/financeExpense";
import { canViewBatch, loadBatch, loadRevenueFormData } from "@/lib/financeRevenue";
import { noticeError } from "@/lib/ui";
import { activeOrgUnits, defaultOrgFor, loadFinanceSettings, roleHolders } from "@/lib/financeSettings";
import RevenueEditor from "./RevenueEditor";

export const dynamic = "force-dynamic";

// 서버(submitBatch)와 같은 규칙으로 화면에 보여 줄 결재선 — 수입원은 마지막 결재자 앞.
function withOfficer(line: string[], officer: string | null, meId: string) {
  if (!officer || officer === meId || line.includes(officer)) return line;
  return line.length ? [...line.slice(0, -1), officer, line[line.length - 1]] : [officer];
}

export default async function RevenueBatchPage({ params, searchParams }: { params: Promise<{ batch: string }>; searchParams: Promise<{ year?: string }> }) {
  await requireLogin();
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
  const [form, defaults, units, settings, officers] = await Promise.all([loadRevenueFormData(year), composeDefaults(me, null), activeOrgUnits(), loadFinanceSettings(), roleHolders("revenue_officer")]);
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
        defaultOrg={defaultOrgFor(me.department, units)}
        units={units.map((u) => ({ code: u.code, name: u.name }))}
        resFormat={settings.rev_resolution_format}
        approverLine={withOfficer(defaults.approvers.filter(Boolean), officers[0]?.id ?? null, me.driverId).map((id) => ({ id, label: staffName.get(id) ?? "" }))}
        accounts={form.accounts}
        programs={form.programs}
        fundingSources={form.fundingSources}
        bankAccounts={form.bankAccounts}
      />
    </div>
  );
}
