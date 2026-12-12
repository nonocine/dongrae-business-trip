"use client";

// 회차 상세 > [일정] — 세부 일정(날짜·시간·장소·계획·일지·강사) 추가·수정·삭제.
//   인원수형 회차면 일정마다 청소년 남·여, 성인 남·여 숫자를 넣습니다(실인원 = 가장 많은 날, 연인원 = 합계).
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Button from "@/app/components/Button";
import { blockCls, btnSecondary, cardCls, inputCls, labelCls } from "@/lib/ui";
import {
  headcountTotal,
  type InstructorOption,
  type Round,
  type RoundSession,
  type SessionInput,
} from "@/lib/businessRoundOptions";
import { addSession, removeSession, saveSession } from "../../roundActions";
import { MoneyInput, MsgLine, clearUnsaved, digitsOf, useDirtyFlag, type Msg } from "../../shared";

type SForm = {
  session_date: string;
  time_start: string;
  time_end: string;
  place: string;
  plan_content: string;
  log_content: string;
  instructor_id: string;
  youth_male: string;
  youth_female: string;
  other_male: string;
  other_female: string;
};

function sFormOf(s: RoundSession | null, round: Round): SForm {
  return {
    session_date: s?.session_date ?? round.start_date ?? "",
    time_start: s?.time_start ?? "",
    time_end: s?.time_end ?? "",
    place: s?.place ?? round.place ?? "",
    plan_content: s?.plan_content ?? "",
    log_content: s?.log_content ?? "",
    instructor_id: s?.instructor_id ?? "",
    youth_male: digitsOf(s?.youth_male),
    youth_female: digitsOf(s?.youth_female),
    other_male: digitsOf(s?.other_male),
    other_female: digitsOf(s?.other_female),
  };
}

function toInput(f: SForm): SessionInput {
  return {
    session_date: f.session_date || null,
    time_start: f.time_start || null,
    time_end: f.time_end || null,
    place: f.place || null,
    plan_content: f.plan_content || null,
    log_content: f.log_content || null,
    instructor_id: f.instructor_id || null,
    youth_male: f.youth_male || null,
    youth_female: f.youth_female || null,
    other_male: f.other_male || null,
    other_female: f.other_female || null,
  };
}

const fmtDate = (d: string | null) => {
  if (!d) return "날짜 없음";
  const dt = new Date(`${d}T00:00:00`);
  const w = "일월화수목금토"[dt.getDay()];
  return `${d.replaceAll("-", ".")}(${w})`;
};

