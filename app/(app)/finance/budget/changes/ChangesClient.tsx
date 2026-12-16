"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { BudgetChange } from "@/lib/financeBudget";
import { CHANGE_KIND_LABEL, REQUEST_KINDS, TRANSFER_LEVEL_ORDER, TRANSFER_LEVEL_RULE, transferLevel, type AccountRef, type OrgUnit, type RequestKind, type TransferLevel } from "@/lib/financeBudget.shared";
import { btnPrimary, btnSecondary, cardCls, inputCls, labelCls, noticeError, noticeSuccess, tableHeadCls, tableRowCls } from "@/lib/ui";
import { submitChangeAction } from "../actions";

type Cell = { account_id: string; funding_source_id: string | null; budget: number; available: number };
type Props = { year: number; org: OrgUnit; changes: BudgetChange[]; accounts: AccountRef[]; sources: { id: string; name: string }[]; cells: Cell[]; canEdit: boolean };
type Row = { k: number; account_id: string; funding_source_id: string; delta: number };
const won = (n: number) => n.toLocaleString();
const accLabel = (a: AccountRef | undefined) =>
  a ? `${a.side === "revenue" ? "[세입] " : ""}${[a.hang_name, a.mok_name, a.semok_name && !/미지정/.test(a.semok_name) ? a.semok_name : null].filter(Boolean).join(" > ")}` : "";
const STATUS: Record<string, string> = { pending: "결재 중", applied: "반영", rejected: "반려", withdrawn: "회수", failed: "반영 실패" };
const KIND_HELP: Record<RequestKind, string> = {
  subsidy_change: "보조금·공모사업 교부액이 바뀔 때 — 세입과 세출을 같이 늘리거나 줄입니다.",
  transfer: "과목 사이에 예산을 옮길 때 — 늘리는 금액과 줄이는 금액이 같아야 합니다.",
  reserve: "예비비를 다른 과목으로 쓸 때 — 예비비를 줄이고 쓸 과목을 늘립니다(관장 승인, 운영규정 제22조).",
  correction: "잘못 입력한 금액을 바로잡을 때.",
};

