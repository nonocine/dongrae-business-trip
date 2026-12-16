"use client";

// 본예산·추경 편성 — 세목 × 예산출처 줄마다 금액·월별 계획. 세입=세출, 예산출처별 세입=세출 맞춤 표시. 기정액 ↔ 추경액 비교.
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { BudgetVersion, VersionLine } from "@/lib/financeBudget";
import { VERSION_STATUS_LABEL, orgLabel, sum, zeros12, type AccountRef } from "@/lib/financeBudget.shared";
import { btnDanger, btnPrimary, btnSecondary, cardCls, inputCls, labelCls, noticeError, noticeSuccess, noticeWarning } from "@/lib/ui";
import { confirmVersionAction, deleteVersionAction, saveVersionLinesAction, setBoardDateAction, submitVersionAction } from "../../actions";

type Cmp = { label: string; funding: string; before: number; after: number; side: string };
type Props = {
  version: BudgetVersion;
  lines: VersionLine[];
  accounts: AccountRef[];
  sources: { id: string; name: string }[];
  current: VersionLine[];
  compare: Cmp[];
  canEdit: boolean;
};
type Line = VersionLine & { _k: string; open?: boolean };
let seq = 0;
const k = () => `l${++seq}`;
const won = (n: number) => n.toLocaleString();
const accLabel = (a: AccountRef | undefined) =>
  a ? [a.hang_name, a.mok_name, a.semok_name && !/미지정/.test(a.semok_name) ? a.semok_name : null].filter(Boolean).join(" > ") : "(과목 없음)";

