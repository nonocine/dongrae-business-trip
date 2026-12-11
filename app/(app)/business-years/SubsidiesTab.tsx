"use client";

// [재원·보조사업] 탭 — 그 해 finance_subsidies 목록 + 합계 줄.
//   조회는 재직 직원 누구나, 추가·수정·삭제는 canManage(관장·부장·사업 관리 담당)만(서버에서도 막음).
//   연결된 사업이 있으면 삭제를 막습니다. 합계(amount_total)는 DB 자동 계산 열이라 화면에서도 계산만 합니다.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Button from "@/app/components/Button";
import { badgeNavy, cardCls, inputCls, labelCls, tableHeadCls, tableRowCls } from "@/lib/ui";
import { won } from "@/lib/businessYearOptions";
import type { BusinessYearData, YearSubsidy } from "@/lib/businessYearData";
import { addSubsidy, removeSubsidy, saveSubsidy } from "./actions";
import { LocalPager, MoneyInput, MsgLine, PAGE_SIZE, digitsOf, setQuery, useQueryParams, useDirtyFlag, type Msg } from "./shared";

const AMOUNTS = [
  ["amount_national", "국비"],
  ["amount_city", "시비"],
  ["amount_district", "구비"],
  ["amount_self", "자부담"],
  ["amount_other", "기타"],
] as const;
type AmountKey = (typeof AMOUNTS)[number][0];

type SubForm = {
  name: string;
  provider: string;
  amount_national: string;
  amount_city: string;
  amount_district: string;
  amount_self: string;
  amount_other: string;
  received_amount: string;
  contract_start: string;
  contract_end: string;
  settlement_due: string;
  is_competitive: boolean;
  sort_order: string;
  note: string;
};

const EMPTY: SubForm = {
  name: "",
  provider: "",
  amount_national: "",
  amount_city: "",
  amount_district: "",
  amount_self: "",
  amount_other: "",
  received_amount: "",
  contract_start: "",
  contract_end: "",
  settlement_due: "",
  is_competitive: false,
  sort_order: "",
  note: "",
};

const formOf = (s: YearSubsidy): SubForm => ({
  name: s.name,
  provider: s.provider ?? "",
  amount_national: digitsOf(s.amount_national),
  amount_city: digitsOf(s.amount_city),
  amount_district: digitsOf(s.amount_district),
  amount_self: digitsOf(s.amount_self),
  amount_other: digitsOf(s.amount_other),
  received_amount: digitsOf(s.received_amount),
  contract_start: s.contract_start ?? "",
  contract_end: s.contract_end ?? "",
  settlement_due: s.settlement_due ?? "",
  is_competitive: s.is_competitive,
  sort_order: String(s.sort_order),
  note: s.note ?? "",
});

const toInput = (f: SubForm) => ({
  ...f,
  provider: f.provider || null,
  received_amount: f.received_amount || null,
  contract_start: f.contract_start || null,
  contract_end: f.contract_end || null,
  settlement_due: f.settlement_due || null,
  sort_order: f.sort_order || null,
  note: f.note || null,
});

const period = (a: string | null, b: string | null) => (a || b ? `${a ?? ""} ~ ${b ?? ""}` : "");

