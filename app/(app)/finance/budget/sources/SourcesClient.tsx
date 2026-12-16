"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { BankAccount, FundingSource } from "@/lib/financeBudget";
import { FUNDING_KINDS, fundingKindLabel } from "@/lib/financeBudget.shared";
import { btnPrimary, btnSecondary, cardCls, inputCls, labelCls, noticeError, noticeSuccess, tableHeadCls, tableRowCls } from "@/lib/ui";
import { copyFundingSourcesAction, saveBankAccountAction, saveFundingSourceAction } from "../actions";

type Props = { year: number; org: string; sources: FundingSource[]; banks: BankAccount[]; prevCount: number; canEdit: boolean };
type SrcForm = { id: string | null; name: string; kind: string; bank_account_id: string; sort_order: number; is_active: boolean; note: string };
type BankForm = { id: string | null; alias: string; bank_name: string; last4: string; is_active: boolean };
const blankSrc = (): SrcForm => ({ id: null, name: "", kind: "district", bank_account_id: "", sort_order: 0, is_active: true, note: "" });
const blankBank = (): BankForm => ({ id: null, alias: "", bank_name: "", last4: "", is_active: true });

export default function SourcesClient(p: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [src, setSrc] = useState<SrcForm | null>(null);
  const [bank, setBank] = useState<BankForm | null>(null);

  const run = (fn: () => Promise<{ ok: true } | { ok: false; message: string }>, ok: string, after?: () => void) =>
    start(async () => {
      setMsg(null);
      const r = await fn();
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      setMsg({ ok: true, text: ok });
      after?.();
      router.refresh();
    });

  return (
    <div className="space-y-4">
      {msg && <p className={msg.ok ? noticeSuccess : noticeError}>{msg.text}</p>}

      <section className={`${cardCls} space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-ink">예산출처(재원)</h3>
            <p className="text-xs text-ink-muted">ERP 금전출납부의 「예산출처」와 같습니다. 보조금·공모사업마다 하나씩, 통장과 연결합니다. 이자는 그 예산출처의 수입으로 잡고, 반납 요청이 오면 반환금으로 지출합니다.</p>
          </div>
          {p.canEdit && (
            <div className="flex gap-2">
              {p.sources.length === 0 && p.prevCount > 0 && (
                <button type="button" className={btnSecondary} disabled={pending} onClick={() => run(() => copyFundingSourcesAction(p.year - 1, p.year), `${p.year - 1}년 예산출처를 복사했습니다.`)}>
                  {p.year - 1}년에서 복사({p.prevCount}개)
                </button>
              )}
              <button type="button" className={btnPrimary} onClick={() => setSrc(blankSrc())}>
                ＋ 예산출처
              </button>
            </div>
          )}
        </div>
        {src && (
          <div className="grid gap-2 rounded-lg border border-line p-3 md:grid-cols-6">
            <label className="space-y-1 md:col-span-2">
              <span className={labelCls}>이름</span>
              <input className={inputCls} value={src.name} onChange={(e) => setSrc({ ...src, name: e.target.value })} placeholder="예) 구비보조금(민간위탁금)" />
            </label>
            <label className="space-y-1">
              <span className={labelCls}>재원 종류</span>
              <select className={inputCls} value={src.kind} onChange={(e) => setSrc({ ...src, kind: e.target.value })}>
                {FUNDING_KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 md:col-span-2">
              <span className={labelCls}>통장</span>
              <select className={inputCls} value={src.bank_account_id} onChange={(e) => setSrc({ ...src, bank_account_id: e.target.value })}>
                <option value="">— 없음 —</option>
                {p.banks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.alias}
                    {b.account_last4 ? ` (${b.account_last4})` : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className={labelCls}>순서</span>
              <input className={inputCls} type="number" value={src.sort_order} onChange={(e) => setSrc({ ...src, sort_order: Number(e.target.value) })} />
            </label>
            <label className="space-y-1 md:col-span-4">
              <span className={labelCls}>메모</span>
              <input className={inputCls} value={src.note} onChange={(e) => setSrc({ ...src, note: e.target.value })} />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={src.is_active} onChange={(e) => setSrc({ ...src, is_active: e.target.checked })} /> 사용
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                className={btnPrimary}
                disabled={pending}
                onClick={() =>
                  run(
                    () => saveFundingSourceAction({ ...src, fiscal_year: p.year, org_unit: p.org, bank_account_id: src.bank_account_id || null }),
                    "저장했습니다.",
                    () => setSrc(null),
                  )
                }
              >
                저장
              </button>
              <button type="button" className={btnSecondary} onClick={() => setSrc(null)}>
                닫기
              </button>
            </div>
          </div>
        )}
        <table className="w-full text-sm">
          <thead>
            <tr className={tableHeadCls}>
              <th className="py-2 pr-2">이름</th>
              <th className="py-2 pr-2">종류</th>
              <th className="py-2 pr-2">통장</th>
              <th className="py-2 pr-2">메모</th>
              <th className="py-2">상태</th>
            </tr>
          </thead>
          <tbody>
            {p.sources.map((s) => (
              <tr key={s.id} className={tableRowCls}>
                <td className="py-2 pr-2">
                  {p.canEdit ? (
                    <button
                      type="button"
                      className="text-navy hover:underline"
                      onClick={() => setSrc({ id: s.id, name: s.name, kind: s.kind, bank_account_id: s.bank_account_id ?? "", sort_order: s.sort_order, is_active: s.is_active, note: s.note ?? "" })}
                    >
                      {s.name}
                    </button>
                  ) : (
                    s.name
                  )}
                </td>
                <td className="py-2 pr-2">{fundingKindLabel(s.kind)}</td>
                <td className="py-2 pr-2 text-ink-body">{s.bank_label ?? "-"}</td>
                <td className="py-2 pr-2 text-ink-muted">{s.note ?? ""}</td>
                <td className="py-2">{s.is_active ? "사용" : "중지"}</td>
              </tr>
            ))}
            {p.sources.length === 0 && (
              <tr>
                <td colSpan={5} className="py-3 text-ink-muted">
                  아직 없습니다.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <section className={`${cardCls} space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-ink">통장</h3>
            <p className="text-xs text-ink-muted">계좌번호는 끝 4자리만 적습니다(전체 번호는 저장하지 않음). 연도와 상관없이 씁니다.</p>
          </div>
          {p.canEdit && (
            <button type="button" className={btnPrimary} onClick={() => setBank(blankBank())}>
              ＋ 통장
            </button>
          )}
        </div>
        {bank && (
          <div className="grid gap-2 rounded-lg border border-line p-3 md:grid-cols-5">
            <label className="space-y-1 md:col-span-2">
              <span className={labelCls}>별명</span>
              <input className={inputCls} value={bank.alias} onChange={(e) => setBank({ ...bank, alias: e.target.value })} placeholder="예) 구비보조금(민간위탁금)" />
            </label>
            <label className="space-y-1">
              <span className={labelCls}>은행</span>
              <input className={inputCls} value={bank.bank_name} onChange={(e) => setBank({ ...bank, bank_name: e.target.value })} />
            </label>
            <label className="space-y-1">
              <span className={labelCls}>끝 4자리</span>
              <input className={inputCls} value={bank.last4} maxLength={4} inputMode="numeric" onChange={(e) => setBank({ ...bank, last4: e.target.value })} />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={bank.is_active} onChange={(e) => setBank({ ...bank, is_active: e.target.checked })} /> 사용
            </label>
            <div className="flex gap-2 md:col-span-5">
              <button type="button" className={btnPrimary} disabled={pending} onClick={() => run(() => saveBankAccountAction({ ...bank, org_unit: p.org }), "저장했습니다.", () => setBank(null))}>
                저장
              </button>
              <button type="button" className={btnSecondary} onClick={() => setBank(null)}>
                닫기
              </button>
            </div>
          </div>
        )}
        <table className="w-full text-sm">
          <thead>
            <tr className={tableHeadCls}>
              <th className="py-2 pr-2">별명</th>
              <th className="py-2 pr-2">은행</th>
              <th className="py-2 pr-2">끝 4자리</th>
              <th className="py-2">상태</th>
            </tr>
          </thead>
          <tbody>
            {p.banks.map((b) => (
              <tr key={b.id} className={tableRowCls}>
                <td className="py-2 pr-2">
                  {p.canEdit ? (
                    <button type="button" className="text-navy hover:underline" onClick={() => setBank({ id: b.id, alias: b.alias, bank_name: b.bank_name ?? "", last4: b.account_last4 ?? "", is_active: b.is_active })}>
                      {b.alias}
                    </button>
                  ) : (
                    b.alias
                  )}
                </td>
                <td className="py-2 pr-2">{b.bank_name ?? "-"}</td>
                <td className="py-2 pr-2">{b.account_last4 ?? "-"}</td>
                <td className="py-2">{b.is_active ? "사용" : "중지"}</td>
              </tr>
            ))}
            {p.banks.length === 0 && (
              <tr>
                <td colSpan={4} className="py-3 text-ink-muted">
                  아직 없습니다.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
