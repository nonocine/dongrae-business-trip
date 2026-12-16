"use client";

// 지출결의서 작성·보기 — ERP 지출결의서와 같은 칸 순서(회계·과목·금액·적요·명세·받는 분·증빙).
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import PrintPreviewButton from "@/app/components/PrintPreviewButton";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { AccountOption, BankAccount, BudgetCellOption, BudgetLineOption, DraftDocOption, Expense, ExpenseItem, FundingSource } from "@/lib/financeExpense";
import { EXPENSE_STATUS_LABEL, amountKorean, payOrderLabel, resolutionLabel } from "@/lib/financeExpense.shared";
import type { NoFormats, OrgCode } from "@/lib/financeSettings.shared";
import {
  confirmExpenseAttachmentAction,
  deleteExpenseAction,
  dropExpenseAttachmentAction,
  prepareExpenseAttachmentAction,
  requestPaymentAction,
  saveExpenseAction,
  submitExpenseAction,
  withdrawExpenseAction,
} from "../actions";
import { btnDanger, btnPrimary, btnSecondary, cardCls, inputCls, labelCls, noticeError, noticeSuccess, noticeWarning } from "@/lib/ui";

let sb: SupabaseClient | null = null;
const browser = () =>
  (sb ??= createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } }));

const blankItem = (): ExpenseItem => ({ item: "", qty: 1, unit_price: 0, amount: 0, note: "" });

type Props = {
  expense: Expense | null;
  year: number;
  meId: string;
  meName: string;
  accounting: boolean;
  defaultOrg: OrgCode;
  units: { code: OrgCode; name: string }[];
  paymentMethods: string[];
  formats: NoFormats;
  payLine: string;
  approverLine: { id: string; label: string }[];
  programs: { id: string; program_id: string; name: string }[];
  budgetLines: BudgetLineOption[];
  accounts: AccountOption[];
  draftDocs: DraftDocOption[];
  cells: BudgetCellOption[];
  fundingSources: FundingSource[];
  bankAccounts: BankAccount[];
};