export default function SubsidiesTab({ data, canManage }: { data: BusinessYearData; canManage: boolean }) {
  // 쪽 번호 = ?spage=.
  const sp = useQueryParams();
  const spg = Number(sp?.get("spage"));
  const page = Number.isInteger(spg) && spg > 0 ? spg : 1;
  const setPage = (p: number) => setQuery({ spage: p > 1 ? String(p) : null }, "push");
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const list = data.subsidies;
  const last = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const cur = Math.min(page, last);
  const rows = list.slice((cur - 1) * PAGE_SIZE, cur * PAGE_SIZE);
  const sum = (k: AmountKey | "amount_total") => list.reduce((m, s) => m + (s[k] ?? 0), 0);
  const editRow = editing && editing !== "new" ? list.find((s) => s.id === editing) ?? null : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-muted">
          {data.year}년 재원 {list.length}건 · 합계 {won(sum("amount_total"))}원
          {!canManage && " · 추가·수정은 관장·부장·사업 관리 담당만 할 수 있습니다."}
        </p>
        {canManage && editing === null && <Button onClick={() => setEditing("new")}>+ 재원 추가</Button>}
      </div>

      {canManage && (editing === "new" || editRow) && (
        <SubsidyEditor
          key={editing ?? ""}
          year={data.year}
          row={editRow}
          onDone={() => setEditing(null)}
        />
      )}

      {list.length === 0 ? (
        <p className={`${cardCls} text-center text-sm text-ink-muted`}>{data.year}년 재원이 아직 없습니다.</p>
      ) : (
        <>
          {/* PC 표 */}
          <div className="hidden overflow-x-auto rounded-xl border border-line bg-card shadow-sm md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className={tableHeadCls}>
                  <th className="px-3 py-2 text-left">보조사업명</th>
                  <th className="px-2 py-2 text-left">지원기관</th>
                  {AMOUNTS.map(([, l]) => (
                    <th key={l} className="px-2 py-2 text-right">
                      {l}
                    </th>
                  ))}
                  <th className="px-2 py-2 text-right">합계</th>
                  <th className="px-2 py-2 text-right">실제 교부액</th>
                  <th className="px-2 py-2 text-left">협약 기간</th>
                  <th className="px-2 py-2 text-left">정산 기한</th>
                  <th className="px-2 py-2 text-center">공모</th>
                  <th className="px-2 py-2 text-right">사업</th>
                  {canManage && <th className="px-3 py-2" />}
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id} className={tableRowCls}>
                    <td className="px-3 py-2 font-medium text-ink">{s.name}</td>
                    <td className="px-2 py-2 text-ink-body">{s.provider ?? ""}</td>
                    {AMOUNTS.map(([k]) => (
                      <td key={k} className="px-2 py-2 text-right tabular-nums">
                        {won(s[k])}
                      </td>
                    ))}
                    <td className="px-2 py-2 text-right font-semibold tabular-nums">{won(s.amount_total)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{won(s.received_amount)}</td>
                    <td className="px-2 py-2 text-xs text-ink-body">{period(s.contract_start, s.contract_end)}</td>
                    <td className="px-2 py-2 text-xs text-ink-body">{s.settlement_due ?? ""}</td>
                    <td className="px-2 py-2 text-center">{s.is_competitive ? <span className={badgeNavy}>공모</span> : ""}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{s.linked_count}</td>
                    {canManage && (
                      <td className="px-3 py-2 text-right">
                        <button type="button" className="rounded border border-line px-2 py-1 text-xs text-ink-muted hover:bg-surface" onClick={() => setEditing(s.id)}>
                          수정
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-rule bg-surface/50 font-semibold">
                  <td className="px-3 py-2" colSpan={2}>
                    합계({list.length}건)
                  </td>
                  {AMOUNTS.map(([k]) => (
                    <td key={k} className="px-2 py-2 text-right tabular-nums">
                      {won(sum(k))}
                    </td>
                  ))}
                  <td className="px-2 py-2 text-right tabular-nums">{won(sum("amount_total"))}</td>
                  <td colSpan={canManage ? 6 : 5} />
                </tr>
              </tfoot>
            </table>
          </div>

          {/* 휴대폰 카드 */}
          <ul className="space-y-2 md:hidden">
            {rows.map((s) => (
              <li key={s.id} className={cardCls}>
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium text-ink">
                    {s.name}
                    {s.is_competitive && <span className={`${badgeNavy} ml-1`}>공모</span>}
                  </p>
                  {canManage && (
                    <button type="button" className="rounded border border-line px-2 py-1 text-xs text-ink-muted" onClick={() => setEditing(s.id)}>
                      수정
                    </button>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-ink-muted">
                  {[s.provider, `사업 ${s.linked_count}개`].filter(Boolean).join(" · ")}
                </p>
                <dl className="mt-2 grid grid-cols-3 gap-x-2 gap-y-1 text-xs">
                  {AMOUNTS.map(([k, l]) => (
                    <div key={k}>
                      <dt className="text-ink-hint">{l}</dt>
                      <dd className="tabular-nums">{won(s[k])}</dd>
                    </div>
                  ))}
                  <div>
                    <dt className="text-ink-hint">합계</dt>
                    <dd className="font-semibold tabular-nums">{won(s.amount_total)}</dd>
                  </div>
                </dl>
                <p className="mt-2 text-xs text-ink-muted">
                  {[
                    s.received_amount !== null ? `교부 ${won(s.received_amount)}원` : null,
                    period(s.contract_start, s.contract_end) ? `협약 ${period(s.contract_start, s.contract_end)}` : null,
                    s.settlement_due ? `정산 ${s.settlement_due}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </li>
            ))}
            <li className={`${cardCls} text-xs`}>
              <p className="font-semibold text-ink">합계({list.length}건)</p>
              <dl className="mt-1 grid grid-cols-3 gap-x-2 gap-y-1">
                {AMOUNTS.map(([k, l]) => (
                  <div key={k}>
                    <dt className="text-ink-hint">{l}</dt>
                    <dd className="tabular-nums">{won(sum(k))}</dd>
                  </div>
                ))}
                <div>
                  <dt className="text-ink-hint">합계</dt>
                  <dd className="font-semibold tabular-nums">{won(sum("amount_total"))}</dd>
                </div>
              </dl>
            </li>
          </ul>
          <LocalPager total={list.length} page={cur} onPage={setPage} />
        </>
      )}
    </div>
  );
}

function SubsidyEditor({ year, row, onDone }: { year: number; row: YearSubsidy | null; onDone: () => void }) {
  const router = useRouter();
  const [form, setForm] = useState<SubForm>(() => (row ? formOf(row) : EMPTY));
  useDirtyFlag("subsidy-editor", JSON.stringify(form) !== JSON.stringify(row ? formOf(row) : EMPTY));
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof SubForm>(k: K, v: SubForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const total = AMOUNTS.reduce((m, [k]) => m + (Number(form[k]) || 0), 0);

  const run = (fn: () => Promise<{ ok: true } | { ok: false; message: string }>) => {
    setMsg(null);
    start(async () => {
      const res = await fn();
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      router.refresh();
      onDone();
    });
  };

  return (
    <section className={cardCls} aria-label={row ? "재원 수정" : "재원 추가"}>
      <h3 className="mb-3 text-sm font-semibold text-ink">{row ? `재원 수정 — ${row.name}` : `${year}년 재원 추가`}</h3>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
        <label className={`${labelCls} col-span-2 md:col-span-3`}>
          보조사업명
          <input className={inputCls} value={form.name} onChange={(e) => set("name", e.target.value)} />
        </label>
        <label className={`${labelCls} col-span-2`}>
          지원기관
          <input className={inputCls} value={form.provider} onChange={(e) => set("provider", e.target.value)} placeholder="예: 여성가족부·부산시·동래구" />
        </label>
        <label className={labelCls}>
          순서
          <input className={inputCls} inputMode="numeric" value={form.sort_order} onChange={(e) => set("sort_order", e.target.value.replace(/[^0-9]/g, ""))} />
        </label>
        {AMOUNTS.map(([k, l]) => (
          <label key={k} className={labelCls}>
            {l}(원)
            <MoneyInput value={form[k]} onChange={(v) => set(k, v)} />
          </label>
        ))}
        <div className={labelCls}>
          합계(자동)
          <p className="mt-1 rounded-lg bg-surface px-3 py-2 text-right text-sm font-semibold tabular-nums text-ink">{won(total)}</p>
        </div>
        <label className={`${labelCls} col-span-2`}>
          실제 교부액(원)
          <MoneyInput value={form.received_amount} onChange={(v) => set("received_amount", v)} placeholder="" />
        </label>
        <label className={labelCls}>
          협약 시작
          <input type="date" className={inputCls} value={form.contract_start} onChange={(e) => set("contract_start", e.target.value)} />
        </label>
        <label className={labelCls}>
          협약 끝
          <input type="date" className={inputCls} value={form.contract_end} onChange={(e) => set("contract_end", e.target.value)} />
        </label>
        <label className={`${labelCls} col-span-2 md:col-span-1`}>
          정산 기한
          <input type="date" className={inputCls} value={form.settlement_due} onChange={(e) => set("settlement_due", e.target.value)} />
        </label>
        <label className="col-span-2 flex items-center gap-2 text-sm text-ink-body md:col-span-1">
          <input type="checkbox" checked={form.is_competitive} onChange={(e) => set("is_competitive", e.target.checked)} />
          공모 사업
        </label>
        <label className={`${labelCls} col-span-2 md:col-span-6`}>
          메모
          <input className={inputCls} value={form.note} onChange={(e) => set("note", e.target.value)} />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          loading={pending}
          disabled={!form.name.trim()}
          onClick={() => run(() => (row ? saveSubsidy(row.id, toInput(form)) : addSubsidy(year, toInput(form))))}
        >
          저장
        </Button>
        <Button variant="secondary" onClick={onDone}>
          취소
        </Button>
        {row && (
          <Button
            variant="danger"
            loading={pending}
            disabled={row.linked_count > 0}
            title={row.linked_count > 0 ? `연결된 사업 ${row.linked_count}개 — 삭제할 수 없습니다` : undefined}
            onClick={() => {
              if (window.confirm(`재원 '${row.name}' 을(를) 삭제할까요?`)) run(() => removeSubsidy(row.id));
            }}
          >
            삭제{row.linked_count > 0 ? `(사업 ${row.linked_count}개 연결됨)` : ""}
          </Button>
        )}
        <MsgLine msg={msg} />
      </div>
    </section>
  );
}
