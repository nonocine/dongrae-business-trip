import { enforcePasswordChange } from "@/app/actions";
import { requireLogin } from "@/lib/requireLogin";
import { resolveApprovalMe } from "@/lib/approvalServer";
import { canEditBudget, canViewBudget, listAccounts, listChanges, listFundingSources, loadExecution } from "@/lib/financeBudget";
import { noticeError } from "@/lib/ui";
import { loadFinanceSettings } from "@/lib/financeSettings";
import BudgetNav from "../BudgetNav";
import { budgetParams } from "../params";
import ChangesClient from "./ChangesClient";

export const dynamic = "force-dynamic";

// 예산 변경(수시) — 교부액 변경·전용·예비비·정정. 결재가 끝나면 자동 반영. 아래는 모든 변경 기록(ERP 예산안수정 LOG).
export default async function ChangesPage({ searchParams }: { searchParams: Promise<{ year?: string; org?: string }> }) {
  await requireLogin();
  await enforcePasswordChange();
  const me = await resolveApprovalMe();
  if (!me || !(await canViewBudget(me))) return <p className={`${noticeError} m-6`}>예산은 관장·부장·회계 담당만 볼 수 있습니다.</p>;
  const { year, org, units } = await budgetParams(await searchParams);
  const [changes, accounts, sources, expExec, revExec] = await Promise.all([
    listChanges(year, org),
    listAccounts(year, org),
    listFundingSources(year, org),
    loadExecution(year, org, "expenditure"),
    loadExecution(year, org, "revenue"),
  ]);
  const cells = [...expExec.rows, ...revExec.rows].map((r) => ({ account_id: r.account.id, funding_source_id: r.funding_source_id, budget: r.budget, available: r.budget - r.committed - r.pending }));
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-6">
      <BudgetNav active="changes" year={year} org={org} units={units} />
      <ChangesClient
        year={year}
        org={org}
        changes={changes}
        accounts={accounts}
        sources={sources.filter((s) => s.is_active).map((s) => ({ id: s.id, name: s.name }))}
        cells={cells}
        canEdit={await canEditBudget(me)}
        rules={(await loadFinanceSettings()).transfer_rules}
      />
    </div>
  );
}