export default function SessionsTab({
  round,
  sessions,
  instructors,
}: {
  round: Round;
  sessions: RoundSession[];
  instructors: InstructorOption[];
}) {
  // 지금 열어 둔 편집 칸 — "new" 또는 일정 id. 한 번에 하나만.
  const [editing, setEditing] = useState<string | null>(null);
  const headcount = round.count_mode === "headcount";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-muted">
          세부 일정 {sessions.length}개{headcount ? " · 인원수형: 일정마다 인원 숫자를 넣습니다" : ""}
        </p>
        {editing !== "new" && (
          <Button onClick={() => setEditing("new")} disabled={editing !== null}>
            + 일정 추가
          </Button>
        )}
      </div>

      {editing === "new" && (
        <SessionEditor round={round} session={null} instructors={instructors} onClose={() => setEditing(null)} />
      )}

      {sessions.length === 0 && editing !== "new" && (
        <p className={`${cardCls} text-center text-sm text-ink-muted`}>아직 일정이 없습니다. [+ 일정 추가]로 운영 날짜를 넣으세요.</p>
      )}

      <ul className="space-y-2">
        {sessions.map((s, i) =>
          editing === s.id ? (
            <li key={s.id}>
              <SessionEditor round={round} session={s} instructors={instructors} onClose={() => setEditing(null)} />
            </li>
          ) : (
            <li key={s.id} className={cardCls}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-medium text-ink">
                    <span className="mr-1 text-xs text-ink-muted">{i + 1}.</span>
                    {fmtDate(s.session_date)}
                    {(s.time_start || s.time_end) && (
                      <span className="ml-1 text-sm font-normal text-ink-body">
                        {s.time_start ?? ""}~{s.time_end ?? ""}
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    {[s.place, s.instructor_name ? `강사 ${s.instructor_name}` : null].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {headcount && (
                    <span className="text-sm tabular-nums text-ink-body">
                      {headcountTotal(s)}명
                      <span className="ml-1 text-[11px] text-ink-hint">
                        (청소년 남{s.youth_male ?? 0}·여{s.youth_female ?? 0} / 성인 남{s.other_male ?? 0}·여{s.other_female ?? 0})
                      </span>
                    </span>
                  )}
                  <button type="button" className={btnSecondary} disabled={editing !== null} onClick={() => setEditing(s.id)}>
                    수정
                  </button>
                </div>
              </div>
              {(s.plan_content || s.log_content) && (
                <div className="mt-2 grid gap-2 md:grid-cols-2">
                  {s.plan_content && (
                    <div className={blockCls}>
                      <p className="text-[11px] text-ink-muted">계획</p>
                      <p className="whitespace-pre-wrap text-sm text-ink-body">{s.plan_content}</p>
                    </div>
                  )}
                  {s.log_content && (
                    <div className={blockCls}>
                      <p className="text-[11px] text-ink-muted">일지</p>
                      <p className="whitespace-pre-wrap text-sm text-ink-body">{s.log_content}</p>
                    </div>
                  )}
                </div>
              )}
            </li>
          ),
        )}
      </ul>
    </div>
  );
}

function SessionEditor({
  round,
  session,
  instructors,
  onClose,
}: {
  round: Round;
  session: RoundSession | null;
  instructors: InstructorOption[];
  onClose: () => void;
}) {
  const router = useRouter();
  const initial = useMemo(() => sFormOf(session, round), [session, round]);
  const [form, setForm] = useState<SForm>(initial);
  const [insQ, setInsQ] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  const [saving, startSave] = useTransition();
  const [deleting, startDelete] = useTransition();
  const set = <K extends keyof SForm>(k: K, v: SForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const dirtyKey = `round-session-${session?.id ?? "new"}`;
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  useDirtyFlag(dirtyKey, dirty);
  const headcount = round.count_mode === "headcount";

  const insList = useMemo(() => {
    const key = insQ.trim().replace(/\s+/g, "");
    return instructors.filter((i) => i.id === form.instructor_id || !key || i.name.replace(/\s+/g, "").includes(key));
  }, [instructors, insQ, form.instructor_id]);

  const save = () => {
    setMsg(null);
    startSave(async () => {
      const res = session ? await saveSession(round.id, session.id, toInput(form)) : await addSession(round.id, toInput(form));
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      clearUnsaved(dirtyKey);
      onClose();
      router.refresh();
    });
  };

  const remove = () => {
    if (!session) return;
    if (!window.confirm("이 일정을 지웁니다. 이 일정의 출석 기록도 함께 지워집니다. 지울까요?")) return;
    setMsg(null);
    startDelete(async () => {
      const res = await removeSession(round.id, session.id);
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      clearUnsaved(dirtyKey);
      onClose();
      router.refresh();
    });
  };

  const cancel = () => {
    if (dirty && !window.confirm("입력한 내용을 버리고 닫을까요?")) return;
    clearUnsaved(dirtyKey);
    onClose();
  };

  return (
    <section className={`${cardCls} border-navy/40`} aria-label={session ? "일정 수정" : "새 일정"}>
      <h3 className="mb-3 text-sm font-semibold text-ink">{session ? "일정 수정" : "새 일정"}</h3>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <label className={`${labelCls} col-span-2 md:col-span-1`}>
          날짜
          <input type="date" className={inputCls} value={form.session_date} onChange={(e) => set("session_date", e.target.value)} />
        </label>
        <label className={labelCls}>
          시작
          <input type="time" className={inputCls} value={form.time_start} onChange={(e) => set("time_start", e.target.value)} />
        </label>
        <label className={labelCls}>
          끝
          <input type="time" className={inputCls} value={form.time_end} onChange={(e) => set("time_end", e.target.value)} />
        </label>
        <label className={`${labelCls} col-span-2 md:col-span-1`}>
          장소
          <input className={inputCls} value={form.place} onChange={(e) => set("place", e.target.value)} />
        </label>
        <label className={`${labelCls} col-span-2 md:col-span-2`}>
          강사 찾기
          <input className={inputCls} value={insQ} onChange={(e) => setInsQ(e.target.value)} placeholder="이름 일부" />
        </label>
        <label className={`${labelCls} col-span-2 md:col-span-2`}>
          강사 (동래샘들 강사)
          <select className={inputCls} value={form.instructor_id} onChange={(e) => set("instructor_id", e.target.value)}>
            <option value="">(없음 — 직원 진행 등)</option>
            {insList.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
                {i.kind !== "강사" ? ` · ${i.kind}` : ""}
              </option>
            ))}
          </select>
        </label>
        <label className={`${labelCls} col-span-2`}>
          계획
          <textarea className={inputCls} rows={3} value={form.plan_content} onChange={(e) => set("plan_content", e.target.value)} />
        </label>
        <label className={`${labelCls} col-span-2`}>
          일지(운영 뒤)
          <textarea className={inputCls} rows={3} value={form.log_content} onChange={(e) => set("log_content", e.target.value)} />
        </label>
      </div>

      {headcount && (
        <fieldset className="mt-3">
          <legend className="text-xs font-medium text-ink-muted">참여 인원(명)</legend>
          <div className="mt-1 grid grid-cols-2 gap-3 md:grid-cols-4">
            <label className={labelCls}>
              청소년 남
              <MoneyInput value={form.youth_male} onChange={(v) => set("youth_male", v)} />
            </label>
            <label className={labelCls}>
              청소년 여
              <MoneyInput value={form.youth_female} onChange={(v) => set("youth_female", v)} />
            </label>
            <label className={labelCls}>
              성인 남
              <MoneyInput value={form.other_male} onChange={(v) => set("other_male", v)} />
            </label>
            <label className={labelCls}>
              성인 여
              <MoneyInput value={form.other_female} onChange={(v) => set("other_female", v)} />
            </label>
          </div>
          <p className="mt-1 text-[11px] text-ink-hint">
            합계 {[form.youth_male, form.youth_female, form.other_male, form.other_female].reduce((a, v) => a + Number(v || 0), 0)}명
          </p>
        </fieldset>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          {session && (
            <Button variant="danger" loading={deleting} onClick={remove}>
              일정 삭제
            </Button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <MsgLine msg={msg} />
          <button type="button" className={btnSecondary} onClick={cancel}>
            닫기
          </button>
          <Button loading={saving} onClick={save}>
            {session ? "저장" : "추가"}
          </Button>
        </div>
      </div>
    </section>
  );
}
