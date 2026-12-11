"use client";

// [분류] 탭 — 그 해 분류(business_year_goals) 목록·수정·추가.
//   이름·구분·순서·메모 수정과 추가는 재직 직원 누구나, 사용 중지·삭제는 canManage 만.
//   사업이 붙은 분류는 삭제 대신 사용 중지만(서버에서도 막음).
//   추가할 때 같은 이름의 사업실적 분야(business_categories)가 없으면 서버가 만들어 연결합니다.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Button from "@/app/components/Button";
import { badgeNeutral, badgeSuccess, cardCls, inputCls, labelCls } from "@/lib/ui";
import { GOAL_KINDS, labelOf } from "@/lib/businessYearOptions";
import type { BusinessYearData, YearGoal } from "@/lib/businessYearData";
import { addGoal, removeGoal, saveGoal, setGoalActive } from "./actions";
import { LocalPager, MsgLine, PAGE_SIZE, setQuery, useQueryParams, useDirtyFlag, type Msg } from "./shared";

type GoalForm = { name: string; goal_kind: string; sort_order: string; note: string };

const formOf = (g: YearGoal): GoalForm => ({
  name: g.name,
  goal_kind: g.goal_kind,
  sort_order: String(g.sort_order),
  note: g.note ?? "",
});

export default function GoalsTab({ data, canManage }: { data: BusinessYearData; canManage: boolean }) {
  // 쪽 번호 = ?gpage= (연도별 사업 목록의 ?page 와 따로).
  const sp = useQueryParams();
  const gp = Number(sp?.get("gpage"));
  const page = Number.isInteger(gp) && gp > 0 ? gp : 1;
  const setPage = (p: number) => setQuery({ gpage: p > 1 ? String(p) : null }, "push");
  const [adding, setAdding] = useState(false);
  const goals = data.goals;
  const last = Math.max(1, Math.ceil(goals.length / PAGE_SIZE));
  const cur = Math.min(page, last);
  const rows = goals.slice((cur - 1) * PAGE_SIZE, cur * PAGE_SIZE);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-muted">
          {data.year}년 분류 {goals.length}개 · 전략목표 {goals.filter((g) => g.goal_kind === "strategy").length} · 지원{" "}
          {goals.filter((g) => g.goal_kind === "support").length}
        </p>
        <Button variant={adding ? "secondary" : "primary"} onClick={() => setAdding((v) => !v)}>
          {adding ? "추가 닫기" : "+ 분류 추가"}
        </Button>
      </div>

      {adding && <AddGoal year={data.year} nextOrder={goals.reduce((m, g) => Math.max(m, g.sort_order), 0) + 1} onDone={() => setAdding(false)} />}

      {goals.length === 0 ? (
        <p className={`${cardCls} text-center text-sm text-ink-muted`}>{data.year}년 분류가 아직 없습니다.</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((g) => (
            <GoalRow key={g.id} goal={g} canManage={canManage} />
          ))}
        </ul>
      )}
      <LocalPager total={goals.length} page={cur} onPage={setPage} />
    </div>
  );
}

function GoalFields({ value, onChange }: { value: GoalForm; onChange: (v: GoalForm) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
      <label className={`${labelCls} col-span-2 md:col-span-3`}>
        이름
        <input className={inputCls} value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} />
      </label>
      <label className={labelCls}>
        구분
        <select className={inputCls} value={value.goal_kind} onChange={(e) => onChange({ ...value, goal_kind: e.target.value })}>
          {GOAL_KINDS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </select>
      </label>
      <label className={labelCls}>
        순서
        <input
          className={inputCls}
          inputMode="numeric"
          value={value.sort_order}
          onChange={(e) => onChange({ ...value, sort_order: e.target.value.replace(/[^0-9-]/g, "") })}
        />
      </label>
      <label className={`${labelCls} col-span-2 md:col-span-6`}>
        메모
        <input className={inputCls} value={value.note} onChange={(e) => onChange({ ...value, note: e.target.value })} />
      </label>
    </div>
  );
}

function AddGoal({ year, nextOrder, onDone }: { year: number; nextOrder: number; onDone: () => void }) {
  const router = useRouter();
  const [form, setForm] = useState<GoalForm>({ name: "", goal_kind: "strategy", sort_order: String(nextOrder), note: "" });
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const submit = () => {
    setMsg(null);
    start(async () => {
      const res = await addGoal(year, { ...form, sort_order: form.sort_order || null, note: form.note || null });
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      router.refresh();
      onDone();
    });
  };
  return (
    <section className={cardCls} aria-label="분류 추가">
      <h3 className="mb-3 text-sm font-semibold text-ink">{year}년 분류 추가</h3>
      <GoalFields value={form} onChange={setForm} />
      <p className="mt-2 text-[11px] text-ink-hint">
        사업실적 화면의 분야에 같은 이름이 없으면 함께 만들어 연결합니다(사업실적 화면이 계속 동작하도록).
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button loading={pending} onClick={submit} disabled={!form.name.trim()}>
          추가
        </Button>
        <MsgLine msg={msg} />
      </div>
    </section>
  );
}

function GoalRow({ goal, canManage }: { goal: YearGoal; canManage: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<GoalForm>(() => formOf(goal));
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  useDirtyFlag(`goal-${goal.id}`, editing && JSON.stringify(form) !== JSON.stringify(formOf(goal)));

  const run = (fn: () => Promise<{ ok: true } | { ok: false; message: string }>, after?: () => void) => {
    setMsg(null);
    start(async () => {
      const res = await fn();
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      after?.();
      router.refresh();
    });
  };

  return (
    <li className={`${cardCls} ${goal.is_active ? "" : "opacity-70"}`}>
      {editing ? (
        <>
          <GoalFields value={form} onChange={setForm} />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              loading={pending}
              disabled={!form.name.trim()}
              onClick={() =>
                run(
                  () => saveGoal(goal.id, { ...form, sort_order: form.sort_order || "0", note: form.note || null }),
                  () => setEditing(false),
                )
              }
            >
              저장
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setForm(formOf(goal));
                setEditing(false);
              }}
            >
              취소
            </Button>
            <MsgLine msg={msg} />
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="font-medium text-ink">
              <span className="mr-2 text-xs tabular-nums text-ink-hint">{goal.sort_order}</span>
              {goal.name}
            </p>
            <p className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-ink-muted">
              <span className={goal.goal_kind === "strategy" ? badgeSuccess : badgeNeutral}>
                {labelOf(GOAL_KINDS, goal.goal_kind)}
              </span>
              <span>사업 {goal.program_count}개</span>
              {!goal.is_active && <span className={badgeNeutral}>사용 안 함</span>}
              {!goal.legacy_category_id && <span className="text-warning">· 사업실적 분야 연결 없음</span>}
              {goal.note && <span>· {goal.note}</span>}
            </p>
            <MsgLine msg={msg} />
          </div>
          <div className="flex flex-wrap gap-1">
            <Button
              variant="secondary"
              onClick={() => {
                setForm(formOf(goal));
                setEditing(true);
              }}
            >
              수정
            </Button>
            {canManage && (
              <Button variant="secondary" loading={pending} onClick={() => run(() => setGoalActive(goal.id, !goal.is_active))}>
                {goal.is_active ? "사용 중지" : "다시 사용"}
              </Button>
            )}
            {canManage && goal.program_count === 0 && (
              <Button
                variant="danger"
                loading={pending}
                onClick={() => {
                  if (window.confirm(`분류 '${goal.name}' 을(를) 삭제할까요?`)) run(() => removeGoal(goal.id));
                }}
              >
                삭제
              </Button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
