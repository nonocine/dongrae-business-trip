"use client";

// 예산집행내역 표 — 세목 × 예산출처 줄, 항 소계, 합계. 월별 칸은 펼쳐 보기. 엑셀 내려받기.
import { useMemo, useState } from "react";
import Link from "next/link";
import { execBalance, execUnpaid, sum, type ExecRow } from "@/lib/financeBudget.shared";
import { btnSecondary, cardCls } from "@/lib/ui";

type Props = { year: number; org: string; orgName: string; side: "expenditure" | "revenue"; rows: ExecRow[]; sources: { id: string; name: string }[] };
const won = (n: number) => n.toLocaleString();

type Group = { hang: string; rows: ExecRow[] };

export default function ExecTable(p: Props) {
  const [fs, setFs] = useState<string>("");
  const [months, setMonths] = useState(false);
  const rev = p.side === "revenue";
  const L = rev
    ? { committed: "결의", spent: "수납(예치)", unpaid: "미수납", balance: "예산 대비 남은" }
    : { committed: "계약", spent: "지출", unpaid: "미지급", balance: "잔액" };

  const rows = useMemo(() => p.rows.filter((r) => !fs || (r.funding_source_id ?? "") === fs), [p.rows, fs]);
  const groups = useMemo(() => {
    const g: Group[] = [];
    for (const r of rows) {
      const hang = `${r.account.gwan_name ?? ""} > ${r.account.hang_name ?? ""}`;
      const last = g[g.length - 1];
      if (last && last.hang === hang) last.rows.push(r);
      else g.push({ hang, rows: [r] });
    }
    return g;
  }, [rows]);
  const tot = totType;
  const all = tot(rows);

  async function excel() {
    const XLSX = await import("xlsx");
    const head = ["관", "항", "목", "세목", "예산출처", "본예산", "현액", L.committed, "결재 중", L.balance, L.spent, L.unpaid, ...Array.from({ length: 12 }, (_, i) => `${i + 1}월 계획`), ...Array.from({ length: 12 }, (_, i) => `${i + 1}월 ${L.spent}`)];
    const body = rows.map((r) => [
      r.account.gwan_name,
      r.account.hang_name,
      r.account.mok_name,
      r.account.semok_name,
      r.funding_name,
      r.original,
      r.budget,
      r.committed,
      r.pending,
      execBalance(r),
      r.spent,
      execUnpaid(r),
      ...r.plan,
      ...r.monthly,
    ]);
    body.push(["합계", "", "", "", "", all.original, all.budget, all.committed, all.pending, all.budget - all.committed, all.spent, all.committed - all.spent, ...all.plan, ...all.monthly]);
    const ws = XLSX.utils.aoa_to_sheet([head, ...body]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, rev ? "세입" : "세출");
    XLSX.writeFile(wb, `예산집행내역_${p.year}_${p.org}_${rev ? "세입" : "세출"}.xlsx`);
  }

  const numCell = "px-2 py-1.5 text-right tabular-nums whitespace-nowrap";
  const Row = ({ r }: { r: ExecRow }) => {
    const bal = execBalance(r);
    return (
      <tr className="border-b border-rule/60 align-top">
        <td className="px-2 py-1.5">
          <div className="text-ink">{r.account.mok_name}</div>
          {r.account.semok_name && !/미지정/.test(r.account.semok_name) && <div className="text-xs text-ink-muted">{r.account.semok_name}</div>}
        </td>
        <td className="px-2 py-1.5 text-xs text-ink-body">{r.funding_name}</td>
        <td className={`${numCell} text-ink-muted`}>{won(r.original)}</td>
        <td className={`${numCell} font-semibold text-stamp`}>{won(r.budget)}</td>
        <td className={numCell}>
          {won(r.committed)}
          {r.pending ? <div className="text-xs text-warning">결재 중 {won(r.pending)}</div> : null}
        </td>
        <td className={`${numCell} font-semibold ${bal < 0 ? "text-stamp" : "text-navy"}`}>{won(bal)}</td>
        <td className={numCell}>{won(r.spent)}</td>
        <td className={`${numCell} ${execUnpaid(r) ? "text-stamp" : "text-ink-muted"}`}>{won(execUnpaid(r))}</td>
        {months &&
          r.monthly.map((m, i) => (
            <td key={i} className={`${numCell} text-xs`}>
              <div className="text-ink-muted">{won(r.plan[i])}</div>
              <div>{won(m)}</div>
              <div className={r.plan[i] - m < 0 ? "text-stamp" : "text-navy"}>{won(r.plan[i] - m)}</div>
            </td>
          ))}
      </tr>
    );
  };
  const TotRow = ({ label, t, strong }: { label: string; t: ReturnType<typeof tot>; strong?: boolean }) => (
    <tr className={strong ? "border-t-2 border-ink bg-navy-soft font-bold" : "bg-warning-soft/60 font-semibold"}>
      <td className="px-2 py-1.5 text-center" colSpan={2}>
        {label}
      </td>
      <td className={numCell}>{won(t.original)}</td>
      <td className={`${numCell} text-stamp`}>{won(t.budget)}</td>
      <td className={numCell}>{won(t.committed)}</td>
      <td className={`${numCell} text-navy`}>{won(t.budget - t.committed)}</td>
      <td className={numCell}>{won(t.spent)}</td>
      <td className={numCell}>{won(t.committed - t.spent)}</td>
      {months &&
        t.monthly.map((m, i) => (
          <td key={i} className={`${numCell} text-xs`}>
            <div className="text-ink-muted">{won(t.plan[i])}</div>
            <div>{won(m)}</div>
          </td>
        ))}
    </tr>
  );

  return (
    <section className={`${cardCls} space-y-3`}>
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={`/finance/budget?year=${p.year}&org=${p.org}`}
          className={`rounded-full border px-3 py-1 text-sm ${!rev ? "border-navy bg-navy text-white" : "border-line"}`}
        >
          세출
        </Link>
        <Link
          href={`/finance/budget?year=${p.year}&org=${p.org}&side=revenue`}
          className={`rounded-full border px-3 py-1 text-sm ${rev ? "border-navy bg-navy text-white" : "border-line"}`}
        >
          세입
        </Link>
        <select className="rounded-lg border border-line bg-card px-2 py-1 text-sm" value={fs} onChange={(e) => setFs(e.target.value)}>
          <option value="">예산출처 전체</option>
          {p.sources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1 text-sm">
          <input type="checkbox" checked={months} onChange={(e) => setMonths(e.target.checked)} /> 월별(계획·{L.spent}·차이) 보기
        </label>
        <button type="button" className={`${btnSecondary} ml-auto`} onClick={excel} disabled={!rows.length}>
          ⬇ 엑셀
        </button>
      </div>
      <p className="text-xs text-ink-muted">
        {p.orgName} · 현액 = 본예산 + 추경 + 수시 변경 · {L.committed} = {rev ? "결재 끝난 수입결의" : "원인행위 결재 끝난 지출결의"} · {L.balance} = 현액 − {L.committed} ·{" "}
        {L.unpaid} = {L.committed} − {L.spent}
      </p>
      {rows.length === 0 ? (
        <p className="text-sm text-ink-muted">
          아직 편성된 예산이 없습니다. 「예산출처·통장」을 등록하고 「본예산·추경」에서 본예산을 만들어 확정하세요.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] text-sm">
            <thead>
              <tr className="border-b border-line bg-surface text-xs text-ink-muted">
                <th className="px-2 py-2 text-left">목 · 세목</th>
                <th className="px-2 py-2 text-left">예산출처</th>
                <th className="px-2 py-2 text-right">본예산</th>
                <th className="px-2 py-2 text-right">현액</th>
                <th className="px-2 py-2 text-right">{L.committed}</th>
                <th className="px-2 py-2 text-right">{L.balance}</th>
                <th className="px-2 py-2 text-right">{L.spent}</th>
                <th className="px-2 py-2 text-right">{L.unpaid}</th>
                {months && Array.from({ length: 12 }, (_, i) => <th key={i} className="px-2 py-2 text-right">{i + 1}월</th>)}
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <GroupRows key={g.hang} g={g} Row={Row} TotRow={TotRow} tot={tot} />
              ))}
              <TotRow label="합계" t={all} strong />
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function GroupRows({
  g,
  Row,
  TotRow,
  tot,
}: {
  g: Group;
  Row: (p: { r: ExecRow }) => React.ReactElement;
  TotRow: (p: { label: string; t: ReturnType<typeof totType>; strong?: boolean }) => React.ReactElement;
  tot: typeof totType;
}) {
  return (
    <>
      <tr>
        <td colSpan={20} className="bg-surface px-2 py-1 text-xs font-semibold text-ink-body">
          {g.hang}
        </td>
      </tr>
      {g.rows.map((r) => (
        <Row key={r.key} r={r} />
      ))}
      <TotRow label={`${g.hang.split(" > ")[1] || g.hang} 소계`} t={tot(g.rows)} />
    </>
  );
}
function totType(rs: ExecRow[]) {
  return {
    original: sum(rs.map((r) => r.original)),
    budget: sum(rs.map((r) => r.budget)),
    committed: sum(rs.map((r) => r.committed)),
    pending: sum(rs.map((r) => r.pending)),
    spent: sum(rs.map((r) => r.spent)),
    plan: Array.from({ length: 12 }, (_, i) => sum(rs.map((r) => r.plan[i]))),
    monthly: Array.from({ length: 12 }, (_, i) => sum(rs.map((r) => r.monthly[i]))),
  };
}
