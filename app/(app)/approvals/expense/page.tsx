import Link from "next/link";
import { enforcePasswordChange } from "@/app/actions";
import { requireLogin } from "@/lib/requireLogin";
import { resolveApprovalMe } from "@/lib/approvalServer";
import {
  EXPENSE_STATUS_LABEL,
  isAccountingUser,
  listExpenses,
  payOrderLabel,
  resolutionLabel,
  thisFiscalYear,
} from "@/lib/financeExpense";
import { loadFinanceSettings } from "@/lib/financeSettings";
import { btnPrimary, cardCls, linkCls, noticeError, tableHeadCls, tableRowCls } from "@/lib/ui";

export const dynamic = "force-dynamic";

type Tab = "mine" | "all" | "pay" | "ledger";

// 결재·문서 > 지출결의서 — 내 지출결의 / (회계) 전체 · 지출 결재 대기 · 원인행위부·지출부
export default async function ExpenseListPage({ searchParams }: { searchParams: Promise<{ tab?: string; year?: string }> }) {
  await requireLogin();
  await enforcePasswordChange();
  const me = await resolveApprovalMe();
  const sp = await searchParams;
  if (!me) return <p className={`${noticeError} m-6`}>재직 중인 직원만 쓸 수 있습니다.</p>;
  const accounting = await isAccountingUser(me);
  const settings = await loadFinanceSettings();
  const year = Number(sp.year) || Math.max(2027, thisFiscalYear());
  const tab: Tab = accounting && (sp.tab === "all" || sp.tab === "pay" || sp.tab === "ledger") ? sp.tab : "mine";
  const list = await listExpenses(me, {
    year,
    scope: tab === "mine" ? "mine" : "all",
    status: tab === "pay" ? "cause_approved" : undefined,
  });
  const rows = tab === "ledger" ? list.filter((e) => e.resolution_no).sort((a, b) => (a.resolution_no ?? 0) - (b.resolution_no ?? 0)) : list;
  const tabs: { key: Tab; label: string }[] = [
    { key: "mine", label: "내 지출결의" },
    ...(accounting
      ? ([
          { key: "pay", label: "지출 결재 대기" },
          { key: "all", label: "전체" },
          { key: "ledger", label: "원인행위부·지출부" },
        ] as { key: Tab; label: string }[])
      : []),
  ];
  const total = rows.reduce((s, e) => s + e.amount, 0);
  return (
    <div className="mx-auto w-full max-w-7xl space-y-4 px-4 py-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs font-semibold tracking-wide text-navy">결재·문서</p>
          <h2 className="mt-0.5 text-2xl font-bold text-ink">지출결의서 · {year}년</h2>
          <p className="mt-1 text-xs text-ink-muted">
            작성 → ① 원인행위 결재(담당 → 부장 → 관장) → 결의 번호 → ② 지출 결재(회계 → 지출원 → 관장) → 지급명령 번호. 결재는 결재함에서 합니다.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href={`/approvals/expense?tab=${tab}&year=${year - 1}`} className="text-sm text-ink-muted hover:underline">
            ← {year - 1}
          </Link>
          <Link href={`/approvals/expense?tab=${tab}&year=${year + 1}`} className="text-sm text-ink-muted hover:underline">
            {year + 1} →
          </Link>
          <Link href={`/approvals/expense/new?year=${year}`} className={btnPrimary}>
            ＋ 새 지출결의
          </Link>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={`/approvals/expense?tab=${t.key}&year=${year}`}
            className={`rounded-full border px-3 py-1 text-sm ${tab === t.key ? "border-navy bg-navy text-white" : "border-line bg-card text-ink-body hover:bg-surface"}`}
          >
            {t.label}
          </Link>
        ))}
      </div>
      <section className={cardCls}>
        {rows.length === 0 ? (
          <p className="text-sm text-ink-muted">{tab === "pay" ? "지출 결재를 기다리는 지출결의가 없습니다." : "지출결의가 없습니다."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead>
                <tr className={tableHeadCls}>
                  <th className="py-2 pr-2">결의 번호</th>
                  <th className="py-2 pr-2">지급명령</th>
                  <th className="py-2 pr-2">적요</th>
                  <th className="py-2 pr-2">세출과목</th>
                  <th className="py-2 pr-2 text-right">금액(원)</th>
                  <th className="py-2 pr-2">상태</th>
                  <th className="py-2 pr-2">작성자</th>
                  <th className="py-2">{tab === "ledger" ? "원인행위·지출부 기재" : "작성일"}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id} className={tableRowCls}>
                    <td className="py-2 pr-2 whitespace-nowrap">{resolutionLabel(e.fiscal_year, e.resolution_no, settings.exp_resolution_format) ?? "-"}</td>
                    <td className="py-2 pr-2 whitespace-nowrap">{payOrderLabel(e.fiscal_year, e.payment_order_no, settings.exp_payorder_format) ?? "-"}</td>
                    <td className="py-2 pr-2">
                      <Link href={`/approvals/expense/${e.id}`} className={linkCls}>
                        {e.summary}
                      </Link>
                    </td>
                    <td className="py-2 pr-2 text-ink-body">{e.account_label ?? "-"}</td>
                    <td className={`py-2 pr-2 text-right font-semibold ${e.amount < 0 ? "text-stamp" : "text-ink"}`}>{e.amount.toLocaleString()}</td>
                    <td className="py-2 pr-2">{EXPENSE_STATUS_LABEL[e.status]}</td>
                    <td className="py-2 pr-2">{e.drafter_name ?? "-"}</td>
                    <td className="py-2 whitespace-nowrap text-ink-muted">
                      {tab === "ledger" ? `${e.cause_recorded_on ?? "-"} · ${e.ledger_recorded_on ?? "-"}` : e.created_at.slice(0, 10)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-line">
                  <td colSpan={4} className="py-2 pr-2 text-right text-ink-muted">
                    {rows.length}건 합계
                  </td>
                  <td className="py-2 pr-2 text-right font-bold text-ink">{total.toLocaleString()}</td>
                  <td colSpan={3} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
