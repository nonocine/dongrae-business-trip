"use client";

// 기관방문 대장 목록 — 일괄 처리(2026-12).
//   VisitBulkProvider 가 선택 상태를 들고, 서버에서 그린 표 안에 체크박스·상태 상자를 끼웁니다.
//   [방문함으로][취소로][노쇼로][시험으로] → 확인 창(건수) → bulkSetInstitutionVisitStatus.
//   줄마다 상태 선택 상자 → 같은 액션(id 1개), 상세에 들어가지 않고 바로 바꿈.

import { createContext, useContext, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { bulkSetInstitutionVisitStatus } from "@/app/(app)/institution-visits/actions";
import { VISIT_STATUSES, VISIT_STATUS_LABEL, type VisitStatus } from "@/lib/erp/institutionClassify";
import { btnSecondary, noticeError, noticeSuccess, noticeWarning } from "@/lib/ui";

type Msg = { kind: "ok" | "warn" | "err"; text: string };

type Ctx = {
  selected: Set<number>;
  toggle: (id: number, on: boolean) => void;
  setMany: (ids: number[], on: boolean) => void;
  clear: () => void;
  run: (ids: number[], status: VisitStatus) => void;
  pending: boolean;
  disabled: boolean;
  msg: Msg | null;
};

const BulkCtx = createContext<Ctx | null>(null);

function useBulk(): Ctx {
  const c = useContext(BulkCtx);
  if (!c) throw new Error("VisitBulkProvider 안에서만 씁니다.");
  return c;
}

export function VisitBulkProvider({ disabled, children }: { disabled: boolean; children: ReactNode }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [msg, setMsg] = useState<Msg | null>(null);
  const [pending, start] = useTransition();

  const toggle = (id: number, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const setMany = (ids: number[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const clear = () => setSelected(new Set());

  const run = (ids: number[], status: VisitStatus) => {
    if (disabled || ids.length === 0) return;
    setMsg(null);
    start(async () => {
      const r = await bulkSetInstitutionVisitStatus(ids, status);
      if (!r.ok) return setMsg({ kind: "err", text: r.message });
      const label = VISIT_STATUS_LABEL[status];
      setMsg(
        r.resultNote
          ? {
              kind: "warn",
              text: `${r.updated}건을 '${label}'(으)로 바꿨습니다. 사업실적: ${r.resultNote}`,
            }
          : {
              kind: "ok",
              text: `${r.updated}건을 '${label}'(으)로 바꿨습니다.`,
            },
      );
      setSelected((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      router.refresh();
    });
  };

  return <BulkCtx.Provider value={{ selected, toggle, setMany, clear, run, pending, disabled, msg }}>{children}</BulkCtx.Provider>;
}

const BULK_ACTIONS: { status: VisitStatus; label: string }[] = [
  { status: "visited", label: "방문함으로" },
  { status: "cancelled", label: "취소로" },
  { status: "no_show", label: "노쇼로" },
  { status: "test", label: "시험으로" },
];

// 선택하면 목록 위에 뜨는 버튼 줄 + 처리 결과.
export function VisitBulkToolbar() {
  const { selected, run, clear, pending, disabled, msg } = useBulk();
  const n = selected.size;
  return (
    <>
      {n > 0 && (
        <div
          className="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-line bg-navy-soft px-3 py-2"
          role="region"
          aria-label="일괄 처리"
        >
          <span className="text-sm font-semibold text-navy">{n}건 선택</span>
          {BULK_ACTIONS.map((a) => (
            <button
              key={a.status}
              type="button"
              className={btnSecondary}
              disabled={pending || disabled}
              onClick={() => {
                const extra =
                  a.status === "visited" ? "\n실제 인원을 적지 않은 신청은 신청 글자에서 읽은 인원으로 사업실적에 들어갑니다." : "";
                if (!confirm(`선택한 ${n}건을 '${VISIT_STATUS_LABEL[a.status]}'(으)로 바꿀까요?${extra}`)) return;
                run([...selected], a.status);
              }}
            >
              {a.label}
            </button>
          ))}
          <button type="button" className="text-xs text-ink-muted underline" disabled={pending} onClick={clear}>
            선택 해제
          </button>
          {pending && <span className="text-xs text-ink-muted">처리 중…</span>}
        </div>
      )}
      {msg && <p className={`mb-2 ${msg.kind === "ok" ? noticeSuccess : msg.kind === "warn" ? noticeWarning : noticeError}`}>{msg.text}</p>}
    </>
  );
}

// 지금 페이지 전체 선택.
export function VisitSelectAll({ ids, className }: { ids: number[]; className?: string }) {
  const { selected, setMany, disabled } = useBulk();
  const all = ids.length > 0 && ids.every((id) => selected.has(id));
  const some = ids.some((id) => selected.has(id));
  return (
    <input
      type="checkbox"
      className={className ?? "h-4 w-4 accent-navy"}
      aria-label="이 페이지 전체 선택"
      title="이 페이지 전체 선택"
      disabled={disabled}
      checked={all}
      ref={(el) => {
        if (el) el.indeterminate = some && !all;
      }}
      onChange={(e) => setMany(ids, e.target.checked)}
    />
  );
}

export function VisitRowCheckbox({ id, name }: { id: number; name: string }) {
  const { selected, toggle, disabled } = useBulk();
  return (
    <input
      type="checkbox"
      className="h-4 w-4 accent-navy"
      aria-label={`${name} 선택`}
      disabled={disabled}
      checked={selected.has(id)}
      onChange={(e) => toggle(id, e.target.checked)}
    />
  );
}

// 줄마다 상태 바로 바꾸기.
export function VisitRowStatusSelect({ id, name, status }: { id: number; name: string; status: VisitStatus }) {
  const { run, pending, disabled } = useBulk();
  return (
    <select
      className="h-7 rounded border border-line bg-card px-1 text-xs text-ink-body"
      aria-label={`${name} 방문 상태`}
      value={status}
      disabled={pending || disabled}
      onChange={(e) => {
        const next = e.target.value as VisitStatus;
        if (next !== status) run([id], next);
      }}
    >
      {VISIT_STATUSES.map((s) => (
        <option key={s} value={s}>
          {VISIT_STATUS_LABEL[s]}
        </option>
      ))}
    </select>
  );
}
