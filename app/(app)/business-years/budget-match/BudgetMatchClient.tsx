"use client";

// 과목 맞춤 검사 화면 — 연도·지출/수입 고르기 → 과목별 사업 합계 / 연간 예산 / 차이(다르면 빨간색) →
//   줄을 펼치면 그 과목을 쓰는 사업 목록(누르면 그 사업의 예산 탭).
//   연도·구분은 서버 자료라 router.push, '차이 있는 것만'·펼친 줄은 주소만 바꿉니다(../shared setQuery).
import { Fragment, useMemo, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import Tabs from "@/app/components/Tabs";
import { badgeWarning, cardCls, inputCls, labelCls, noticeWarning, tableHeadCls, tableRowCls } from "@/lib/ui";
import { won } from "@/lib/businessYearOptions";
import { BUDGET_SIDES, type BudgetSide } from "@/lib/businessBudgetOptions";
import type { BudgetMatchData, MatchProgram, MatchRow } from "@/lib/businessBudgetData";
import { setQuery, useQueryParams } from "../shared";

const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${won(Math.abs(n))}`;

export default function BudgetMatchClient({ data }: { data: BudgetMatchData }) {
  const router = useRouter();
  const pathname = usePathname() ?? "/business-years/budget-match";
  const [pending, start] = useTransition();
  const sp = useQueryParams();
  const diffOnly = sp.get("diff") === "1";
  const openIds = useMemo(() => new Set((sp.get("open") ?? "").split(",").filter(Boolean)), [sp]);
  const years = data.years.includes(data.year) ? data.years : [...data.years, data.year].sort((a, b) => a - b);

  const go = (patch: { year?: number; side?: BudgetSide }) => {
    const q = new URLSearchParams(window.location.search);
    if (patch.year !== undefined) q.set("year", String(patch.year));
    if (patch.side !== undefined) q.set("side", patch.side);
    q.delete("open"); // 과목 id 는 연도·구분마다 다릅니다.
    start(() => router.push(`${pathname}?${q.toString()}`));
  };
  const toggle = (id: string) => {
    const next = new Set(openIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setQuery({ open: [...next].join(",") || null }, "replace");
  };

  const rows = diffOnly ? data.rows.filter((r) => r.diff !== 0) : data.rows;
  const total = data.rows.reduce(
    (t, r) => ({ program: t.program + r.program_total, budget: t.budget + r.account_budget, mismatch: t.mismatch + (r.diff !== 0 ? 1 : 0) }),
    { program: 0, budget: 0, mismatch: 0 },
  );
  const unassignedTotal = data.unassigned.reduce((s, p) => s + p.amount, 0);
  const orgs = new Set(data.rows.map((r) => r.org_unit));
  const provisional = data.rows.some((r) => r.is_provisional);

  return (
    <div className="space-y-4" aria-busy={pending || undefined}>
      <div className="flex flex-wrap items-end gap-3">
        <label className={labelCls}>
          연도
          <select className={`${inputCls} w-32`} value={data.year} disabled={pending} onChange={(e) => go({ year: Number(e.target.value) })}>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}년
              </option>
            ))}
          </select>
        </label>
        <Tabs
          variant="segment"
          ariaLabel="지출/수입"
          value={data.side}
          onChange={(k) => go({ side: k })}
          items={BUDGET_SIDES.map((s) => ({ key: s.value, label: s.label }))}
        />
        <label className="flex items-center gap-2 pb-2 text-sm text-ink-body">
          <input type="checkbox" checked={diffOnly} onChange={(e) => setQuery({ diff: e.target.checked ? "1" : null }, "replace")} />
          차이 있는 과목만
        </label>
      </div>

      <section aria-label="요약" className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Stat label="사업 합계" value={`${won(total.program)}원`} />
        <Stat label="연간 예산" value={`${won(total.budget)}원`} />
        <Stat label="차이(사업 − 예산)" value={`${signed(total.program - total.budget)}원`} warn={total.program !== total.budget} />
        <Stat label="차이 있는 과목" value={`${total.mismatch}개 / ${data.rows.length}개`} warn={total.mismatch > 0} />
      </section>

      {provisional && (
        <p className={noticeWarning}>
          <span className={badgeWarning}>임시</span> 표시 과목은 전년도에서 복사한 임시 과목입니다. 확정 과목이 나오면 사업 예산 줄의 과목을 다시 골라야 합니다.
        </p>
      )}
      {data.unassigned.length > 0 && (
        <details className={noticeWarning}>
          <summary className="cursor-pointer">
            과목을 고르지 않은 {data.side === "expenditure" ? "지출" : "수입"} 줄이 사업 {data.unassigned.length}개에 {won(unassignedTotal)}원 있습니다 — 이 검사에서 빠집니다.
          </summary>
          <ProgramList year={data.year} programs={data.unassigned} />
        </details>
      )}

      {rows.length === 0 ? (
        <p className={`${cardCls} text-center text-sm text-ink-muted`}>
          {data.rows.length === 0 ? `${data.year}년 ${data.side === "expenditure" ? "지출" : "수입"} 과목이 없습니다.` : "차이 있는 과목이 없습니다. 모두 맞습니다."}
        </p>
      ) : (
        <section className="rounded-xl border border-line bg-card shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className={tableHeadCls}>
                  <th className="px-3 py-2 text-left">과목</th>
                  <th className="px-2 py-2 text-right">사업 합계</th>
                  <th className="px-2 py-2 text-right">연간 예산</th>
                  <th className="px-3 py-2 text-right">차이</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <MatchLine key={r.account_id} row={r} year={data.year} open={openIds.has(r.account_id)} onToggle={() => toggle(r.account_id)} showOrg={orgs.size > 1} />
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <p className="text-[11px] text-ink-hint">
        사업 합계 = 이 연도 사업 예산 줄의 현재 금액(확정 뒤 금액 변경 반영) · 연간 예산 = 회계 예산(finance_budgets) 합계 · 차이 = 사업 합계 − 연간 예산.
      </p>
    </div>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="rounded-lg border border-line bg-card px-3 py-2">
      <p className="text-[11px] text-ink-muted">{label}</p>
      <p className={`mt-0.5 text-base font-semibold tabular-nums ${warn ? "text-stamp" : "text-ink"}`}>{value}</p>
    </div>
  );
}

function MatchLine({ row, year, open, onToggle, showOrg }: { row: MatchRow; year: number; open: boolean; onToggle: () => void; showOrg: boolean }) {
  const bad = row.diff !== 0;
  const empty = row.program_total === 0 && row.account_budget === 0;
  return (
    <Fragment>
      <tr className={`${tableRowCls} ${empty ? "text-ink-hint" : ""}`}>
        <td className="px-3 py-2">
          <button
            type="button"
            className="flex items-center gap-1.5 text-left hover:underline disabled:no-underline"
            onClick={onToggle}
            aria-expanded={open}
            disabled={row.programs.length === 0}
          >
            <span className="w-3 text-[10px] text-ink-muted">{row.programs.length > 0 ? (open ? "▼" : "▶") : ""}</span>
            <span className={empty ? "" : "text-ink"}>{row.label || "(이름 없음)"}</span>
            {showOrg && <span className="text-[11px] text-ink-hint">{row.org_unit}</span>}
            {row.is_provisional && <span className={badgeWarning}>임시</span>}
            {row.programs.length > 0 && <span className="text-[11px] text-ink-muted">사업 {row.programs.length}</span>}
          </button>
        </td>
        <td className="px-2 py-2 text-right tabular-nums">{won(row.program_total)}</td>
        <td className="px-2 py-2 text-right tabular-nums">{won(row.account_budget)}</td>
        <td className={`px-3 py-2 text-right font-semibold tabular-nums ${bad ? "text-stamp" : "text-ink-hint"}`}>{bad ? signed(row.diff) : "0"}</td>
      </tr>
      {open && row.programs.length > 0 && (
        <tr className="border-b border-rule/70 bg-surface/50">
          <td colSpan={4} className="px-3 py-2">
            <ProgramList year={year} programs={row.programs} />
          </td>
        </tr>
      )}
    </Fragment>
  );
}

function ProgramList({ year, programs }: { year: number; programs: MatchProgram[] }) {
  return (
    <ul className="mt-1 space-y-1 pl-5">
      {programs.map((p) => (
        <li key={p.programYearId} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
          <Link href={`/business-years?year=${year}&edit=${p.programYearId}&dtab=budget`} className="text-navy hover:underline">
            {p.name}
          </Link>
          <span className="tabular-nums text-ink-body">
            {won(p.amount)}원 <span className="text-[11px] text-ink-muted">({p.lineCount}줄)</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
