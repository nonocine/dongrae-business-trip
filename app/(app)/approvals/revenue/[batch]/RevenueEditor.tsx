"use client";

// 수입결의 작성 — 공통(회계·세입과목·예산출처·통장·사업) + 건별 줄(신청자·입금자·적요·금액·비고). 엑셀에서 붙여넣기.
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import PrintPreviewButton from "@/app/components/PrintPreviewButton";
import { REVENUE_STATUS_LABEL, parsePastedRows, revResolutionLabel, type RevenueLineInput, type RevenueRow } from "@/lib/financeRevenue.shared";
import { amountKorean } from "@/lib/financeExpense.shared";
import type { OrgCode } from "@/lib/financeSettings.shared";
import { btnDanger, btnPrimary, btnSecondary, cardCls, inputCls, labelCls, noticeError, noticeSuccess, noticeWarning } from "@/lib/ui";
import { deleteBatchAction, saveBatchAction, submitBatchAction, withdrawBatchAction } from "../actions";

type Opt = { id: string; org_unit: string; label: string };
type Props = {
  batchId: string | null;
  rows: RevenueRow[];
  year: number;
  meId: string;
  defaultOrg: OrgCode;
  units: { code: OrgCode; name: string }[];
  resFormat: string;
  approverLine: { id: string; label: string }[];
  accounts: Opt[];
  programs: { id: string; name: string }[];
  fundingSources: { id: string; org_unit: string; name: string; bank_account_id: string | null }[];
  bankAccounts: Opt[];
};
type Line = RevenueLineInput & { k: number };
let seq = 0;
const blank = (): Line => ({ k: ++seq, id: null, applicant_name: "", payer_name: "", summary: "", amount: 0, note: "" });

