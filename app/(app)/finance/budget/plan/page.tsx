import Link from "next/link";
import { enforcePasswordChange } from "@/app/actions";
import { requireLogin } from "@/lib/requireLogin";
import { resolveApprovalMe } from "@/lib/approvalServer";
import { canEditBudget, canViewBudget, listVersions } from "@/lib/financeBudget";
import { VERSION_STATUS_LABEL } from "@/lib/financeBudget.shared";
import { cardCls, linkCls, noticeError, tableHeadCls, tableRowCls } from "@/lib/ui";
import BudgetNav from "../BudgetNav";
import { budgetParams } from "../params";
import NewVersionButtons from "./NewVersionButtons";

export const dynamic = "force-dynamic";

// 본예산 · 추경 — 작성 → 내부결재 → (추경) 이사회 승인일 → 확정 → 예산 반영
export default async function PlanListPage({ searchParams }: { searchParams: Promise<{ year?: string; org?: string }> }) {
  await requireLogin();
  await enforcePasswordChange();
  const me = await resolveApprovalMe();
  if (!me || !(await canViewBudget(me))) return <p className={`${noticeError} m-6`}>예산은 관장·부장·회계 담당만 볼 수 있습니다.</p>;
  const { year, org, units } = await budgetParams(await searchParams);
  const versions = await listVersions(year, org);
  const hasOriginal = versions.some((v) => v.kind === "original" && v.status === "confirmed");
  const open = versions.some((v) => v.status !== "confirmed" && v.status !== "rejected");
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-6">
      <BudgetNav active="plan" year={year} org={org} units={units} />
      <section className={`${cardCls} space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-ink-body">
            본예산을 확정한 뒤 추경을 만듭니다. 추경은 지금 예산을 그대로 복사해서 시작하고, 고친 칸만 증감으로 비교됩니다. 결재가 끝나면 이사회 승인일을 적고 「확정」을 눌러야 예산에 반영됩니다.
          </p>
          {(await canEditBudget(me)) && <NewVersionButtons year={year} org={org} canOriginal={!hasOriginal && !open} canSupp={hasOriginal && !open} />}
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className={tableHeadCls}>
              <th className="py-2 pr-2">차수</th>
              <th className="py-2 pr-2">이름</th>
              <th className="py-2 pr-2">상태</th>
              <th className="py-2 pr-2">이사회 승인일</th>
              <th className="py-2">확정</th>
            </tr>
          </thead>
          <tbody>
            {versions.map((v) => (
              <tr key={v.id} className={tableRowCls}>
                <td className="py-2 pr-2">{v.kind === "original" ? "본예산" : `${v.version_no}차`}</td>
                <td className="py-2 pr-2">
                  <Link href={`/finance/budget/plan/${v.id}`} className={linkCls}>
                    {v.name}
                  </Link>
                </td>
                <td className="py-2 pr-2">{VERSION_STATUS_LABEL[v.status] ?? v.status}</td>
                <td className="py-2 pr-2">{v.board_approved_on ?? "-"}</td>
                <td className="py-2">{v.confirmed_at ? `${v.confirmed_at.slice(0, 10)} · ${v.confirmed_by ?? ""}` : "-"}</td>
              </tr>
            ))}
            {versions.length === 0 && (
              <tr>
                <td colSpan={5} className="py-3 text-ink-muted">
                  아직 예산안이 없습니다.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
