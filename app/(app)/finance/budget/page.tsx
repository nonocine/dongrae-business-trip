import { enforcePasswordChange } from "@/app/actions";
import { requireLogin } from "@/lib/requireLogin";
import { resolveApprovalMe } from "@/lib/approvalServer";
import { canViewBudget, loadExecution } from "@/lib/financeBudget";
import { noticeError } from "@/lib/ui";
import BudgetNav from "./BudgetNav";
import ExecTable from "./ExecTable";
import { budgetParams } from "./params";

export const dynamic = "force-dynamic";

// 회계 > 예산집행내역 — ERP budget_plan_result 와 같은 표. 지결·수결 결재가 끝나면 바로 반영.
export default async function BudgetExecPage({ searchParams }: { searchParams: Promise<{ year?: string; org?: string; side?: string }> }) {
  await requireLogin();
  await enforcePasswordChange();
  const me = await resolveApprovalMe();
  if (!me || !(await canViewBudget(me))) return <p className={`${noticeError} m-6`}>예산은 관장·부장·회계 담당만 볼 수 있습니다.</p>;
  const sp = await searchParams;
  const { year, org, units } = await budgetParams(sp);
  const side = sp.side === "revenue" ? "revenue" : "expenditure";
  const { rows, sources } = await loadExecution(year, org, side);
  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4 px-4 py-6">
      <BudgetNav active="exec" year={year} org={org} units={units} extra={side === "revenue" ? "&side=revenue" : ""} />
      <ExecTable year={year} org={org} orgName={units.find((u) => u.code === org)?.name ?? org} side={side} rows={rows} sources={sources.map((s) => ({ id: s.id, name: s.name }))} />
    </div>
  );
}
