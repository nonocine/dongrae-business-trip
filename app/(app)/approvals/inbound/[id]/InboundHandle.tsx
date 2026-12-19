"use client";

// 수신공문 처리 — 공람으로 처리 / 결재 올리기 / 담당 바꾸기 / 공문 아님.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { btnDanger, btnPrimary, btnSecondary, cardCls, inputCls, labelCls, noticeError } from "@/lib/ui";
import { circulateAction, dismissAction, reassignAction, submitAction } from "../actions";

type S = { id: string; name: string; rank: string | null };

function Picker({ staff, value, onChange, ordered }: { staff: S[]; value: string[]; onChange: (v: string[]) => void; ordered?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {staff.map((s) => {
        const i = value.indexOf(s.id);
        const on = i >= 0;
        return (
          <button
            key={s.id}
            type="button"
            onClick={() => onChange(on ? value.filter((x) => x !== s.id) : [...value, s.id])}
            className={`rounded-full border px-2.5 py-1 text-xs ${on ? "border-navy bg-navy text-white" : "border-line bg-card text-ink-body hover:bg-surface"}`}
          >
            {ordered && on ? `${i + 1}. ` : ""}
            {s.name}
            {s.rank ? ` ${s.rank}` : ""}
          </button>
        );
      })}
    </div>
  );
}

// 결재선 — 고른 순서대로 위 줄에 '1 → 2 → 3', 아래는 더할 수 있는 사람.
function OrderedPicker({ staff, value, onChange }: { staff: S[]; value: string[]; onChange: (v: string[]) => void }) {
  const byId = new Map(staff.map((s) => [s.id, s]));
  return (
    <div className="space-y-2">
      <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-lg border border-dashed border-navy/40 bg-navy-soft/30 p-2">
        {value.length === 0 && <span className="text-xs text-ink-muted">아래에서 결재할 사람을 순서대로 누르세요.</span>}
        {value.map((id, i) => {
          const p = byId.get(id);
          return (
            <span key={id} className="inline-flex items-center gap-1">
              {i > 0 && <span className="text-ink-hint">→</span>}
              <span className="inline-flex items-center gap-1 rounded-full bg-navy px-2.5 py-1 text-xs font-semibold text-white">
                <span className="grid h-4 w-4 place-items-center rounded-full bg-white text-[10px] font-bold text-navy">{i + 1}</span>
                {p?.name} {p?.rank ?? ""}
                <button type="button" aria-label={`${p?.name} 빼기`} className="ml-0.5 opacity-80 hover:opacity-100" onClick={() => onChange(value.filter((x) => x !== id))}>
                  ✕
                </button>
              </span>
            </span>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {staff
          .filter((s) => !value.includes(s.id))
          .map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onChange([...value, s.id])}
              className="rounded-full border border-line bg-card px-2.5 py-1 text-xs text-ink-body hover:bg-surface"
            >
              + {s.name}
              {s.rank ? ` ${s.rank}` : ""}
            </button>
          ))}
      </div>
    </div>
  );
}

export default function InboundHandle({
  docId,
  isOwner,
  ownerId,
  staff,
  allStaff,
  defaultApprovers,
}: {
  docId: string;
  isOwner: boolean;
  ownerId: string;
  staff: S[];
  allStaff: S[];
  defaultApprovers: string[];
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"circulate" | "submit" | "reassign" | "dismiss">(isOwner ? "circulate" : "reassign");
  const [viewers, setViewers] = useState<string[]>([]);
  const [approvers, setApprovers] = useState<string[]>(defaultApprovers);
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const run = (fn: () => Promise<{ ok: boolean; message?: string }>, after?: () => void) => {
    setErr(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) setErr(r.message ?? "처리하지 못했습니다.");
      else {
        after?.();
        router.refresh();
      }
    });
  };

  const tab = (k: typeof mode, label: string, show = true) =>
    show ? (
      <button
        key={k}
        type="button"
        onClick={() => setMode(k)}
        className={`rounded-md px-3 py-1.5 text-sm ${mode === k ? "bg-navy font-semibold text-white" : "bg-surface text-ink-body hover:bg-navy-soft"}`}
      >
        {label}
      </button>
    ) : null;

  return (
    <section className={`${cardCls} space-y-3 border-2 border-navy/40`}>
      <p className="text-sm font-bold text-navy">처리하기</p>
      <div className="flex flex-wrap gap-2">
        {tab("circulate", "공람으로 처리", isOwner)}
        {tab("submit", "결재 올리기", isOwner)}
        {tab("reassign", "담당 바꾸기")}
        {tab("dismiss", "공문 아님")}
      </div>

      {mode === "circulate" && (
        <div className="space-y-2">
          <p className="text-xs text-ink-muted">
            결재 없이 담당이 접수를 끝내고, 고른 사람에게 공람(열람 알림)을 보냅니다. 처리하면 접수번호가 붙습니다. 아무도 고르지 않으면 접수만 합니다.
          </p>
          <span className={labelCls}>공람할 사람</span>
          <Picker staff={staff} value={viewers} onChange={setViewers} />
          <button type="button" className={btnPrimary} disabled={pending} onClick={() => run(() => circulateAction(docId, viewers))}>
            {pending ? "처리 중…" : `공람으로 접수 완료${viewers.length ? ` (${viewers.length}명)` : ""}`}
          </button>
        </div>
      )}

      {mode === "submit" && (
        <div className="space-y-2">
          <p className="text-xs text-ink-muted">누른 순서가 결재 순서입니다(기본은 직급 기준 팀장→부장→관장). 결재가 끝나면 접수번호가 붙고 공람자에게 알림이 갑니다.</p>
          <span className={labelCls}>결재 순서</span>
          <OrderedPicker staff={staff} value={approvers} onChange={setApprovers} />
          <span className={labelCls}>공람(완료 후 알림)</span>
          <Picker staff={staff.filter((s) => !approvers.includes(s.id))} value={viewers} onChange={setViewers} />
          <button
            type="button"
            className={btnPrimary}
            disabled={pending || approvers.length === 0}
            onClick={() => run(() => submitAction(docId, approvers, viewers), () => router.push(`/approvals/${docId}`))}
          >
            {pending ? "올리는 중…" : "결재 올리기"}
          </button>
        </div>
      )}

      {mode === "reassign" && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-[12rem]">
            <span className={labelCls}>새 담당자</span>
            <select className={inputCls} value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">고르세요</option>
              {allStaff
                .filter((s) => s.id !== ownerId)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.rank ? ` ${s.rank}` : ""}
                  </option>
                ))}
            </select>
          </label>
          <button
            type="button"
            className={btnSecondary}
            disabled={pending || !to}
            onClick={() => run(() => reassignAction(docId, to), () => (isOwner ? router.push("/approvals/inbound") : undefined))}
          >
            담당 넘기기
          </button>
        </div>
      )}

      {mode === "dismiss" && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-[16rem] flex-1">
            <span className={labelCls}>이유(선택)</span>
            <input className={inputCls} value={reason} placeholder="예: 광고 메일, 같은 공문 중복" onChange={(e) => setReason(e.target.value)} />
          </label>
          <button type="button" className={btnDanger} disabled={pending} onClick={() => run(() => dismissAction(docId, reason))}>
            공문 아님으로 빼기
          </button>
        </div>
      )}

      {err && <p className={noticeError}>{err}</p>}
    </section>
  );
}
