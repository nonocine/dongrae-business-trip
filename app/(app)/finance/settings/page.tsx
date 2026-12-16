import { enforcePasswordChange } from "@/app/actions";
import { requireLogin } from "@/lib/requireLogin";
import { resolveApprovalMe } from "@/lib/approvalServer";
import { canEditBudget, canViewBudget } from "@/lib/financeBudget";
import { headId, listSettingsLog, loadFinanceSettings, loadOrgUnits, roleHolders } from "@/lib/financeSettings";
import { noticeError } from "@/lib/ui";
import BudgetNav from "../budget/BudgetNav";
import { budgetParams } from "../budget/params";
import SettingsClient from "./SettingsClient";

export const dynamic = "force-dynamic";

// 회계 설정 — 회계 단위 · 결재 역할(지출원·수입원) · 결제방법 · 번호 모양 · 예산 보기 직급 · 전용 규칙 문구
export default async function FinanceSettingsPage({ searchParams }: { searchParams: Promise<{ year?: string; org?: string }> }) {
  await requireLogin();
  await enforcePasswordChange();
  const me = await resolveApprovalMe();
  if (!me || !(await canViewBudget(me))) return <p className={`${noticeError} m-6`}>회계 설정은 관장·부장·회계 담당만 볼 수 있습니다.</p>;
  const { year, org, units: active } = await budgetParams(await searchParams);
  const [settings, units, expOfficers, revOfficers, head, log] = await Promise.all([
    loadFinanceSettings(),
    loadOrgUnits(),
    roleHolders("expense_officer"),
    roleHolders("revenue_officer"),
    headId(),
    listSettingsLog(),
  ]);
  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 px-4 py-6">
      <BudgetNav active="settings" year={year} org={org} units={active} />
      <SettingsClient
        settings={settings}
        units={units}
        expOfficers={expOfficers.map((o) => `${o.rank ?? ""} ${o.name}`.trim())}
        revOfficers={revOfficers.map((o) => `${o.rank ?? ""} ${o.name}`.trim())}
        headFound={!!head}
        log={log}
        canEdit={await canEditBudget(me)}
      />
    </div>
  );
}
