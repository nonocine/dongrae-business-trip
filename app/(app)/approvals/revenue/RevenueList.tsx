"use client";

// 수입결의 목록 — 예치 대기 탭에서는 여러 건을 골라 예치 확인(통장 입금일).
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { REVENUE_STATUS_LABEL, revResolutionLabel, type RevenueRow } from "@/lib/financeRevenue.shared";
import { btnPrimary, btnSecondary, cardCls, linkCls, noticeError, noticeSuccess, tableHeadCls, tableRowCls } from "@/lib/ui";
import { markDepositedAction } from "./actions";

export default function RevenueList({ rows, tab, canDeposit, resFormat }: { rows: RevenueRow[]; tab: string; canDeposit: boolean; resFormat: string }) {
  const router = useRouter();
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [day, setDay] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const selectable = canDeposit && (tab === "deposit" || tab === "all");
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const selTotal = rows.filter((r) => sel.has(r.id)).reduce((s, r) => s + r.amount, 0);
  const toggle = (id: string) => setSel((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));
  const run = (undo: boolean) =>
    start(async () => {
      setMsg(null);
      const r = await markDepositedAction([...sel], day || null, undo);
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      setMsg({ ok: true, text: undo ? "예치 확인을 취소했습니다." : `${sel.size}건을 예치 완료로 표시했습니다.` });
      setSel(new Set());
      router.refresh();
    });

  if (!rows.length) return <section className={cardCls}><p className="text-sm text-ink-muted">{tab === "deposit" ? "예치를 기다리는 수입결의가 없습니다." : "수입결의가 없습니다."}</p></section>;
  return (
    <section className={`${cardCls} space-y-3`}>
      {msg && <p className={msg.ok ? noticeSuccess : noticeError}>{msg.text}</p>}
      {selectable && sel.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-surface p-2 text-sm">
          <span>
            {sel.size}건 · {selTotal.toLocaleString()}원
          </span>
          <label className="flex items-center gap-1">
            입금일 <input type="date" className="rounded border border-line px-2 py-1" value={day} onChange={(e) => setDay(e.target.value)} />
          </label>
          <button type="button" className={btnPrimary} disabled={pending} onClick={() => run(false)}>
            예치 완료로 표시
          </button>
          {tab === "all" && (
            <button type="button" className={btnSecondary} disabled={pending} onClick={() => run(true)}>
              예치 취소
            </button>
          )}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-sm">
          <thead>
            <tr className={tableHeadCls}>
              {selectable && (
                <th className="w-8 py-2">
                  <input type="checkbox" checked={sel.size === rows.length} onChange={(e) => setSel(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())} />
                </th>
              )}
              <th className="py-2 pr-2">결의 번호</th>
              <th className="py-2 pr-2">적요</th>
              <th className="py-2 pr-2">신청자 · 입금자</th>
              <th className="py-2 pr-2">세입과목 · 예산출처</th>
              <th className="py-2 pr-2 text-right">금액(원)</th>
              <th className="py-2 pr-2">상태</th>
              <th className="py-2 pr-2">{tab === "ledger" ? "접수 · 예치" : "작성"}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={tableRowCls}>
                {selectable && (
                  <td className="py-2">
                    <input type="checkbox" checked={sel.has(r.id)} onChange={() => toggle(r.id)} />
                  </td>
                )}
                <td className="py-2 pr-2 whitespace-nowrap">{revResolutionLabel(r.fiscal_year, r.resolution_no, resFormat) ?? "-"}</td>
                <td className="py-2 pr-2">
                  {r.batch_id ? (
                    <Link href={`/approvals/revenue/${r.batch_id}`} className={linkCls}>
                      {r.summary}
                    </Link>
                  ) : (
                    r.summary
                  )}
                </td>
                <td className="py-2 pr-2 text-ink-body">{[r.applicant_name, r.payer_name].filter(Boolean).join(" · ") || "-"}</td>
                <td className="py-2 pr-2 text-xs text-ink-body">
                  {r.account_label}
                  {r.funding_name && <div className="text-ink-muted">{r.funding_name}</div>}
                </td>
                <td className={`py-2 pr-2 text-right font-semibold ${r.amount < 0 ? "text-stamp" : "text-ink"}`}>{r.amount.toLocaleString()}</td>
                <td className="py-2 pr-2">{REVENUE_STATUS_LABEL[r.status]}</td>
                <td className="py-2 pr-2 whitespace-nowrap text-ink-muted">
                  {tab === "ledger" ? `${r.receipt_recorded_on ?? "-"} · ${r.deposited_on ?? "-"}` : `${r.created_at.slice(0, 10)} ${r.drafter_name ?? ""}`}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-line">
              <td colSpan={selectable ? 5 : 4} className="py-2 pr-2 text-right text-ink-muted">
                {rows.length}건 합계
              </td>
              <td className="py-2 pr-2 text-right font-bold text-ink">{total.toLocaleString()}</td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
