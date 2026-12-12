"use client";

// 연도별 사업 > 상세 > [예산] 탭.
//   위 요약(처음·현재·집행·남은 금액·집행률, 수입연동형이면 수입 안내) → 예산 성격 → 예산 줄(지출·수입) → 변경 기록.
//   · 확정 전 — 재직 직원 누구나 줄 추가·수정·삭제(처음 = 현재 금액으로 함께 저장).
//   · [처음 계획 확정] — canManage 만. 확정 뒤에는 금액을 줄에서 못 고치고 [금액 변경](사유 필수)으로만.
//   자료는 열 때 서버 액션(getProgramBudget)으로 읽고, 저장 뒤 다시 읽습니다.
//   서버 액션이 revalidatePath 를 부르므로 목록(현재 예산·집행률 열)도 함께 새로 받습니다.
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import Button from "@/app/components/Button";
import {
  badgeNavy,
  badgeNeutral,
  badgeSuccess,
  badgeWarning,
  blockCls,
  btnSecondary,
  cardCls,
  inputCls,
  labelCls,
  noticeWarning,
} from "@/lib/ui";
import { labelOf, won } from "@/lib/businessYearOptions";
import {
  BUDGET_KINDS,
  BUDGET_SIDES,
  CHANGE_KINDS,
  FUNDING_SOURCES,
  accountLabel,
  calcLineAmount,
  type BudgetSide,
} from "@/lib/businessBudgetOptions";
import type { BudgetAccount, BudgetLine, ProgramBudget } from "@/lib/businessBudgetData";
import {
  addBudgetLine,
  changeBudgetAmount,
  getProgramBudget,
  lockBudget,
  removeBudgetLine,
  saveBudgetLine,
  saveBudgetSettings,
} from "./budgetActions";
import { MoneyInput, MsgLine, useDirtyFlag, type Msg } from "./shared";