export default function RevenueEditor(p: Props) {
  const router = useRouter();
  const f = p.rows[0];
  const editable = !f || (p.rows.every((r) => r.drafter_driver_id === p.meId) && p.rows.every((r) => r.status === "draft" || r.status === "rejected"));
  const [org, setOrg] = useState<OrgCode>(f?.org_unit ?? p.defaultOrg);
  const [accountId, setAccountId] = useState(f?.account_id ?? "");
  const [fundingId, setFundingId] = useState(f?.funding_source_id ?? "");
  const [bankId, setBankId] = useState(f?.bank_account_id ?? "");
  const [programId, setProgramId] = useState(f?.business_program_id ?? "");
  const [electronic, setElectronic] = useState(f?.is_electronic ?? true);
  const [lines, setLines] = useState<Line[]>(
    p.rows.length
      ? p.rows.map((r) => ({ k: ++seq, id: r.id, applicant_name: r.applicant_name ?? "", payer_name: r.payer_name ?? "", summary: r.summary, amount: r.amount, note: r.note ?? "" }))
      : [blank()],
  );
  const [paste, setPaste] = useState("");
  const [showPaste, setShowPaste] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err" | "warn"; text: string } | null>(null);
  const [pending, start] = useTransition();

  const accs = useMemo(() => p.accounts.filter((a) => a.org_unit === org), [p.accounts, org]);
  const srcs = useMemo(() => p.fundingSources.filter((s) => s.org_unit === org), [p.fundingSources, org]);
  const banks = useMemo(() => p.bankAccounts.filter((b) => b.org_unit === org), [p.bankAccounts, org]);
  const total = lines.reduce((s, l) => s + (Math.trunc(Number(l.amount)) || 0), 0);
  const status = f?.status;
  const docId = p.rows.find((r) => r.revenue_document_id)?.revenue_document_id ?? null;
  const ro = !editable;

  const setLine = (k: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.k === k ? { ...l, ...patch } : l)));
  const input = () => ({
    batch_id: p.batchId,
    org_unit: org,
    fiscal_year: p.year,
    account_id: accountId,
    funding_source_id: fundingId || null,
    bank_account_id: bankId || null,
    business_program_id: programId || null,
    is_electronic: electronic,
    lines: lines.map(({ id, applicant_name, payer_name, summary, amount, note }) => ({ id, applicant_name, payer_name, summary, amount, note })),
  });
  const save = (then?: (batchId: string) => Promise<void>) =>
    start(async () => {
      setMsg(null);
      const r = await saveBatchAction(input());
      if (!r.ok) return setMsg({ tone: "err", text: r.message });
      if (then) return then(r.batchId);
      setMsg({ tone: "ok", text: "저장했습니다." });
      if (!p.batchId) router.replace(`/approvals/revenue/${r.batchId}`);
      else router.refresh();
    });
  const submit = () => {
    if (!confirm(`수입결의 ${lines.length}건(${total.toLocaleString()}원)을 결재에 올릴까요?\n결재선: ${p.approverLine.map((a) => a.label).join(" → ") || "(기본)"}`)) return;
    save(async (batchId) => {
      const r = await submitBatchAction(batchId, p.approverLine.map((a) => a.id));
      if (!r.ok) {
        setMsg({ tone: "err", text: r.message });
        if (!p.batchId) router.replace(`/approvals/revenue/${batchId}`);
        return;
      }
      setMsg({ tone: "ok", text: "결재에 올렸습니다." });
      if (!p.batchId) router.replace(`/approvals/revenue/${batchId}`);
      else router.refresh();
    });
  };
  const addPasted = () => {
    const rows = parsePastedRows(paste);
    if (!rows.length) return setMsg({ tone: "warn", text: "붙여넣은 내용에서 금액이 있는 줄을 찾지 못했습니다. 순서: 신청자 · 입금자 · 적요 · 금액 · 비고" });
    setLines((ls) => [...ls.filter((l) => l.amount || l.summary || l.applicant_name), ...rows.map((r) => ({ ...r, k: ++seq }))]);
    setPaste("");
    setShowPaste(false);
    setMsg({ tone: "ok", text: `${rows.length}줄을 더했습니다. 확인한 뒤 저장하세요.` });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs font-semibold tracking-wide text-navy">결재·문서 · 수입결의서</p>
          <h2 className="mt-0.5 text-2xl font-bold text-ink">{f ? `${f.summary}${p.rows.length > 1 ? ` 외 ${p.rows.length - 1}건` : ""}` : "새 수입결의"}</h2>
          {f && (
            <p className="mt-1 text-sm text-ink-muted">
              {REVENUE_STATUS_LABEL[status!]} · 작성 {f.drafter_name ?? ""}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {p.batchId && (
            <PrintPreviewButton href={`/finance-print/revenue/${p.batchId}`} className={btnSecondary} />
          )}
          {docId && (
            <Link href={`/approvals/${docId}`} className={btnSecondary}>
              결재 문서
            </Link>
          )}
        </div>
      </div>
      {msg && <p className={msg.tone === "ok" ? noticeSuccess : msg.tone === "warn" ? noticeWarning : noticeError}>{msg.text}</p>}
      {status === "rejected" && editable && <p className={noticeWarning}>반려되었습니다. 결재 문서의 의견을 보고 고친 뒤 다시 올리세요.</p>}

      <section className={`${cardCls} grid gap-3 md:grid-cols-4`}>
        <label className="space-y-1">
          <span className={labelCls}>회계</span>
          <select className={inputCls} value={org} disabled={ro} onChange={(e) => (setOrg(e.target.value as OrgCode), setAccountId(""), setFundingId(""), setBankId(""))}>
            {p.units.map((u) => (
              <option key={u.code} value={u.code}>
                {u.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 md:col-span-3">
          <span className={labelCls}>세입과목</span>
          <select className={inputCls} value={accountId} disabled={ro} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">— 고르세요 —</option>
            {accs.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        {srcs.length > 0 && (
          <label className="space-y-1 md:col-span-2">
            <span className={labelCls}>예산출처(재원)</span>
            <select
              className={inputCls}
              value={fundingId}
              disabled={ro}
              onChange={(e) => {
                setFundingId(e.target.value);
                const s = srcs.find((x) => x.id === e.target.value);
                if (s?.bank_account_id) setBankId(s.bank_account_id);
              }}
            >
              <option value="">— 고르세요 —</option>
              {srcs.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {banks.length > 0 && (
          <label className="space-y-1 md:col-span-2">
            <span className={labelCls}>입금 통장</span>
            <select className={inputCls} value={bankId} disabled={ro} onChange={(e) => setBankId(e.target.value)}>
              <option value="">— 예산출처의 통장 —</option>
              {banks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="space-y-1 md:col-span-2">
          <span className={labelCls}>사업(선택)</span>
          <select className={inputCls} value={programId} disabled={ro} onChange={(e) => setProgramId(e.target.value)}>
            <option value="">— 없음 —</option>
            {p.programs.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={electronic} disabled={ro} onChange={(e) => setElectronic(e.target.checked)} /> 전자(계좌이체·카드)
        </label>
      </section>

      <section className={`${cardCls} space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className={labelCls}>수입 명세 — 한 줄이 결의 1건입니다(건마다 번호). 환불·반납은 금액을 −로.</p>
          {!ro && (
            <button type="button" className={btnSecondary} onClick={() => setShowPaste((v) => !v)}>
              엑셀에서 붙여넣기
            </button>
          )}
        </div>
        {showPaste && (
          <div className="space-y-2 rounded-lg border border-line p-2">
            <p className="text-xs text-ink-muted">엑셀에서 「신청자 · 입금자 · 적요 · 금액 · 비고」 순서의 칸을 복사해 붙여넣으세요. 머리줄은 자동으로 건너뜁니다.</p>
            <textarea className={`${inputCls} min-h-28 font-mono text-xs`} value={paste} onChange={(e) => setPaste(e.target.value)} />
            <button type="button" className={btnPrimary} onClick={addPasted}>
              줄로 더하기
            </button>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-muted">
                <th className="w-8 py-1">#</th>
                <th className="py-1 pr-1">신청자</th>
                <th className="py-1 pr-1">입금자</th>
                <th className="py-1 pr-1">적요(강좌명 등)</th>
                <th className="w-36 py-1 pr-1">금액</th>
                <th className="py-1 pr-1">비고</th>
                {f && <th className="py-1 pr-1">결의 번호</th>}
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const row = p.rows.find((r) => r.id === l.id);
                return (
                  <tr key={l.k}>
                    <td className="py-1 text-xs text-ink-muted">{i + 1}</td>
                    <td className="py-1 pr-1">
                      <input className={inputCls} value={l.applicant_name} readOnly={ro} onChange={(e) => setLine(l.k, { applicant_name: e.target.value })} />
                    </td>
                    <td className="py-1 pr-1">
                      <input className={inputCls} value={l.payer_name} readOnly={ro} onChange={(e) => setLine(l.k, { payer_name: e.target.value })} />
                    </td>
                    <td className="py-1 pr-1">
                      <input className={inputCls} value={l.summary} readOnly={ro} onChange={(e) => setLine(l.k, { summary: e.target.value })} placeholder="예) 12월 바이올린 연습부" />
                    </td>
                    <td className="py-1 pr-1">
                      <input className={`${inputCls} text-right`} type="number" value={l.amount} readOnly={ro} onChange={(e) => setLine(l.k, { amount: Math.trunc(Number(e.target.value) || 0) })} />
                    </td>
                    <td className="py-1 pr-1">
                      <input className={inputCls} value={l.note} readOnly={ro} onChange={(e) => setLine(l.k, { note: e.target.value })} />
                    </td>
                    {f && (
                      <td className="py-1 pr-1 text-xs whitespace-nowrap">
                        {row ? (revResolutionLabel(row.fiscal_year, row.resolution_no, p.resFormat) ?? REVENUE_STATUS_LABEL[row.status]) : "새 줄"}
                        {row?.deposited_on && <div className="text-success">예치 {row.deposited_on}</div>}
                      </td>
                    )}
                    <td>
                      {!ro && lines.length > 1 && (
                        <button type="button" className="text-stamp" aria-label="줄 빼기" onClick={() => setLines((ls) => ls.filter((x) => x.k !== l.k))}>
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
          {!ro ? (
            <button type="button" className={btnSecondary} onClick={() => setLines((ls) => [...ls, blank()])}>
              ＋ 줄 더하기
            </button>
          ) : (
            <span />
          )}
          <p className="text-right">
            <span className="text-sm text-ink-muted">{lines.length}건 · </span>
            <span className="text-lg font-bold text-ink">{total.toLocaleString()}원</span>
            <span className="ml-2 text-sm text-ink-muted">{amountKorean(total)}</span>
          </p>
        </div>
      </section>

      {editable && (
        <section className={`${cardCls} space-y-2`}>
          <p className="text-sm text-ink-body">
            결재선: <strong>{p.approverLine.map((a) => a.label).join(" → ") || "기본 결재선"}</strong> · 승인되면 줄마다 결의 번호({p.resFormat.replaceAll("{year}", String(p.year)).replaceAll("{n}", "N")})가 붙습니다.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnSecondary} disabled={pending} onClick={() => save()}>
              임시저장
            </button>
            <button type="button" className={btnPrimary} disabled={pending} onClick={submit}>
              결재 올리기
            </button>
            {p.batchId && status === "draft" && (
              <button
                type="button"
                className={btnDanger}
                disabled={pending}
                onClick={() =>
                  confirm("이 수입결의를 지울까요?") &&
                  start(async () => {
                    const r = await deleteBatchAction(p.batchId!);
                    if (!r.ok) return setMsg({ tone: "err", text: r.message });
                    router.replace("/approvals/revenue");
                  })
                }
              >
                지우기
              </button>
            )}
          </div>
        </section>
      )}
      {p.batchId && status === "pending" && f?.drafter_driver_id === p.meId && (
        <button
          type="button"
          className={btnSecondary}
          disabled={pending}
          onClick={() =>
            confirm("결재를 회수할까요?") &&
            start(async () => {
              const r = await withdrawBatchAction(p.batchId!);
              if (!r.ok) return setMsg({ tone: "err", text: r.message });
              setMsg({ tone: "ok", text: "회수했습니다." });
              router.refresh();
            })
          }
        >
          결재 회수
        </button>
      )}
    </div>
  );
}
