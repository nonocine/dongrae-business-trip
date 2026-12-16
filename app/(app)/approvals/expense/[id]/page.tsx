import Link from "next/link";
import { notFound } from "next/navigation";
import { enforcePasswordChange } from "@/app/actions";
import { requireLogin } from "@/lib/requireLogin";
import { composeDefaults, isUuid, resolveApprovalMe } from "@/lib/approvalServer";
import { canViewExpense, isAccountingUser, loadExpense, loadExpenseFormData, thisFiscalYear } from "@/lib/financeExpense";
import { noticeError } from "@/lib/ui";
import { activeOrgUnits, defaultOrgFor, headId, loadFinanceSettings, noFormatsOf, roleHolders } from "@/lib/financeSettings";
import ExpenseEditor from "./ExpenseEditor";

export const dynamic = "force-dynamic";

export default async function ExpensePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ year?: string }> }) {
  await requireLogin();
  await enforcePasswordChange();
  const { id } = await params;
  const sp = await searchParams;
  const me = await resolveApprovalMe();
  if (!me) return <p className={`${noticeError} m-6`}>재직 중인 직원만 쓸 수 있습니다.</p>;
  const isNew = id === "new";
  if (!isNew && !isUuid(id)) notFound();
  const accounting = await isAccountingUser(me);
  const expense = isNew ? null : await loadExpense(id);
  if (!isNew && (!expense || !canViewExpense(me, expense, accounting))) notFound();
  const year = expense?.fiscal_year ?? (Number(sp.year) || Math.max(2027, thisFiscalYear()));
  const [form, defaults, units, settings, officers, head] = await Promise.all([loadExpenseFormData(me, year), composeDefaults(me, null), activeOrgUnits(), loadFinanceSettings(), roleHolders("expense_officer"), headId()]);
  const staffName = new Map(defaults.staff.map((s) => [s.id, `${s.rank ?? ""} ${s.name}`.trim()]));
  const approverLine = defaults.approvers.filter(Boolean).map((a) => ({ id: a, label: staffName.get(a) ?? "" }));
  return (
    <div className="mx-auto w-full max-w-6xl space-y-3 px-4 py-6">
      <Link href="/approvals/expense" className="text-sm text-ink-muted hover:underline">
        ← 지출결의서 목록
      </Link>
      <ExpenseEditor
        expense={expense}
        year={year}
        meId={me.driverId}
        meName={me.name}
        accounting={accounting}
        defaultOrg={defaultOrgFor(me.department, units)}
        units={units.map((u) => ({ code: u.code, name: u.name }))}
        paymentMethods={settings.payment_methods}
        formats={noFormatsOf(settings)}
        payLine={`회계 → 지출원(${officers[0]?.name ?? "미지정"}) → ${staffName.get(head ?? "") ?? settings.head_rank}`}
        approverLine={approverLine}
        programs={form.programs}
        budgetLines={form.budgetLines}
        accounts={form.accounts}
        draftDocs={form.draftDocs}
        cells={form.cells}
        fundingSources={form.fundingSources}
        bankAccounts={form.bankAccounts}
      />
    </div>
  );
}
