import { enforcePasswordChange } from "@/app/actions";
import { requireLogin } from "@/lib/requireLogin";
import { resolveApprovalMe } from "@/lib/approvalServer";
import { canEditBudget, canViewBudget, listBankAccounts, listFundingSources } from "@/lib/financeBudget";
import { noticeError } from "@/lib/ui";
import BudgetNav from "../BudgetNav";
import { budgetParams } from "../params";
import SourcesClient from "./SourcesClient";

export const dynamic = "force-dynamic";

// 예산출처(재원) · 통장 — 예산 칸·결의서·금전출납부의 기준
export default async function SourcesPage({ searchParams }: { searchParams: Promise<{ year?: string; org?: string }> }) {
  await requireLogin();
  await enforcePasswordChange();
  const me = await resolveApprovalMe();
  if (!me || !(await canViewBudget(me))) return <p className={`${noticeError} m-6`}>예산은 관장·부장·회계 담당만 볼 수 있습니다.</p>;
  const { year, org, units } = await budgetParams(await searchParams);
  const [sources, banks, prev] = await Promise.all([listFundingSources(year, org), listBankAccounts(), listFundingSources(year - 1, org)]);
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-6">
      <BudgetNav active="sources" year={year} org={org} units={units} />
      <SourcesClient year={year} org={org} sources={sources} banks={banks.filter((b) => b.org_unit === org)} prevCount={prev.length} canEdit={await canEditBudget(me)} />
    </div>
  );
}
