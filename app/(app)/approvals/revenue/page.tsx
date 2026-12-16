import Link from "next/link";
import { enforcePasswordChange } from "@/app/actions";
import { requireLogin } from "@/lib/requireLogin";
import { resolveApprovalMe } from "@/lib/approvalServer";
import { isAccountingUser, thisFiscalYear } from "@/lib/financeExpense";
import { listRevenues, type RevenueStatus } from "@/lib/financeRevenue";
import { btnPrimary, noticeError } from "@/lib/ui";
import { loadFinanceSettings } from "@/lib/financeSettings";
import RevenueList from "./RevenueList";

export const dynamic = "force-dynamic";

type Tab = "mine" | "deposit" | "all" | "ledger";

// 결재·문서 > 수입결의서 — 내 수입결의 / (회계) 예치 대기 · 전체 · 수입 접수대장
export default async function RevenueListPage({ searchParams }: { searchParams: Promise<{ tab?: string; year?: string }> }) {
  await requireLogin();
  await enforcePasswordChange();
  const me = await resolveApprovalMe();
  if (!me) return <p className={`${noticeError} m-6`}>재직 중인 직원만 쓸 수 있습니다.</p>;
  const sp = await searchParams;
  const accounting = await isAccountingUser(me);
  const year = Number(sp.year) || Math.max(2027, thisFiscalYear());
  const tab: Tab = accounting && (sp.tab === "deposit" || sp.tab === "all" || sp.tab === "ledger") ? sp.tab : "mine";
  const status: RevenueStatus | undefined = tab === "deposit" ? "approved" : undefined;
  let rows = await listRevenues(me, { year, scope: tab === "mine" ? "mine" : "all", status });
  if (tab === "ledger") rows = rows.filter((r) => r.resolution_no).sort((a, b) => a.org_unit.localeCompare(b.org_unit) || (a.resolution_no ?? 0) - (b.resolution_no ?? 0));
  const tabs: { key: Tab; label: string }[] = [
    { key: "mine", label: "내 수입결의" },
    ...(accounting
      ? ([
          { key: "deposit", label: "예치 대기" },
          { key: "all", label: "전체" },
          { key: "ledger", label: "수입 접수대장" },
        ] as { key: Tab; label: string }[])
      : []),
  ];
  return (
    <div className="mx-auto w-full max-w-7xl space-y-4 px-4 py-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs font-semibold tracking-wide text-navy">결재·문서</p>
          <h2 className="mt-0.5 text-2xl font-bold text-ink">수입결의서 · {year}년</h2>
          <p className="mt-1 text-xs text-ink-muted">
            건(학생·기관·예약)마다 1건씩 결의하고, 함께 입력한 건은 결재 한 번에 올립니다. 승인되면 건마다 결의 번호가 붙고, 회계 담당이 통장 입금을 확인하면 예치 완료가 됩니다.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href={`/approvals/revenue?tab=${tab}&year=${year - 1}`} className="text-sm text-ink-muted hover:underline">
            ← {year - 1}
          </Link>
          <Link href={`/approvals/revenue?tab=${tab}&year=${year + 1}`} className="text-sm text-ink-muted hover:underline">
            {year + 1} →
          </Link>
          <Link href={`/approvals/revenue/new?year=${year}`} className={btnPrimary}>
            ＋ 새 수입결의
          </Link>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={`/approvals/revenue?tab=${t.key}&year=${year}`}
            className={`rounded-full border px-3 py-1 text-sm ${tab === t.key ? "border-navy bg-navy text-white" : "border-line bg-card text-ink-body hover:bg-surface"}`}
          >
            {t.label}
          </Link>
        ))}
      </div>
      <RevenueList rows={rows} tab={tab} canDeposit={accounting} resFormat={(await loadFinanceSettings()).rev_resolution_format} />
    </div>
  );
}
