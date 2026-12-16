import Link from "next/link";
import { notFound } from "next/navigation";
import { enforcePasswordChange } from "@/app/actions";
import { requireLogin } from "@/lib/requireLogin";
import { resolveApprovalMe } from "@/lib/approvalServer";
import { canEditBudget, canViewBudget, compareVersion, currentBudgetLines, listAccounts, listFundingSources, loadVersion, loadVersionLines } from "@/lib/financeBudget";
import { noticeError } from "@/lib/ui";
import { orgName } from "@/lib/financeSettings";
import VersionEditor from "./VersionEditor";

export const dynamic = "force-dynamic";

export default async function VersionPage({ params }: { params: Promise<{ id: string }> }) {
  await requireLogin();
  await enforcePasswordChange();
  const me = await resolveApprovalMe();
  if (!me || !(await canViewBudget(me))) return <p className={`${noticeError} m-6`}>예산은 관장·부장·회계 담당만 볼 수 있습니다.</p>;
  const { id } = await params;
  const v = await loadVersion(id);
  if (!v) notFound();
  const [lines, accounts, sources, current, compare] = await Promise.all([
    loadVersionLines(v.id),
    listAccounts(v.year, v.org_unit),
    listFundingSources(v.year, v.org_unit),
    currentBudgetLines(v.year, v.org_unit),
    compareVersion(v),
  ]);
  return (
    <div className="mx-auto w-full max-w-[1500px] space-y-3 px-4 py-6">
      <Link href={`/finance/budget/plan?year=${v.year}&org=${v.org_unit}`} className="text-sm text-ink-muted hover:underline">
        ← 본예산·추경 목록
      </Link>
      <VersionEditor
        version={v}
        lines={lines}
        accounts={accounts}
        sources={sources.filter((s) => s.is_active).map((s) => ({ id: s.id, name: s.name }))}
        current={current}
        compare={compare.map((c) => ({ label: `${c.account.side === "revenue" ? "[세입] " : ""}${[c.account.hang_name, c.account.mok_name, c.account.semok_name && !/미지정/.test(c.account.semok_name) ? c.account.semok_name : null].filter(Boolean).join(" > ")}`, funding: c.funding_name, before: c.before, after: c.after, side: c.account.side }))}
        canEdit={await canEditBudget(me)}
        orgName={await orgName(v.org_unit)}
      />
    </div>
  );
}