export default function ExpenseEditor(p: Props) {
  const router = useRouter();
  const e = p.expense;
  const editable = !e || (e.drafter_driver_id === p.meId && (e.status === "draft" || e.status === "rejected"));
  const [org, setOrg] = useState<OrgCode>(e?.org_unit ?? p.defaultOrg);
  const [kind, setKind] = useState<"expenditure" | "refund">(e?.kind ?? "expenditure");
  const [programYear, setProgramYear] = useState<string>(e?.program_year_id ?? "");
  const [lineId, setLineId] = useState<string>(e?.budget_line_id ?? "");
  const [accountId, setAccountId] = useState<string>(e?.account_id ?? "");
  const [fundingId, setFundingId] = useState<string>(e?.funding_source_id ?? "");
  const [bankId, setBankId] = useState<string>(e?.bank_account_id ?? "");
  const [summary, setSummary] = useState(e?.summary ?? "");
  const [content, setContent] = useState(e?.content ?? "");
  const [items, setItems] = useState<ExpenseItem[]>(e?.details.length ? e.details : [blankItem()]);
  const [payeeName, setPayeeName] = useState(e?.payee_name ?? "");
  const [payeeBank, setPayeeBank] = useState(e?.payee_bank ?? "");
  const [payeeAccount, setPayeeAccount] = useState("");
  const [method, setMethod] = useState(e?.payment_method ?? p.paymentMethods[0] ?? "");
  const [needsContract, setNeedsContract] = useState(e?.needs_contract ?? false);
  const [needsInspection, setNeedsInspection] = useState(e?.needs_inspection ?? false);
  const [draftDoc, setDraftDoc] = useState(e?.draft_document_id ?? "");
  const [msg, setMsg] = useState<{ tone: "ok" | "err" | "warn"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [uploading, setUploading] = useState(false);

  const total = items.reduce((s, i) => s + (Math.trunc(Number(i.amount)) || 0), 0);
  const linesForProgram = useMemo(() => p.budgetLines.filter((l) => l.program_year_id === programYear), [p.budgetLines, programYear]);
  const accountsForOrg = useMemo(() => p.accounts.filter((a) => a.org_unit === org), [p.accounts, org]);
  const chosenLine = p.budgetLines.find((l) => l.id === lineId) ?? null;
  const chosenAccId = chosenLine?.account_id ?? accountId;
  const sourcesForOrg = useMemo(() => p.fundingSources.filter((f) => f.org_unit === org), [p.fundingSources, org]);
  const banksForOrg = useMemo(() => p.bankAccounts.filter((b) => b.org_unit === org), [p.bankAccounts, org]);
  const cell = p.cells.find((c) => c.account_id === chosenAccId && (c.funding_source_id ?? "") === fundingId) ?? null;
  const cellsForAcc = p.cells.filter((c) => c.account_id === chosenAccId);
  const srcName = (id: string | null) => sourcesForOrg.find((f) => f.id === id)?.name ?? "(미지정)";
  const draftDocsShown = useMemo(() => {
    const pid = p.programs.find((x) => x.id === programYear)?.program_id;
    const list = pid ? p.draftDocs.filter((d) => d.program_id === pid) : p.draftDocs;
    return list.length ? list : p.draftDocs;
  }, [p.draftDocs, p.programs, programYear]);

  const setItem = (n: number, patch: Partial<ExpenseItem>) =>
    setItems((arr) =>
      arr.map((it, i) => {
        if (i !== n) return it;
        const next = { ...it, ...patch };
        if ("qty" in patch || "unit_price" in patch) next.amount = Math.trunc((Number(next.qty) || 0) * (Number(next.unit_price) || 0));
        return next;
      }),
    );

  const input = () => ({
    id: e?.id ?? null,
    org_unit: org,
    fiscal_year: p.year,
    kind,
    program_year_id: programYear || null,
    budget_line_id: lineId || null,
    account_id: lineId ? null : accountId || null,
    funding_source_id: fundingId || null,
    bank_account_id: bankId || null,
    summary,
    content,
    details: items,
    payee_name: payeeName,
    payee_bank: payeeBank,
    payee_account: payeeAccount,
    payment_method: method,
    needs_contract: needsContract,
    needs_inspection: needsInspection,
    draft_document_id: draftDoc || null,
    round_id: e?.round_id ?? null,
  });

  const save = (then?: (id: string) => Promise<void>) =>
    start(async () => {
      setMsg(null);
      const r = await saveExpenseAction(input());
      if (!r.ok) return setMsg({ tone: "err", text: r.message });
      setPayeeAccount("");
      if (then) return then(r.id);
      setMsg(r.warn ? { tone: "warn", text: `저장했습니다. ${r.warn}` } : { tone: "ok", text: "저장했습니다." });
      if (!e) router.replace(`/approvals/expense/${r.id}`);
      else router.refresh();
    });

  const submit = () => {
    if (!confirm(`원인행위 결재에 올립니다.\n결재선: ${p.approverLine.map((a) => a.label).join(" → ") || "(기본)"}\n금액: ${total.toLocaleString()}원`)) return;
    save(async (id) => {
      const r = await submitExpenseAction(id, p.approverLine.map((a) => a.id));
      if (!r.ok) {
        setMsg({ tone: "err", text: r.message });
        if (!e) router.replace(`/approvals/expense/${id}`);
        return;
      }
      setMsg({ tone: "ok", text: "원인행위 결재에 올렸습니다." });
      if (!e) router.replace(`/approvals/expense/${id}`);
      else router.refresh();
    });
  };

  const act = (fn: () => Promise<{ ok: true } | { ok: false; message: string }>, ok: string) =>
    start(async () => {
      setMsg(null);
      const r = await fn();
      if (!r.ok) return setMsg({ tone: "err", text: r.message });
      setMsg({ tone: "ok", text: ok });
      router.refresh();
    });

  async function upload(files: FileList | null) {
    if (!files?.length || !e) return;
    setUploading(true);
    setMsg(null);
    try {
      for (const f of Array.from(files)) {
        if (f.size > 20 * 1024 * 1024) throw new Error(`${f.name}: 20MB 를 넘습니다.`);
        const slot = await prepareExpenseAttachmentAction(e.id, f.name);
        if (!slot.ok) throw new Error(slot.message);
        const { error } = await browser().storage.from("approval-files").uploadToSignedUrl(slot.path, slot.token, f, { contentType: f.type || "application/octet-stream" });
        if (error) throw new Error(`${f.name}: 올리지 못했습니다(${error.message}).`);
        const c = await confirmExpenseAttachmentAction(e.id, { path: slot.path, name: f.name, size: f.size, mime: f.type || null });
        if (!c.ok) throw new Error(c.message);
      }
      router.refresh();
    } catch (err) {
      setMsg({ tone: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setUploading(false);
    }
  }

  const ro = !editable;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs font-semibold tracking-wide text-navy">결재·문서 · 지출결의서</p>
          <h2 className="mt-0.5 text-2xl font-bold text-ink">{e ? e.summary || "지출결의" : "새 지출결의"}</h2>
          {e && (
            <p className="mt-1 text-sm text-ink-muted">
              {EXPENSE_STATUS_LABEL[e.status]}
              {e.resolution_no ? ` · 결의 ${resolutionLabel(e.fiscal_year, e.resolution_no, p.formats.exp_resolution)}` : ""}
              {e.payment_order_no ? ` · 지급명령 ${payOrderLabel(e.fiscal_year, e.payment_order_no, p.formats.exp_payorder)}` : ""}
              {` · 작성 ${e.drafter_name ?? ""}`}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {e && (
            <PrintPreviewButton href={`/finance-print/expense/${e.id}`} className={btnSecondary} />
          )}
          {e?.cause_document_id && (
            <Link href={`/approvals/${e.cause_document_id}`} className={btnSecondary}>
              원인행위 결재 문서
            </Link>
          )}
          {e?.payment_document_id && (
            <Link href={`/approvals/${e.payment_document_id}`} className={btnSecondary}>
              지출 결재 문서
            </Link>
          )}
        </div>
      </div>

      {msg && <p className={msg.tone === "ok" ? noticeSuccess : msg.tone === "warn" ? noticeWarning : noticeError}>{msg.text}</p>}
      {e?.status === "rejected" && editable && <p className={noticeWarning}>반려되었습니다. 결재 문서의 의견을 보고 고친 뒤 다시 올리세요.</p>}

      <section className={`${cardCls} grid gap-3 md:grid-cols-4`}>
        <label className="space-y-1">
          <span className={labelCls}>회계</span>
          <select className={inputCls} value={org} disabled={ro} onChange={(ev) => { setOrg(ev.target.value as OrgCode); setAccountId(""); setFundingId(""); setBankId(""); }}>
            {p.units.map((u) => (
              <option key={u.code} value={u.code}>
                {u.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className={labelCls}>구분</span>
          <select className={inputCls} value={kind} disabled={ro} onChange={(ev) => setKind(ev.target.value as "expenditure" | "refund")}>
            <option value="expenditure">지출</option>
            <option value="refund">반납(−)</option>
          </select>
        </label>
        <label className="space-y-1 md:col-span-2">
          <span className={labelCls}>사업(선택)</span>
          <select className={inputCls} value={programYear} disabled={ro} onChange={(ev) => { setProgramYear(ev.target.value); setLineId(""); }}>
            <option value="">— 사업 없이 과목으로 —</option>
            {p.programs.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        {programYear && (
          <label className="space-y-1 md:col-span-2">
            <span className={labelCls}>사업 예산 줄</span>
            <select className={inputCls} value={lineId} disabled={ro} onChange={(ev) => setLineId(ev.target.value)}>
              <option value="">— 고르지 않음(과목으로) —</option>
              {linesForProgram.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.item_name} · {l.account_label ?? "과목 없음"} · 남은 {l.available.toLocaleString()}원
                </option>
              ))}
            </select>
            {linesForProgram.length === 0 && <span className="text-xs text-ink-muted">이 사업에 아직 예산 줄이 없습니다. 아래에서 과목을 고르세요.</span>}
          </label>
        )}
        {!lineId && (
          <label className="space-y-1 md:col-span-2">
            <span className={labelCls}>세출과목(항 &gt; 목 &gt; 세목)</span>
            <select className={inputCls} value={accountId} disabled={ro} onChange={(ev) => setAccountId(ev.target.value)}>
              <option value="">— 고르세요 —</option>
              {accountsForOrg.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {sourcesForOrg.length > 0 && (
          <label className="space-y-1 md:col-span-2">
            <span className={labelCls}>예산출처(재원)</span>
            <select
              className={inputCls}
              value={fundingId}
              disabled={ro}
              onChange={(ev) => {
                setFundingId(ev.target.value);
                const f = sourcesForOrg.find((x) => x.id === ev.target.value);
                if (f?.bank_account_id) setBankId(f.bank_account_id);
              }}
            >
              <option value="">— 고르세요 —</option>
              {sourcesForOrg.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {banksForOrg.length > 0 && (
          <label className="space-y-1 md:col-span-2">
            <span className={labelCls}>출금 통장</span>
            <select className={inputCls} value={bankId} disabled={ro} onChange={(ev) => setBankId(ev.target.value)}>
              <option value="">— 예산출처의 통장 —</option>
              {banksForOrg.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.alias}
                  {b.account_last4 ? ` (${b.account_last4})` : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        {chosenAccId && (
          <div className="text-xs text-ink-muted md:col-span-4">
            {cell ? (
              <p>
                이 과목·예산출처 현액 {cell.budget.toLocaleString()}원 · 쓸 수 있는 잔액 <strong className={cell.available < total ? "text-stamp" : "text-ink"}>{cell.available.toLocaleString()}원</strong>
              </p>
            ) : (
              <p>이 과목·예산출처에는 편성된 예산이 없습니다{cellsForAcc.length ? "" : " (본예산 확정 전이면 경고만 하고 올릴 수 있음)"}.</p>
            )}
            {cellsForAcc.length > 0 && !cell && (
              <p>
                이 과목에 예산이 있는 예산출처: {cellsForAcc.map((c) => `${srcName(c.funding_source_id)} ${c.available.toLocaleString()}원`).join(" · ")}
              </p>
            )}
          </div>
        )}
      </section>

      <section className={`${cardCls} space-y-3`}>
        <label className="block space-y-1">
          <span className={labelCls}>적요(무엇에 쓰나요)</span>
          <input className={inputCls} value={summary} readOnly={ro} maxLength={200} onChange={(ev) => setSummary(ev.target.value)} placeholder="예) 12월 청소년운영위원회 회의 다과 구입" />
        </label>
        <label className="block space-y-1">
          <span className={labelCls}>내용(선택)</span>
          <textarea className={`${inputCls} min-h-20`} value={content} readOnly={ro} onChange={(ev) => setContent(ev.target.value)} />
        </label>
        <div>
          <p className={labelCls}>지출명세</p>
          <div className="mt-1 overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="text-left text-xs text-ink-muted">
                  <th className="py-1 pr-1">품목</th>
                  <th className="w-20 py-1 pr-1">수량</th>
                  <th className="w-32 py-1 pr-1">단가</th>
                  <th className="w-32 py-1 pr-1">금액</th>
                  <th className="py-1 pr-1">비고</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody>
                {items.map((it, n) => (
                  <tr key={n}>
                    <td className="py-1 pr-1"><input className={inputCls} value={it.item} readOnly={ro} onChange={(ev) => setItem(n, { item: ev.target.value })} /></td>
                    <td className="py-1 pr-1"><input className={inputCls} type="number" value={it.qty} readOnly={ro} onChange={(ev) => setItem(n, { qty: Number(ev.target.value) })} /></td>
                    <td className="py-1 pr-1"><input className={inputCls} type="number" value={it.unit_price} readOnly={ro} onChange={(ev) => setItem(n, { unit_price: Number(ev.target.value) })} /></td>
                    <td className="py-1 pr-1"><input className={inputCls} type="number" value={it.amount} readOnly={ro} onChange={(ev) => setItem(n, { amount: Number(ev.target.value) })} /></td>
                    <td className="py-1 pr-1"><input className={inputCls} value={it.note} readOnly={ro} onChange={(ev) => setItem(n, { note: ev.target.value })} /></td>
                    <td>
                      {!ro && items.length > 1 && (
                        <button type="button" className="text-stamp" onClick={() => setItems((a) => a.filter((_, i) => i !== n))} aria-label="줄 빼기">
                          ✕
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            {!ro ? (
              <button type="button" className={btnSecondary} onClick={() => setItems((a) => [...a, blankItem()])}>
                ＋ 줄 더하기
              </button>
            ) : (
              <span />
            )}
            <p className="text-right">
              <span className="text-lg font-bold text-ink">{(kind === "refund" ? -total : total).toLocaleString()}원</span>
              <span className="ml-2 text-sm text-ink-muted">{amountKorean(kind === "refund" ? -total : total)}</span>
            </p>
          </div>
        </div>
      </section>

      <section className={`${cardCls} grid gap-3 md:grid-cols-4`}>
        <label className="space-y-1">
          <span className={labelCls}>결제방법</span>
          <select className={inputCls} value={method} disabled={ro} onChange={(ev) => setMethod(ev.target.value)}>
            {(p.paymentMethods.includes(method) || !method ? p.paymentMethods : [method, ...p.paymentMethods]).map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className={labelCls}>받는 분(업체·사람)</span>
          <input className={inputCls} value={payeeName} readOnly={ro} onChange={(ev) => setPayeeName(ev.target.value)} />
        </label>
        <label className="space-y-1">
          <span className={labelCls}>은행</span>
          <input className={inputCls} value={payeeBank} readOnly={ro} onChange={(ev) => setPayeeBank(ev.target.value)} />
        </label>
        <label className="space-y-1">
          <span className={labelCls}>계좌번호 {e?.payee_account_last4 ? `(저장됨 · 끝 ${e.payee_account_last4})` : ""}</span>
          {ro ? (
            <input className={inputCls} readOnly value={e?.payee_account_last4 ? `****${e.payee_account_last4}` : ""} />
          ) : (
            <input
              className={inputCls}
              value={payeeAccount}
              inputMode="numeric"
              autoComplete="off"
              onChange={(ev) => setPayeeAccount(ev.target.value)}
              placeholder={e?.payee_account_last4 ? "바꿀 때만 입력" : "숫자·- 만"}
            />
          )}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={needsContract} disabled={ro} onChange={(ev) => setNeedsContract(ev.target.checked)} /> 계약 필요
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={needsInspection} disabled={ro} onChange={(ev) => setNeedsInspection(ev.target.checked)} /> 검수 필요
        </label>
        <label className="space-y-1 md:col-span-2">
          <span className={labelCls}>관련 기안(결재 끝난 내부결재)</span>
          <select className={inputCls} value={draftDoc} disabled={ro} onChange={(ev) => setDraftDoc(ev.target.value)}>
            <option value="">— 없음 —</option>
            {draftDocsShown.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs text-ink-muted md:col-span-4">계좌번호는 암호화해서 보관하고 화면과 결재 문서에는 끝 4자리만 나옵니다.</p>
      </section>

      <section className={`${cardCls} space-y-2`}>
        <p className={labelCls}>증빙(영수증·견적서·세금계산서)</p>
        {!e ? (
          <p className="text-sm text-ink-muted">먼저 임시저장하면 증빙을 붙일 수 있습니다.</p>
        ) : (
          <>
            <ul className="space-y-1 text-sm">
              {e.attachments.map((a) => (
                <li key={a.path} className="flex items-center gap-2">
                  📎 {a.name} <span className="text-xs text-ink-muted">({Math.ceil(a.size / 1024)}KB)</span>
                  {editable && (
                    <button type="button" className="text-xs text-stamp" onClick={() => act(() => dropExpenseAttachmentAction(e.id, a.path), "뺐습니다.")}>
                      빼기
                    </button>
                  )}
                </li>
              ))}
              {e.attachments.length === 0 && <li className="text-ink-muted">아직 없습니다.</li>}
            </ul>
            {editable && <input type="file" multiple disabled={uploading} onChange={(ev) => upload(ev.target.files)} />}
          </>
        )}
      </section>

      {editable && (
        <section className={`${cardCls} space-y-2`}>
          <p className="text-sm text-ink-body">
            원인행위 결재선: <strong>{p.approverLine.map((a) => a.label).join(" → ") || "기본 결재선"}</strong> (금액과 상관없이 관장 결재)
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnSecondary} disabled={pending} onClick={() => save()}>
              임시저장
            </button>
            <button type="button" className={btnPrimary} disabled={pending} onClick={submit}>
              원인행위 결재 올리기
            </button>
            {e && e.status === "draft" && (
              <button
                type="button"
                className={btnDanger}
                disabled={pending}
                onClick={() => {
                  if (!confirm("이 지출결의를 지울까요?")) return;
                  start(async () => {
                    const r = await deleteExpenseAction(e.id);
                    if (!r.ok) return setMsg({ tone: "err", text: r.message });
                    router.replace("/approvals/expense");
                  });
                }}
              >
                지우기
              </button>
            )}
          </div>
        </section>
      )}

      {e && (e.status === "cause_pending" || e.status === "payment_pending") && e.drafter_driver_id === p.meId && (
        <button type="button" className={btnSecondary} disabled={pending} onClick={() => confirm("결재를 회수할까요?") && act(() => withdrawExpenseAction(e.id), "회수했습니다.")}>
          결재 회수
        </button>
      )}

      {e && e.status === "cause_approved" && p.accounting && (
        <section className={`${cardCls} space-y-2`}>
          <p className="text-sm text-ink-body">
            원인행위 결재가 끝났습니다({resolutionLabel(e.fiscal_year, e.resolution_no, p.formats.exp_resolution)}). 회계 담당이 지출 결재를 올립니다: {p.payLine}.
          </p>
          <button type="button" className={btnPrimary} disabled={pending} onClick={() => confirm("지출 결재를 올릴까요?") && act(() => requestPaymentAction(e.id), "지출 결재에 올렸습니다.")}>
            지출 결재 올리기
          </button>
        </section>
      )}
      <p className="text-xs text-ink-muted">작성자 {e?.drafter_name ?? p.meName}</p>
    </div>
  );
}