// ---------------------------------------------------------------------
// 숫자 입력 도우미
// ---------------------------------------------------------------------
const toNum = (s: string): number | null => (s.trim() === "" ? null : Number.isFinite(Number(s)) ? Number(s) : null);
const strOf = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));
// 인원·횟수 — 소수 한 자리 정도(0.5개월 등)까지 받습니다.
const decimalOnly = (s: string) => {
  const t = s.replace(/[^0-9.]/g, "");
  const i = t.indexOf(".");
  return i < 0 ? t : `${t.slice(0, i + 1)}${t.slice(i + 1).replace(/\./g, "")}`;
};
const fmtDate = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
};
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${won(Math.abs(n))}`;

function calcText(l: { unit_price: number | null; qty: number | null; times: number | null }): string {
  if (l.unit_price === null) return "";
  const parts = [`${won(l.unit_price)}원`];
  if (l.qty !== null) parts.push(`${l.qty}`);
  if (l.times !== null) parts.push(`${l.times}회`);
  return parts.join(" × ");
}

// ---------------------------------------------------------------------
// 본체
// ---------------------------------------------------------------------
export default function BudgetTab({ programYearId, canManage }: { programYearId: string; canManage: boolean }) {
  const [budget, setBudget] = useState<ProgramBudget | null>(null);
  const [loadMsg, setLoadMsg] = useState<Msg>(null);
  const [loading, startLoad] = useTransition();
  const [msg, setMsg] = useState<Msg>(null);
  // 지금 열어 둔 편집 칸 — 한 번에 하나만(줄 수정 · 새 줄 · 금액 변경).
  const [editing, setEditing] = useState<Editing>(null);

  const reload = useCallback(() => {
    startLoad(async () => {
      const res = await getProgramBudget(programYearId);
      if (!res.ok) {
        setLoadMsg({ ok: false, text: res.message });
        return;
      }
      setLoadMsg(null);
      setBudget(res.budget);
    });
  }, [programYearId]);

  useEffect(() => {
    reload();
  }, [reload]);

  const afterSave = (text: string) => {
    setEditing(null);
    setMsg({ ok: true, text });
    reload();
  };

  if (!budget) {
    return (
      <div className="space-y-2">
        {loading && <p className="text-sm text-ink-muted">예산을 불러오는 중…</p>}
        <MsgLine msg={loadMsg} />
        {loadMsg && (
          <button type="button" className={btnSecondary} onClick={reload}>
            다시 불러오기
          </button>
        )}
      </div>
    );
  }

  const locked = !!budget.budget_locked_at;
  // 확정 전에는 누구나, 확정 뒤에는 관리자만 줄을 고칩니다(금액은 '금액 변경'으로만).
  const canEditLines = !locked || canManage;

  return (
    <div className="space-y-4" aria-busy={loading || undefined}>
      <Summary budget={budget} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">
          {locked ? (
            <>
              <span className={badgeSuccess}>처음 계획 확정</span>{" "}
              <span className="text-ink-muted">
                {fmtDate(budget.budget_locked_at)}
                {budget.budget_locked_by ? ` · ${budget.budget_locked_by}` : ""} — 이제 금액은 &lsquo;금액 변경&rsquo;(사유 필수)으로만 바뀝니다.
              </span>
            </>
          ) : (
            <>
              <span className={badgeNavy}>확정 전</span>{" "}
              <span className="text-ink-muted">재직 직원 누구나 줄을 넣고 고칠 수 있습니다.</span>
            </>
          )}
        </p>
        {!locked && canManage && <LockButton budget={budget} onDone={() => afterSave("처음 계획을 확정했습니다.")} />}
      </div>
      <MsgLine msg={msg} />

      <Settings key={`${budget.budget_kind}:${budget.expected_revenue}`} budget={budget} disabled={locked && !canManage} onSaved={() => afterSave("예산 성격을 저장했습니다.")} />

      {BUDGET_SIDES.map((s) => (
        <LinesSection
          key={s.value}
          side={s.value}
          budget={budget}
          canEditLines={canEditLines}
          canManage={canManage}
          editing={editing}
          setEditing={(e) => {
            setMsg(null);
            setEditing(e);
          }}
          onSaved={afterSave}
        />
      ))}

      <ChangeHistory budget={budget} />
    </div>
  );
}

// ---------------------------------------------------------------------
// 위 요약
// ---------------------------------------------------------------------
function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "warn" }) {
  return (
    <div className="rounded-lg border border-line bg-card px-3 py-2">
      <p className="text-[11px] text-ink-muted">{label}</p>
      <p className={`mt-0.5 text-base font-semibold tabular-nums ${tone === "warn" ? "text-stamp" : "text-ink"}`}>{value}</p>
      {sub && <p className="text-[11px] text-ink-hint">{sub}</p>}
    </div>
  );
}

function Summary({ budget }: { budget: ProgramBudget }) {
  const s = budget.summary;
  const remain = s.exp_current - s.executed;
  const revenueLinked = budget.budget_kind === "revenue_linked";
  const expected = budget.expected_revenue ?? s.rev_planned;
  const over = s.revenue_over_expected ?? 0;
  return (
    <section aria-label="예산 요약" className="space-y-2">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Stat label="처음 (지출)" value={`${won(s.exp_original)}원`} />
        <Stat
          label="현재 (지출)"
          value={`${won(s.exp_current)}원`}
          sub={s.exp_current !== s.exp_original ? `처음보다 ${signed(s.exp_current - s.exp_original)}원` : undefined}
        />
        <Stat label="집행" value={`${won(s.executed)}원`} />
        <Stat label="남은 금액" value={`${won(remain)}원`} tone={remain < 0 ? "warn" : undefined} sub={remain < 0 ? "현재 예산보다 더 썼습니다" : undefined} />
        <Stat label="집행률" value={s.exec_rate === null ? "—" : `${s.exec_rate}%`} />
      </div>
      {revenueLinked && (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
          <Stat label="예상 수입" value={`${won(expected)}원`} sub={budget.expected_revenue === null ? "수입 줄 합계" : undefined} />
          <Stat label="실제 수입" value={`${won(s.revenue_received)}원`} />
        </div>
      )}
      {revenueLinked && over > 0 && (
        <p className={noticeWarning} role="status">
          예상보다 수입이 <b>{won(over)}원</b> 더 들어왔습니다 → 지출 예산을 <b>{won(over)}원</b>까지 늘릴 수 있습니다.
          자동으로 늘리지는 않습니다 — 필요하면 지출 줄의 &lsquo;금액 변경&rsquo;에서 &lsquo;수입 따라 증감&rsquo;으로 기록하세요.
        </p>
      )}
      {!revenueLinked && s.rev_planned > 0 && (
        <p className="text-xs text-ink-muted">수입 계획(수입 줄 합계): {won(s.rev_planned)}원</p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------
// 예산 성격 · 예상 수입
// ---------------------------------------------------------------------
function Settings({ budget, disabled, onSaved }: { budget: ProgramBudget; disabled: boolean; onSaved: () => void }) {
  const [kind, setKind] = useState<string>(budget.budget_kind);
  const [expected, setExpected] = useState(strOf(budget.expected_revenue));
  const [msg, setMsg] = useState<Msg>(null);
  const [saving, start] = useTransition();
  const dirty = kind !== budget.budget_kind || (kind === "revenue_linked" && expected !== strOf(budget.expected_revenue));
  useDirtyFlag("budget-settings", dirty);

  const save = () => {
    setMsg(null);
    start(async () => {
      const res = await saveBudgetSettings(budget.programYearId, {
        budget_kind: kind,
        expected_revenue: kind === "revenue_linked" ? expected || null : null,
      });
      if (!res.ok) setMsg({ ok: false, text: res.message });
      else onSaved();
    });
  };

  return (
    <section className={cardCls} aria-label="예산 성격">
      <h3 className="text-sm font-semibold text-ink">예산 성격</h3>
      <div className="mt-2 flex flex-wrap gap-4">
        {BUDGET_KINDS.map((k) => (
          <label key={k.value} className="flex items-start gap-2 text-sm text-ink-body">
            <input type="radio" name="budget-kind" value={k.value} checked={kind === k.value} disabled={disabled} onChange={() => setKind(k.value)} className="mt-1" />
            <span>
              {k.label}
              <span className="block text-[11px] text-ink-hint">{k.hint}</span>
            </span>
          </label>
        ))}
      </div>
      {kind === "revenue_linked" && (
        <label className={`${labelCls} mt-3 max-w-xs`}>
          예상 수입(원) — 비우면 수입 줄 합계
          <MoneyInput value={expected} onChange={setExpected} disabled={disabled} />
        </label>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="secondary" loading={saving} disabled={!dirty || disabled} onClick={save}>
          예산 성격 저장
        </Button>
        {disabled && <span className="text-xs text-ink-muted">확정 뒤에는 관장·부장·사업 관리 담당만 바꿀 수 있습니다.</span>}
        <MsgLine msg={msg} />
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------
// 처음 계획 확정
// ---------------------------------------------------------------------
function LockButton({ budget, onDone }: { budget: ProgramBudget; onDone: () => void }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<Msg>(null);
  const exp = budget.lines.filter((l) => l.side === "expenditure").reduce((s, l) => s + l.current_amount, 0);
  const rev = budget.lines.filter((l) => l.side === "revenue").reduce((s, l) => s + l.current_amount, 0);
  const lock = () => {
    if (
      !window.confirm(
        `처음 계획을 확정합니다.\n줄 ${budget.lines.length}개 · 지출 ${won(exp)}원 · 수입 ${won(rev)}원\n\n확정 뒤에는 금액을 줄에서 바로 고칠 수 없고, '금액 변경'(사유 필수)으로만 바뀝니다. 확정할까요?`,
      )
    )
      return;
    setMsg(null);
    start(async () => {
      const res = await lockBudget(budget.programYearId);
      if (!res.ok) setMsg({ ok: false, text: res.message });
      else onDone();
    });
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button loading={pending} onClick={lock} disabled={budget.lines.length === 0} title={budget.lines.length === 0 ? "예산 줄을 먼저 입력하세요" : undefined}>
        처음 계획 확정
      </Button>
      <MsgLine msg={msg} />
    </div>
  );
}

// ---------------------------------------------------------------------
// 예산 줄 — 지출/수입 묶음
// ---------------------------------------------------------------------
type Editing =
  | { kind: "edit"; lineId: string }
  | { kind: "add"; side: BudgetSide }
  | { kind: "change"; lineId: string }
  | null;

function LinesSection({
  side,
  budget,
  canEditLines,
  canManage,
  editing,
  setEditing,
  onSaved,
}: {
  side: BudgetSide;
  budget: ProgramBudget;
  canEditLines: boolean;
  canManage: boolean;
  editing: Editing;
  setEditing: (e: Editing) => void;
  onSaved: (text: string) => void;
}) {
  const locked = !!budget.budget_locked_at;
  const lines = budget.lines.filter((l) => l.side === side);
  const accById = useMemo(() => new Map(budget.accounts.map((a) => [a.id, a])), [budget.accounts]);
  const cur = lines.reduce((s, l) => s + l.current_amount, 0);
  const orig = lines.reduce((s, l) => s + l.original_amount, 0);
  const sideLabel = labelOf(BUDGET_SIDES, side);
  const [deleting, startDelete] = useTransition();
  const [delMsg, setDelMsg] = useState<Msg>(null);

  const remove = (l: BudgetLine) => {
    if (!window.confirm(`'${l.item_name}' 줄(${won(l.current_amount)}원)을 지울까요?`)) return;
    setDelMsg(null);
    startDelete(async () => {
      const res = await removeBudgetLine(l.id);
      if (!res.ok) setDelMsg({ ok: false, text: res.message });
      else onSaved("줄을 지웠습니다.");
    });
  };

  return (
    <section className="rounded-xl border border-line bg-card shadow-sm" aria-label={`${sideLabel} 예산 줄`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule px-4 py-2">
        <h3 className="text-sm font-semibold text-ink">
          {sideLabel}
          <span className="ml-2 text-xs font-normal text-ink-muted">
            {lines.length}줄 · 현재 {won(cur)}원{locked && orig !== cur ? ` (처음 ${won(orig)}원)` : ""}
          </span>
        </h3>
        {canEditLines && !(editing?.kind === "add" && editing.side === side) && (
          <button type="button" className="text-sm font-medium text-navy hover:underline" onClick={() => setEditing({ kind: "add", side })}>
            + {sideLabel} 줄 추가
          </button>
        )}
      </div>
      <div className="px-4">
        <MsgLine msg={delMsg} />
      </div>

      {lines.length === 0 && !(editing?.kind === "add" && editing.side === side) && (
        <p className="px-4 py-4 text-sm text-ink-muted">{sideLabel} 줄이 없습니다.</p>
      )}

      <ul className="divide-y divide-rule">
        {lines.map((l) => {
          const acc = l.account_id ? accById.get(l.account_id) : undefined;
          const isEdit = editing?.kind === "edit" && editing.lineId === l.id;
          const isChange = editing?.kind === "change" && editing.lineId === l.id;
          if (isEdit)
            return (
              <li key={l.id} className="p-3">
                <LineEditor
                  budget={budget}
                  side={side}
                  line={l}
                  locked={locked}
                  onCancel={() => setEditing(null)}
                  onSaved={() => onSaved("줄을 저장했습니다.")}
                />
              </li>
            );
          const calc = calcText(l);
          return (
            <li key={l.id} className="px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] text-ink-muted">
                    {acc ? accountLabel(acc) : <span className="text-warning">과목 미지정</span>}
                    {acc?.is_provisional && <span className={`${badgeWarning} ml-1`}>임시</span>}
                  </p>
                  <p className="font-medium text-ink">
                    {l.item_name} <span className={`${badgeNeutral} ml-1 align-middle`}>{labelOf(FUNDING_SOURCES, l.funding_source)}</span>
                  </p>
                  {(calc || l.calc_note) && (
                    <p className="mt-0.5 whitespace-pre-wrap text-xs text-ink-muted">
                      {calc && (
                        <span className="tabular-nums">
                          {locked && l.original_amount !== l.current_amount ? "처음 산출 " : ""}
                          {calc}
                        </span>
                      )}
                      {calc && l.calc_note ? " · " : ""}
                      {l.calc_note}
                    </p>
                  )}
                  {l.note && <p className="mt-0.5 text-xs text-ink-hint">메모: {l.note}</p>}
                </div>
                <div className="text-right">
                  <p className="text-base font-semibold tabular-nums text-ink">{won(l.current_amount)}원</p>
                  {locked && l.original_amount !== l.current_amount && (
                    <p className="text-[11px] tabular-nums text-ink-muted">
                      처음 {won(l.original_amount)}원 ({signed(l.current_amount - l.original_amount)})
                    </p>
                  )}
                </div>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {canEditLines && (
                  <button type="button" className="rounded border border-line px-2 py-1 text-xs text-ink-body hover:bg-surface" onClick={() => setEditing({ kind: "edit", lineId: l.id })}>
                    {locked ? "내용 수정" : "수정"}
                  </button>
                )}
                {!locked && (
                  <button type="button" className="rounded border border-line px-2 py-1 text-xs text-stamp hover:bg-stamp-soft disabled:opacity-50" disabled={deleting} onClick={() => remove(l)}>
                    삭제
                  </button>
                )}
                {locked && canManage && !isChange && (
                  <button type="button" className="rounded border border-navy px-2 py-1 text-xs font-medium text-navy hover:bg-navy-soft" onClick={() => setEditing({ kind: "change", lineId: l.id })}>
                    금액 변경
                  </button>
                )}
              </div>
              {isChange && (
                <div className="mt-2">
                  <AmountChange budget={budget} line={l} onCancel={() => setEditing(null)} onSaved={() => onSaved("금액을 바꾸고 변경 기록을 남겼습니다.")} />
                </div>
              )}
            </li>
          );
        })}
        {editing?.kind === "add" && editing.side === side && (
          <li className="p-3">
            <LineEditor budget={budget} side={side} line={null} locked={locked} onCancel={() => setEditing(null)} onSaved={() => onSaved("줄을 추가했습니다.")} />
          </li>
        )}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------
// 과목 고르기 — 그 연도 finance_accounts, 같은 구분만, 세목·목 이름으로 검색
// ---------------------------------------------------------------------
function AccountPicker({
  accounts,
  side,
  value,
  onChange,
}: {
  accounts: BudgetAccount[];
  side: BudgetSide;
  value: string;
  onChange: (id: string) => void;
}) {
  const [q, setQ] = useState("");
  const key = q.trim().replace(/\s+/g, "");
  const list = accounts.filter(
    (a) =>
      a.side === side &&
      (a.is_active || a.id === value) &&
      (!key || a.id === value || [a.semok_name ?? "", a.mok_name, a.hang_name].join("|").replace(/\s+/g, "").includes(key)),
  );
  const orgs = new Set(accounts.filter((a) => a.side === side).map((a) => a.org_unit));
  const selected = accounts.find((a) => a.id === value);
  return (
    <div className="space-y-1">
      <input className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder="세목·목 이름으로 찾기" aria-label="과목 찾기" />
      <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)} aria-label="과목">
        <option value="">(과목 미지정)</option>
        {list.map((a) => (
          <option key={a.id} value={a.id}>
            {accountLabel(a)}
            {orgs.size > 1 ? ` (${a.org_unit})` : ""}
            {a.is_provisional ? " · 임시" : ""}
            {a.is_active ? "" : " · 사용 안 함"}
          </option>
        ))}
      </select>
      {key && list.length === 0 && <p className="text-[11px] text-ink-hint">맞는 과목이 없습니다.</p>}
      {selected?.is_provisional && (
        <p className="text-[11px] text-warning">
          <span className={badgeWarning}>임시</span> 전년도에서 복사한 임시 과목입니다. 확정 과목이 나오면 다시 골라 주세요.
        </p>
      )}
      {accounts.filter((a) => a.side === side).length === 0 && <p className="text-[11px] text-ink-hint">이 연도 과목이 아직 없습니다.</p>}
    </div>
  );
}

// ---------------------------------------------------------------------
// 줄 입력·수정
// ---------------------------------------------------------------------
type LineForm = {
  side: BudgetSide;
  account_id: string;
  item_name: string;
  funding_source: string;
  unit_price: string;
  qty: string;
  times: string;
  amount: string;
  amountManual: boolean; // 금액을 직접 쳤는가(아니면 단가×인원×횟수)
  calc_note: string;
  note: string;
};

function lineFormOf(l: BudgetLine | null, side: BudgetSide): LineForm {
  if (!l)
    return {
      side,
      account_id: "",
      item_name: "",
      funding_source: side === "revenue" ? "revenue" : "district",
      unit_price: "",
      qty: "",
      times: "",
      amount: "",
      amountManual: false,
      calc_note: "",
      note: "",
    };
  const calc = calcLineAmount(l.unit_price, l.qty, l.times);
  return {
    side: l.side,
    account_id: l.account_id ?? "",
    item_name: l.item_name,
    funding_source: l.funding_source,
    unit_price: strOf(l.unit_price),
    qty: strOf(l.qty),
    times: strOf(l.times),
    amount: String(l.current_amount),
    amountManual: calc !== l.current_amount,
    calc_note: l.calc_note ?? "",
    note: l.note ?? "",
  };
}

function shownAmount(f: LineForm): string {
  if (f.amountManual) return f.amount;
  return strOf(calcLineAmount(toNum(f.unit_price), toNum(f.qty), toNum(f.times)));
}

function LineEditor({
  budget,
  side,
  line,
  locked,
  onCancel,
  onSaved,
}: {
  budget: ProgramBudget;
  side: BudgetSide;
  line: BudgetLine | null;
  locked: boolean;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const initial = useMemo(() => lineFormOf(line, side), [line, side]);
  const [f, setF] = useState<LineForm>(initial);
  const [meta, setMeta] = useState({ change_kind: "revision", reason: "", approval_doc_id: "" });
  const [msg, setMsg] = useState<Msg>(null);
  const [saving, start] = useTransition();
  const set = <K extends keyof LineForm>(k: K, v: LineForm[K]) => setF((x) => ({ ...x, [k]: v }));
  const dirty = JSON.stringify(f) !== JSON.stringify(initial) || !!meta.reason;
  useDirtyFlag("budget-line-editor", dirty);

  const isNew = line === null;
  // 확정 뒤 기존 줄 — 금액·단가·인원·횟수는 '금액 변경'으로만.
  const amountLocked = locked && !isNew;
  // 확정 뒤 새 줄 — 변경 기록(처음 0원 → 금액)을 함께 남깁니다.
  const needsMeta = locked && isNew;
  const amount = shownAmount(f);
  const calc = calcLineAmount(toNum(f.unit_price), toNum(f.qty), toNum(f.times));

  const save = () => {
    setMsg(null);
    if (!f.item_name.trim()) {
      setMsg({ ok: false, text: "항목 이름을 입력하세요." });
      return;
    }
    if (needsMeta && !meta.reason.trim()) {
      setMsg({ ok: false, text: "확정 뒤 새 줄은 추가 사유를 입력해야 합니다." });
      return;
    }
    const input = {
      side: f.side,
      account_id: f.account_id || null,
      item_name: f.item_name,
      funding_source: f.funding_source,
      unit_price: f.unit_price || null,
      qty: f.qty || null,
      times: f.times || null,
      amount: amount || null,
      calc_note: f.calc_note || null,
      note: f.note || null,
    };
    start(async () => {
      const res = line
        ? await saveBudgetLine(line.id, input)
        : await addBudgetLine(budget.programYearId, input, needsMeta ? { ...meta, approval_doc_id: meta.approval_doc_id || null } : null);
      if (!res.ok) setMsg({ ok: false, text: res.message });
      else onSaved();
    });
  };

  return (
    <div className={`${blockCls} space-y-3`}>
      <p className="text-sm font-semibold text-ink">
        {isNew ? `${labelOf(BUDGET_SIDES, f.side)} 줄 추가` : `줄 ${locked ? "내용 " : ""}수정`}
        {needsMeta && <span className="ml-2 text-xs font-normal text-warning">확정 뒤 추가 — 처음 계획에는 0원으로 남고 변경 기록이 생깁니다.</span>}
      </p>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className={labelCls}>
          구분
          <select
            className={inputCls}
            value={f.side}
            disabled={locked && !isNew}
            onChange={(e) => setF((x) => ({ ...x, side: e.target.value as BudgetSide, account_id: "" }))}
          >
            {BUDGET_SIDES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <div className={labelCls}>
          과목({budget.fiscalYear}년)
          <AccountPicker accounts={budget.accounts} side={f.side} value={f.account_id} onChange={(id) => set("account_id", id)} />
        </div>
        <label className={labelCls}>
          항목
          <input className={inputCls} value={f.item_name} onChange={(e) => set("item_name", e.target.value)} placeholder="예: 강사비, 재료비, 참가비" />
        </label>
        <label className={labelCls}>
          재원
          <select className={inputCls} value={f.funding_source} onChange={(e) => set("funding_source", e.target.value)}>
            {FUNDING_SOURCES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {amountLocked && line ? (
        <p className="text-sm text-ink-body">
          금액 <b className="tabular-nums">{won(line.current_amount)}원</b>
          {calcText(line) && <span className="text-xs text-ink-muted"> ({calcText(line)})</span>}
          <span className="block text-[11px] text-ink-hint">확정 뒤 금액은 &lsquo;금액 변경&rsquo;으로만 바꿉니다.</span>
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <label className={labelCls}>
            단가(원)
            <MoneyInput value={f.unit_price} onChange={(v) => set("unit_price", v)} placeholder="" />
          </label>
          <label className={labelCls}>
            인원·수량
            <input className={`${inputCls} text-right tabular-nums`} inputMode="decimal" value={f.qty} onChange={(e) => set("qty", decimalOnly(e.target.value))} />
          </label>
          <label className={labelCls}>
            횟수
            <input className={`${inputCls} text-right tabular-nums`} inputMode="decimal" value={f.times} onChange={(e) => set("times", decimalOnly(e.target.value))} />
          </label>
          <label className={labelCls}>
            금액(원){f.amountManual ? " · 직접 입력" : calc !== null ? " · 자동 계산" : ""}
            <MoneyInput value={amount} onChange={(v) => setF((x) => ({ ...x, amount: v, amountManual: true }))} />
            {f.amountManual && calc !== null && Number(f.amount || 0) !== calc && (
              <button type="button" className="mt-1 text-[11px] text-navy hover:underline" onClick={() => setF((x) => ({ ...x, amountManual: false }))}>
                자동 계산({won(calc)}원)으로
              </button>
            )}
          </label>
        </div>
      )}

      <label className={labelCls}>
        산출 근거
        <textarea className={inputCls} rows={2} value={f.calc_note} onChange={(e) => set("calc_note", e.target.value)} placeholder="예: 외부강사 2시간 × 8회기, 1인 재료 키트" />
      </label>
      <label className={labelCls}>
        메모
        <input className={inputCls} value={f.note} onChange={(e) => set("note", e.target.value)} />
      </label>

      {needsMeta && <MetaFields budget={budget} meta={meta} setMeta={setMeta} allowTransfer={false} />}

      <div className="flex flex-wrap items-center gap-2">
        <Button loading={saving} onClick={save} disabled={!f.item_name.trim()}>
          {isNew ? "추가" : "저장"}
        </Button>
        <button type="button" className={btnSecondary} onClick={onCancel} disabled={saving}>
          취소
        </button>
        <MsgLine msg={msg} />
      </div>
    </div>
  );
}

// 변경 종류 · 사유(필수) · 결재 문서(선택)
type Meta = { change_kind: string; reason: string; approval_doc_id: string };
function MetaFields({
  budget,
  meta,
  setMeta,
  allowTransfer,
}: {
  budget: ProgramBudget;
  meta: Meta;
  setMeta: (m: Meta) => void;
  allowTransfer: boolean;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      <label className={labelCls}>
        변경 종류
        <select className={inputCls} value={meta.change_kind} onChange={(e) => setMeta({ ...meta, change_kind: e.target.value })}>
          {CHANGE_KINDS.filter((k) => allowTransfer || k.value !== "transfer").map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </select>
      </label>
      <label className={labelCls}>
        결재 문서(선택)
        <select className={inputCls} value={meta.approval_doc_id} onChange={(e) => setMeta({ ...meta, approval_doc_id: e.target.value })}>
          <option value="">(없음)</option>
          {budget.approvalDocs.map((d) => (
            <option key={d.id} value={d.id}>
              {d.label}
            </option>
          ))}
        </select>
        {budget.approvalDocs.length === 0 && <span className="mt-1 block text-[11px] text-ink-hint">{budget.fiscalYear}년 결재 문서가 아직 없습니다.</span>}
      </label>
      <label className={`${labelCls} md:col-span-2`}>
        사유 (필수)
        <textarea className={inputCls} rows={2} value={meta.reason} onChange={(e) => setMeta({ ...meta, reason: e.target.value })} placeholder="예: 참가 인원 증가로 재료비 증액" />
      </label>
    </div>
  );
}

// ---------------------------------------------------------------------
// 확정 뒤 금액 변경(관리자)
// ---------------------------------------------------------------------
function AmountChange({
  budget,
  line,
  onCancel,
  onSaved,
}: {
  budget: ProgramBudget;
  line: BudgetLine;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [after, setAfter] = useState(String(line.current_amount));
  const [useCalc, setUseCalc] = useState(false);
  const [unit, setUnit] = useState(strOf(line.unit_price));
  const [qty, setQty] = useState(strOf(line.qty));
  const [times, setTimes] = useState(strOf(line.times));
  const [meta, setMeta] = useState<Meta>({ change_kind: "revision", reason: "", approval_doc_id: "" });
  const [counterpart, setCounterpart] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  const [saving, start] = useTransition();

  const calc = calcLineAmount(toNum(unit), toNum(qty), toNum(times));
  const afterNum = useCalc ? calc ?? 0 : Number(after || 0);
  const delta = afterNum - line.current_amount;
  const others = budget.lines.filter((l) => l.side === line.side && l.id !== line.id);
  const other = others.find((l) => l.id === counterpart);
  const dirty = afterNum !== line.current_amount || !!meta.reason;
  useDirtyFlag("budget-amount-change", dirty);

  const save = () => {
    setMsg(null);
    if (!meta.reason.trim()) {
      setMsg({ ok: false, text: "변경 사유를 입력하세요." });
      return;
    }
    if (meta.change_kind === "transfer" && !counterpart) {
      setMsg({ ok: false, text: "금액을 주고받을 상대 줄을 고르세요." });
      return;
    }
    start(async () => {
      const res = await changeBudgetAmount(line.id, {
        after_amount: afterNum,
        expected_before: line.current_amount,
        change_kind: meta.change_kind,
        reason: meta.reason,
        approval_doc_id: meta.approval_doc_id || null,
        counterpart_line_id: meta.change_kind === "transfer" ? counterpart : null,
      });
      if (!res.ok) setMsg({ ok: false, text: res.message });
      else onSaved();
    });
  };

  return (
    <div className={`${blockCls} space-y-3`}>
      <p className="text-sm font-semibold text-ink">금액 변경 — {line.item_name}</p>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <div className="text-sm text-ink-body">
          <span className={labelCls}>지금 금액</span>
          <p className="mt-2 font-semibold tabular-nums">{won(line.current_amount)}원</p>
        </div>
        <label className={labelCls}>
          바뀔 금액(원)
          {useCalc ? (
            <p className="mt-2 text-sm font-semibold tabular-nums text-ink">{calc === null ? "—" : `${won(calc)}원`}</p>
          ) : (
            <MoneyInput value={after} onChange={setAfter} />
          )}
        </label>
        <div className="text-sm">
          <span className={labelCls}>차이</span>
          <p className={`mt-2 font-semibold tabular-nums ${delta < 0 ? "text-stamp" : delta > 0 ? "text-success" : "text-ink-muted"}`}>{signed(delta)}원</p>
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm text-ink-body">
        <input type="checkbox" checked={useCalc} onChange={(e) => setUseCalc(e.target.checked)} />
        단가 × 인원 × 횟수로 바뀔 금액 계산(줄의 단가·인원·횟수 칸은 처음 계획 그대로 둡니다)
      </label>
      {useCalc && (
        <div className="grid grid-cols-3 gap-3">
          <label className={labelCls}>
            단가(원)
            <MoneyInput value={unit} onChange={setUnit} placeholder="" />
          </label>
          <label className={labelCls}>
            인원·수량
            <input className={`${inputCls} text-right tabular-nums`} inputMode="decimal" value={qty} onChange={(e) => setQty(decimalOnly(e.target.value))} />
          </label>
          <label className={labelCls}>
            횟수
            <input className={`${inputCls} text-right tabular-nums`} inputMode="decimal" value={times} onChange={(e) => setTimes(decimalOnly(e.target.value))} />
          </label>
        </div>
      )}

      <MetaFields budget={budget} meta={meta} setMeta={setMeta} allowTransfer={others.length > 0} />

      {meta.change_kind === "transfer" && (
        <label className={labelCls}>
          상대 줄 — 이 줄이 늘어난 만큼 줄고, 줄어든 만큼 늘어납니다
          <select className={inputCls} value={counterpart} onChange={(e) => setCounterpart(e.target.value)}>
            <option value="">선택</option>
            {others.map((l) => (
              <option key={l.id} value={l.id}>
                {l.item_name} ({won(l.current_amount)}원)
              </option>
            ))}
          </select>
          {other && (
            <span className={`mt-1 block text-[11px] ${other.current_amount - delta < 0 ? "text-stamp" : "text-ink-muted"}`}>
              {other.item_name}: {won(other.current_amount)}원 → {won(other.current_amount - delta)}원
            </span>
          )}
        </label>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button loading={saving} onClick={save} disabled={delta === 0 || !meta.reason.trim() || (useCalc && calc === null)}>
          변경 기록하고 적용
        </Button>
        <button type="button" className={btnSecondary} onClick={onCancel} disabled={saving}>
          취소
        </button>
        <MsgLine msg={msg} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------
// 변경 기록
// ---------------------------------------------------------------------
function ChangeHistory({ budget }: { budget: ProgramBudget }) {
  const lineById = useMemo(() => new Map(budget.lines.map((l) => [l.id, l])), [budget.lines]);
  const docById = useMemo(() => new Map(budget.approvalDocs.map((d) => [d.id, d.label])), [budget.approvalDocs]);
  return (
    <section className={cardCls} aria-label="변경 기록">
      <h3 className="text-sm font-semibold text-ink">
        변경 기록 <span className="text-xs font-normal text-ink-muted">{budget.changes.length}건</span>
      </h3>
      {budget.changes.length === 0 ? (
        <p className="mt-2 text-sm text-ink-muted">
          {budget.budget_locked_at ? "아직 금액 변경이 없습니다." : "처음 계획을 확정한 뒤의 금액 변경이 여기에 쌓입니다."}
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-rule">
          {budget.changes.map((c) => {
            const l = c.line_id ? lineById.get(c.line_id) : undefined;
            const d = c.after_amount - c.before_amount;
            return (
              <li key={c.id} className="py-2 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium text-ink">
                    {l ? `${l.item_name}` : "(지운 줄)"}
                    {l && <span className="ml-1 text-xs font-normal text-ink-muted">{labelOf(BUDGET_SIDES, l.side)}</span>}
                    <span className={`${badgeNavy} ml-2 align-middle`}>{labelOf(CHANGE_KINDS, c.change_kind)}</span>
                  </span>
                  <span className="tabular-nums text-ink-body">
                    {won(c.before_amount)} → <b>{won(c.after_amount)}</b>원{" "}
                    <span className={d < 0 ? "text-stamp" : "text-success"}>({signed(d)})</span>
                  </span>
                </div>
                <p className="mt-0.5 whitespace-pre-wrap text-xs text-ink-body">사유: {c.reason}</p>
                <p className="mt-0.5 text-[11px] text-ink-hint">
                  {fmtDate(c.changed_at)}
                  {c.changed_by_name ? ` · ${c.changed_by_name}` : ""}
                  {c.approval_doc_id ? ` · 결재: ${docById.get(c.approval_doc_id) ?? "문서"}` : ""}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