export default function VersionEditor(p: Props) {
  const router = useRouter();
  const v = p.version;
  const editable = p.canEdit && (v.status === "draft" || v.status === "rejected");
  const [side, setSide] = useState<"expenditure" | "revenue">("expenditure");
  const [lines, setLines] = useState<Line[]>(p.lines.map((l) => ({ ...l, _k: k() })));
  const [memo, setMemo] = useState(v.memo ?? "");
  const [board, setBoard] = useState(v.board_approved_on ?? "");
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err" | "warn"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [addAcc, setAddAcc] = useState("");
  const [addSrc, setAddSrc] = useState(p.sources[0]?.id ?? "");

  const accMap = useMemo(() => new Map(p.accounts.map((a) => [a.id, a])), [p.accounts]);
  const srcName = (id: string | null) => p.sources.find((s) => s.id === id)?.name ?? "(미지정)";
  const curMap = useMemo(() => new Map(p.current.map((c) => [`${c.account_id}|${c.funding_source_id ?? ""}`, c.amount])), [p.current]);
  const order = useMemo(() => new Map(p.accounts.map((a, i) => [a.id, i])), [p.accounts]);
  const shown = lines
    .filter((l) => accMap.get(l.account_id)?.side === side)
    .sort((a, b) => (order.get(a.account_id)! - order.get(b.account_id)!) || srcName(a.funding_source_id).localeCompare(srcName(b.funding_source_id), "ko"));

  const totalOf = (s: "expenditure" | "revenue") => sum(lines.filter((l) => accMap.get(l.account_id)?.side === s).map((l) => l.amount));
  const totRev = totalOf("revenue");
  const totExp = totalOf("expenditure");
  const bySource = useMemo(() => {
    const m = new Map<string, { rev: number; exp: number }>();
    for (const l of lines) {
      const sd = accMap.get(l.account_id)?.side;
      const key = l.funding_source_id ?? "";
      const x = m.get(key) ?? { rev: 0, exp: 0 };
      if (sd === "revenue") x.rev += l.amount;
      else x.exp += l.amount;
      m.set(key, x);
    }
    return [...m.entries()];
  }, [lines, accMap]);

  const patch = (key: string, f: (l: Line) => Line) => {
    setLines((ls) => ls.map((l) => (l._k === key ? f(l) : l)));
    setDirty(true);
  };
  const add = () => {
    if (!addAcc) return;
    if (lines.some((l) => l.account_id === addAcc && (l.funding_source_id ?? "") === addSrc)) return setMsg({ tone: "err", text: "같은 과목·예산출처 줄이 이미 있습니다." });
    setLines((ls) => [...ls, { _k: k(), account_id: addAcc, funding_source_id: addSrc || null, amount: 0, monthly_plan: zeros12(), memo: null, open: false }]);
    setAddAcc("");
    setDirty(true);
  };
  const spread = (l: Line): number[] => {
    const base = Math.floor(l.amount / 12 / 10) * 10;
    const plan = Array.from({ length: 12 }, () => base);
    plan[11] += l.amount - base * 12;
    return plan;
  };

  const act = (fn: () => Promise<{ ok: true } | { ok: false; message: string }>, ok: string, after?: () => void) =>
    start(async () => {
      setMsg(null);
      const r = await fn();
      if (!r.ok) return setMsg({ tone: "err", text: r.message });
      setMsg({ tone: "ok", text: ok });
      after?.();
      router.refresh();
    });
  const save = () =>
    act(
      () => saveVersionLinesAction(v.id, lines.map(({ account_id, funding_source_id, amount, monthly_plan, memo: m }) => ({ account_id, funding_source_id, amount, monthly_plan, memo: m })), memo),
      "저장했습니다.",
      () => setDirty(false),
    );

  const planMismatch = shown.filter((l) => sum(l.monthly_plan) !== 0 && sum(l.monthly_plan) !== l.amount).length;
  const accountsForSide = p.accounts.filter((a) => a.side === side);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs font-semibold tracking-wide text-navy">회계 · 예산 · {orgLabel(v.org_unit)}</p>
          <h2 className="mt-0.5 text-2xl font-bold text-ink">{v.name}</h2>
          <p className="mt-1 text-sm text-ink-muted">
            {VERSION_STATUS_LABEL[v.status] ?? v.status}
            {v.confirmed_at ? ` · ${v.confirmed_at.slice(0, 10)} 확정(${v.confirmed_by ?? ""})` : ""}
          </p>
        </div>
        {v.approval_document_id && (
          <Link href={`/approvals/${v.approval_document_id}`} className={btnSecondary}>
            결재 문서
          </Link>
        )}
      </div>
      {msg && <p className={msg.tone === "ok" ? noticeSuccess : msg.tone === "warn" ? noticeWarning : noticeError}>{msg.text}</p>}

      <section className={`${cardCls} grid gap-3 md:grid-cols-4`}>
        <div>
          <p className={labelCls}>세입 합계</p>
          <p className="text-lg font-bold text-ink">{won(totRev)}원</p>
        </div>
        <div>
          <p className={labelCls}>세출 합계</p>
          <p className="text-lg font-bold text-ink">{won(totExp)}원</p>
        </div>
        <div>
          <p className={labelCls}>세입 − 세출</p>
          <p className={`text-lg font-bold ${totRev - totExp === 0 ? "text-success" : "text-stamp"}`}>{won(totRev - totExp)}원</p>
        </div>
        <div className="text-xs text-ink-muted">세입과 세출은 같아야 합니다(운영규정 제9조: 모든 수입은 세입, 모든 지출은 세출).</div>
        {bySource.length > 0 && (
          <div className="md:col-span-4">
            <p className={labelCls}>예산출처별 세입 · 세출 (보조금은 받는 만큼만 씁니다)</p>
            <div className="mt-1 flex flex-wrap gap-2 text-xs">
              {bySource.map(([id, x]) => (
                <span key={id} className={`rounded-full border px-2 py-0.5 ${x.rev === x.exp ? "border-line" : "border-stamp text-stamp"}`}>
                  {srcName(id || null)}: 세입 {won(x.rev)} / 세출 {won(x.exp)}
                  {x.rev !== x.exp ? ` (차이 ${won(x.rev - x.exp)})` : ""}
                </span>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className={`${cardCls} space-y-3`}>
        <div className="flex flex-wrap items-center gap-2">
          {(["expenditure", "revenue"] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSide(s)}
              className={`rounded-full border px-3 py-1 text-sm ${side === s ? "border-navy bg-navy text-white" : "border-line"}`}
            >
              {s === "expenditure" ? "세출" : "세입"}
            </button>
          ))}
          {planMismatch > 0 && <span className="text-xs text-warning">월별 계획 합계가 금액과 다른 줄 {planMismatch}개</span>}
        </div>
        {editable && (
          <div className="flex flex-wrap items-end gap-2 rounded-lg border border-line p-2">
            <label className="min-w-[280px] flex-1 space-y-1">
              <span className={labelCls}>과목</span>
              <select className={inputCls} value={addAcc} onChange={(e) => setAddAcc(e.target.value)}>
                <option value="">— 과목 고르기 —</option>
                {accountsForSide.map((a) => (
                  <option key={a.id} value={a.id}>
                    {accLabel(a)}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-[220px] space-y-1">
              <span className={labelCls}>예산출처</span>
              <select className={inputCls} value={addSrc} onChange={(e) => setAddSrc(e.target.value)}>
                {p.sources.length === 0 && <option value="">(예산출처를 먼저 등록하세요)</option>}
                {p.sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className={btnSecondary} onClick={add} disabled={!addAcc}>
              ＋ 줄 더하기
            </button>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="border-b border-line bg-surface text-xs text-ink-muted">
                <th className="px-2 py-2 text-left">과목</th>
                <th className="px-2 py-2 text-left">예산출처</th>
                {v.kind === "supplementary" && <th className="px-2 py-2 text-right">기정액</th>}
                <th className="px-2 py-2 text-right">{v.kind === "supplementary" ? "추경액" : "예산액"}</th>
                {v.kind === "supplementary" && <th className="px-2 py-2 text-right">증감</th>}
                <th className="px-2 py-2 text-left">산출 근거·메모</th>
                <th className="px-2 py-2">월별</th>
                {editable && <th />}
              </tr>
            </thead>
            <tbody>
              {shown.map((l) => {
                const before = curMap.get(`${l.account_id}|${l.funding_source_id ?? ""}`) ?? 0;
                const planSum = sum(l.monthly_plan);
                return (
                  <FragmentRow key={l._k}>
                    <tr className="border-b border-rule/60">
                      <td className="px-2 py-1.5">{accLabel(accMap.get(l.account_id))}</td>
                      <td className="px-2 py-1.5 text-xs">{srcName(l.funding_source_id)}</td>
                      {v.kind === "supplementary" && <td className="px-2 py-1.5 text-right tabular-nums text-ink-muted">{won(before)}</td>}
                      <td className="px-2 py-1.5 text-right">
                        {editable ? (
                          <input
                            className={`${inputCls} w-36 text-right`}
                            type="number"
                            value={l.amount}
                            onChange={(e) => patch(l._k, (x) => ({ ...x, amount: Math.max(0, Math.trunc(Number(e.target.value) || 0)) }))}
                          />
                        ) : (
                          <span className="tabular-nums">{won(l.amount)}</span>
                        )}
                      </td>
                      {v.kind === "supplementary" && (
                        <td className={`px-2 py-1.5 text-right tabular-nums ${l.amount - before > 0 ? "text-navy" : l.amount - before < 0 ? "text-stamp" : "text-ink-muted"}`}>{won(l.amount - before)}</td>
                      )}
                      <td className="px-2 py-1.5">
                        {editable ? (
                          <input className={inputCls} value={l.memo ?? ""} onChange={(e) => patch(l._k, (x) => ({ ...x, memo: e.target.value }))} />
                        ) : (
                          <span className="text-xs text-ink-body">{l.memo}</span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-center">
                        <button type="button" className="text-xs text-navy hover:underline" onClick={() => setLines((ls) => ls.map((x) => (x._k === l._k ? { ...x, open: !x.open } : x)))}>
                          {planSum === 0 ? "계획 없음" : planSum === l.amount ? "✓ 계획" : "⚠ 합계 다름"}
                        </button>
                      </td>
                      {editable && (
                        <td className="px-2">
                          <button
                            type="button"
                            className="text-stamp"
                            aria-label="줄 빼기"
                            onClick={() => {
                              setLines((ls) => ls.filter((x) => x._k !== l._k));
                              setDirty(true);
                            }}
                          >
                            ✕
                          </button>
                        </td>
                      )}
                    </tr>
                    {l.open && (
                      <tr className="border-b border-rule/60 bg-surface/50">
                        <td colSpan={8} className="px-2 py-2">
                          <div className="grid grid-cols-6 gap-1 md:grid-cols-12">
                            {l.monthly_plan.map((m, i) => (
                              <label key={i} className="space-y-0.5">
                                <span className="text-[11px] text-ink-muted">{i + 1}월</span>
                                <input
                                  className={`${inputCls} px-1 text-right text-xs`}
                                  type="number"
                                  value={m}
                                  readOnly={!editable}
                                  onChange={(e) =>
                                    patch(l._k, (x) => {
                                      const plan = [...x.monthly_plan];
                                      plan[i] = Math.trunc(Number(e.target.value) || 0);
                                      return { ...x, monthly_plan: plan };
                                    })
                                  }
                                />
                              </label>
                            ))}
                          </div>
                          <div className="mt-1 flex items-center gap-3 text-xs">
                            <span>계획 합계 {won(planSum)}원</span>
                            {editable && (
                              <button type="button" className="text-navy hover:underline" onClick={() => patch(l._k, (x) => ({ ...x, monthly_plan: spread(x) }))}>
                                12달 똑같이 나누기
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </FragmentRow>
                );
              })}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-3 text-ink-muted">
                    {side === "expenditure" ? "세출" : "세입"} 줄이 없습니다.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <label className="block space-y-1">
          <span className={labelCls}>편성 사유(결재 문서에 들어감)</span>
          <textarea className={`${inputCls} min-h-16`} value={memo} readOnly={!editable} onChange={(e) => (setMemo(e.target.value), setDirty(true))} />
        </label>
        {editable && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnSecondary} disabled={pending} onClick={save}>
              저장{dirty ? " *" : ""}
            </button>
            <button
              type="button"
              className={btnPrimary}
              disabled={pending || dirty}
              title={dirty ? "먼저 저장하세요" : ""}
              onClick={() => confirm("이 예산안을 결재에 올릴까요?") && act(() => submitVersionAction(v.id), "결재에 올렸습니다.")}
            >
              결재 올리기
            </button>
            <button
              type="button"
              className={btnDanger}
              disabled={pending}
              onClick={() =>
                confirm("이 예산안을 지울까요?") &&
                start(async () => {
                  const r = await deleteVersionAction(v.id);
                  if (!r.ok) return setMsg({ tone: "err", text: r.message });
                  router.replace(`/finance/budget/plan?year=${v.year}&org=${v.org_unit}`);
                })
              }
            >
              지우기
            </button>
          </div>
        )}
      </section>

      {v.status === "approved" && p.canEdit && (
        <section className={`${cardCls} space-y-2`}>
          <p className="text-sm text-ink-body">결재가 끝났습니다. {v.kind === "supplementary" ? "이사회 승인일을 적고 " : ""}「확정」을 누르면 예산에 반영됩니다. 확정한 뒤에는 되돌릴 수 없습니다(바꾸려면 다음 추경).</p>
          <div className="flex flex-wrap items-end gap-2">
            {v.kind === "supplementary" && (
              <label className="space-y-1">
                <span className={labelCls}>이사회 승인일</span>
                <input className={inputCls} type="date" value={board} onChange={(e) => setBoard(e.target.value)} />
              </label>
            )}
            {v.kind === "supplementary" && (
              <button type="button" className={btnSecondary} disabled={pending} onClick={() => act(() => setBoardDateAction(v.id, board || null), "승인일을 저장했습니다.")}>
                승인일 저장
              </button>
            )}
            <button type="button" className={btnPrimary} disabled={pending} onClick={() => confirm(`${v.name}을(를) 확정해서 예산에 반영할까요?`) && act(() => confirmVersionAction(v.id), "확정했습니다. 예산에 반영되었습니다.")}>
              확정
            </button>
          </div>
        </section>
      )}

      {p.compare.length > 0 && (
        <section className={`${cardCls} space-y-2`}>
          <h3 className="text-base font-bold text-ink">{v.kind === "supplementary" ? "기정액 ↔ 추경액 비교(저장된 내용 기준)" : "편성 내용(저장된 내용 기준)"}</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-sm">
              <thead>
                <tr className="border-b border-line text-xs text-ink-muted">
                  <th className="px-2 py-1 text-left">과목</th>
                  <th className="px-2 py-1 text-left">예산출처</th>
                  {v.kind === "supplementary" && <th className="px-2 py-1 text-right">기정액</th>}
                  <th className="px-2 py-1 text-right">{v.kind === "supplementary" ? "추경액" : "예산액"}</th>
                  {v.kind === "supplementary" && <th className="px-2 py-1 text-right">증감</th>}
                </tr>
              </thead>
              <tbody>
                {p.compare
                  .filter((c) => v.kind === "original" || c.before !== c.after)
                  .map((c, i) => (
                    <tr key={i} className="border-b border-rule/60">
                      <td className="px-2 py-1">{c.label}</td>
                      <td className="px-2 py-1 text-xs">{c.funding}</td>
                      {v.kind === "supplementary" && <td className="px-2 py-1 text-right tabular-nums">{won(c.before)}</td>}
                      <td className="px-2 py-1 text-right tabular-nums">{won(c.after)}</td>
                      {v.kind === "supplementary" && <td className={`px-2 py-1 text-right tabular-nums ${c.after - c.before >= 0 ? "text-navy" : "text-stamp"}`}>{won(c.after - c.before)}</td>}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          {v.kind === "supplementary" && <p className="text-xs text-ink-muted">바뀐 칸만 보입니다. 결재 문서에는 전체 표가 들어갑니다.</p>}
        </section>
      )}
    </div>
  );
}

function FragmentRow({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