export default function ChangesClient(p: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<RequestKind>("subsidy_change");
  const [reason, setReason] = useState("");
  const [basis, setBasis] = useState("");
  const [rows, setRows] = useState<Row[]>([{ k: 1, account_id: "", funding_source_id: p.sources[0]?.id ?? "", delta: 0 }]);
  const accMap = useMemo(() => new Map(p.accounts.map((a) => [a.id, a])), [p.accounts]);
  const cellOf = (r: Row) => p.cells.find((c) => c.account_id === r.account_id && (c.funding_source_id ?? "") === r.funding_source_id);
  const total = rows.reduce((s, r) => s + (r.delta || 0), 0);
  const level: TransferLevel | null = useMemo(() => {
    if (kind !== "transfer" && kind !== "reserve") return null;
    let lv: TransferLevel | null = null;
    for (const u of rows.filter((r) => r.delta > 0 && accMap.get(r.account_id)))
      for (const d of rows.filter((r) => r.delta < 0 && accMap.get(r.account_id))) {
        const x = transferLevel(accMap.get(u.account_id)!, accMap.get(d.account_id)!);
        if (!lv || TRANSFER_LEVEL_ORDER.indexOf(x) > TRANSFER_LEVEL_ORDER.indexOf(lv)) lv = x;
      }
    return lv;
  }, [rows, kind, accMap]);
  const srcName = (id: string | null) => p.sources.find((s) => s.id === id)?.name ?? "(미지정)";

  const groups = useMemo(() => {
    const m = new Map<string, BudgetChange[]>();
    for (const c of p.changes) {
      const key = c.group_id ?? c.id;
      m.set(key, [...(m.get(key) ?? []), c]);
    }
    return [...m.values()];
  }, [p.changes]);

  const submit = () =>
    start(async () => {
      setMsg(null);
      const r = await submitChangeAction({
        year: p.year,
        org: p.org,
        kind,
        reason,
        basis,
        rows: rows.map((x) => ({ account_id: x.account_id, funding_source_id: x.funding_source_id || null, delta: x.delta })),
      });
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      setMsg({ ok: true, text: "결재에 올렸습니다. 결재가 끝나면 예산에 자동으로 반영됩니다." });
      setOpen(false);
      setReason("");
      setBasis("");
      setRows([{ k: Date.now(), account_id: "", funding_source_id: p.sources[0]?.id ?? "", delta: 0 }]);
      router.refresh();
    });

  return (
    <div className="space-y-4">
      {msg && <p className={msg.ok ? noticeSuccess : noticeError}>{msg.text}</p>}
      {p.canEdit && (
        <section className={`${cardCls} space-y-3`}>
          {!open ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-ink-body">교부액 변경·전용·예비비 사용·정정은 결재를 받아 반영합니다. 추경(차수)은 「본예산·추경」에서 합니다.</p>
              <button type="button" className={btnPrimary} onClick={() => setOpen(true)}>
                ＋ 예산 변경 요청
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-1.5">
                {REQUEST_KINDS.map((x) => (
                  <button key={x} type="button" onClick={() => setKind(x)} className={`rounded-full border px-3 py-1 text-sm ${kind === x ? "border-navy bg-navy text-white" : "border-line"}`}>
                    {CHANGE_KIND_LABEL[x]}
                  </button>
                ))}
              </div>
              <p className="text-xs text-ink-muted">{KIND_HELP[kind]}</p>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-sm">
                  <thead>
                    <tr className="text-left text-xs text-ink-muted">
                      <th className="py-1 pr-1">과목</th>
                      <th className="py-1 pr-1">예산출처</th>
                      <th className="py-1 pr-1 text-right">현액 · 잔액</th>
                      <th className="w-40 py-1 pr-1">증감(줄이면 −)</th>
                      <th className="w-8" />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const c = cellOf(r);
                      return (
                        <tr key={r.k}>
                          <td className="py-1 pr-1">
                            <select className={inputCls} value={r.account_id} onChange={(e) => setRows((rs) => rs.map((x) => (x.k === r.k ? { ...x, account_id: e.target.value } : x)))}>
                              <option value="">— 과목 —</option>
                              {p.accounts.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {accLabel(a)}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-1 pr-1">
                            <select className={inputCls} value={r.funding_source_id} onChange={(e) => setRows((rs) => rs.map((x) => (x.k === r.k ? { ...x, funding_source_id: e.target.value } : x)))}>
                              {p.sources.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-1 pr-1 text-right text-xs tabular-nums">{c ? `${won(c.budget)} · 잔액 ${won(c.available)}` : r.account_id ? "예산 없음" : ""}</td>
                          <td className="py-1 pr-1">
                            <input className={`${inputCls} text-right`} type="number" value={r.delta} onChange={(e) => setRows((rs) => rs.map((x) => (x.k === r.k ? { ...x, delta: Math.trunc(Number(e.target.value) || 0) } : x)))} />
                          </td>
                          <td>
                            {rows.length > 1 && (
                              <button type="button" className="text-stamp" onClick={() => setRows((rs) => rs.filter((x) => x.k !== r.k))} aria-label="줄 빼기">
                                ✕
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button type="button" className={btnSecondary} onClick={() => setRows((rs) => [...rs, { k: Date.now(), account_id: "", funding_source_id: p.sources[0]?.id ?? "", delta: 0 }])}>
                  ＋ 줄 더하기
                </button>
                <p className={`text-sm ${(kind === "transfer" || kind === "reserve") && total !== 0 ? "text-stamp" : "text-ink-body"}`}>증감 합계 {won(total)}원</p>
              </div>
              {level && <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">{TRANSFER_LEVEL_RULE[level]}</p>}
              <label className="block space-y-1">
                <span className={labelCls}>사유</span>
                <textarea className={`${inputCls} min-h-16`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="예) 2027년 통합방과후학교사업 교부결정액 변경(80,000,000 → 100,000,000)" />
              </label>
              <label className="block space-y-1">
                <span className={labelCls}>근거(교부결정 공문 번호 · 이사회 의결일 · 승인 문서 등)</span>
                <input className={inputCls} value={basis} onChange={(e) => setBasis(e.target.value)} />
              </label>
              <div className="flex gap-2">
                <button type="button" className={btnPrimary} disabled={pending} onClick={() => confirm("예산 변경을 결재에 올릴까요?") && submit()}>
                  결재 올리기
                </button>
                <button type="button" className={btnSecondary} onClick={() => setOpen(false)}>
                  닫기
                </button>
              </div>
            </>
          )}
        </section>
      )}

      <section className={`${cardCls} space-y-2`}>
        <h3 className="text-base font-bold text-ink">변경 기록</h3>
        {groups.length === 0 ? (
          <p className="text-sm text-ink-muted">아직 없습니다.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className={tableHeadCls}>
                <th className="py-2 pr-2">날짜</th>
                <th className="py-2 pr-2">종류</th>
                <th className="py-2 pr-2">과목 · 예산출처</th>
                <th className="py-2 pr-2 text-right">변경 전 → 후</th>
                <th className="py-2 pr-2">사유</th>
                <th className="py-2">상태</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) =>
                g.map((c, i) => (
                  <tr key={c.id} className={tableRowCls}>
                    {i === 0 && (
                      <td className="py-2 pr-2 align-top whitespace-nowrap" rowSpan={g.length}>
                        {(c.applied_at ?? c.changed_at).slice(0, 10)}
                        <div className="text-xs text-ink-muted">{c.changed_by_name ?? ""}</div>
                      </td>
                    )}
                    {i === 0 && (
                      <td className="py-2 pr-2 align-top" rowSpan={g.length}>
                        {CHANGE_KIND_LABEL[c.kind] ?? c.kind}
                      </td>
                    )}
                    <td className="py-2 pr-2">
                      {c.account_label}
                      <div className="text-xs text-ink-muted">{c.funding_name || srcName(null)}</div>
                    </td>
                    <td className="py-2 pr-2 text-right tabular-nums whitespace-nowrap">
                      {won(c.before_amount)} → {won(c.after_amount)}
                      <div className={`text-xs ${c.delta >= 0 ? "text-navy" : "text-stamp"}`}>{c.delta >= 0 ? "+" : ""}{won(c.delta)}</div>
                    </td>
                    {i === 0 && (
                      <td className="py-2 pr-2 align-top text-xs text-ink-body" rowSpan={g.length}>
                        {c.reason}
                        {c.approval_document_id && (
                          <div>
                            <Link href={`/approvals/${c.approval_document_id}`} className="text-navy hover:underline">
                              결재 문서
                            </Link>
                          </div>
                        )}
                      </td>
                    )}
                    <td className="py-2 text-xs">
                      {STATUS[c.status] ?? c.status}
                      {c.fail_note && <div className="text-stamp">{c.fail_note}</div>}
                    </td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
