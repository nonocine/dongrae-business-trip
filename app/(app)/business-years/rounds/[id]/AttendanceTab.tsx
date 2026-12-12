"use client";

// 회차 상세 > [출석] — 일정을 고르면 명단이 나오고, 사람마다 출석·지각·결석·사유를 누릅니다.
//   휴대폰에서도 큰 버튼으로 빠르게. [전원 출석] → 저장(method='manual', checked_by=저장한 직원).
//   QR 출석: 일정마다 QR 을 만들어 화면에 띄우거나 인쇄 → 참여자가 찍고 자기 이름을 고르면 method='qr' 로 남습니다.
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Button from "@/app/components/Button";
import { btnSecondary, cardCls, inputCls, labelCls, noticeWarning } from "@/lib/ui";
import {
  ATTENDANCE_STATUSES,
  type AttendanceMark,
  type AttendanceStatus,
  type Round,
  type RoundParticipant,
  type RoundSession,
} from "@/lib/businessRoundOptions";
import { gradeClassText } from "@/lib/rosterImport";
import { makeSessionQr, saveAttendance } from "../../roundActions";
import { MsgLine, clearUnsaved, useDirtyFlag, type Msg } from "../../shared";

const STATUS_STYLE: Record<AttendanceStatus, { on: string; short: string }> = {
  present: { on: "bg-success text-white border-success", short: "출석" },
  late: { on: "bg-warning text-white border-warning", short: "지각" },
  absent: { on: "bg-stamp text-white border-stamp", short: "결석" },
  excused: { on: "bg-navy text-white border-navy", short: "사유" },
};

const kstToday = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);

function sessionLabel(s: RoundSession, i: number) {
  return `${i + 1}. ${s.session_date ? s.session_date.replaceAll("-", ".") : "날짜 없음"}${s.time_start ? ` ${s.time_start}` : ""}`;
}

export default function AttendanceTab({
  round,
  sessions,
  participants,
  attendance,
}: {
  round: Round;
  sessions: RoundSession[];
  participants: RoundParticipant[];
  attendance: AttendanceMark[];
}) {
  const today = kstToday();
  const [sessionId, setSessionId] = useState<string>(
    () => sessions.find((s) => s.session_date === today)?.id ?? sessions[0]?.id ?? "",
  );
  const session = sessions.find((s) => s.id === sessionId) ?? null;

  if (sessions.length === 0)
    return <p className={`${cardCls} text-center text-sm text-ink-muted`}>먼저 [일정] 탭에서 운영 날짜를 넣으세요.</p>;

  return (
    <div className="space-y-3">
      {round.count_mode === "headcount" && (
        <p className={noticeWarning}>인원수형 회차입니다. 보통은 [일정] 탭에 숫자만 넣습니다. 명단이 있으면 여기서 출석도 받을 수 있습니다.</p>
      )}
      <label className={`${labelCls} max-w-sm`}>
        일정
        <select className={inputCls} value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
          {sessions.map((s, i) => (
            <option key={s.id} value={s.id}>
              {sessionLabel(s, i)}
              {s.session_date === today ? " (오늘)" : ""}
            </option>
          ))}
        </select>
      </label>
      {session && (
        <SessionAttendance
          key={session.id}
          round={round}
          session={session}
          participants={participants}
          marks={attendance.filter((a) => a.session_id === session.id)}
        />
      )}
    </div>
  );
}

function SessionAttendance({
  round,
  session,
  participants,
  marks,
}: {
  round: Round;
  session: RoundSession;
  participants: RoundParticipant[];
  marks: AttendanceMark[];
}) {
  const router = useRouter();
  const saved = useMemo(() => {
    const m: Record<string, AttendanceStatus> = {};
    for (const a of marks) m[a.participant_id] = a.status;
    return m;
  }, [marks]);
  const qrIds = useMemo(() => new Set(marks.filter((a) => a.method === "qr").map((a) => a.participant_id)), [marks]);
  const [state, setState] = useState<Record<string, AttendanceStatus | null>>(saved);
  // 서버 자료가 새로 오면(QR 로 들어온 출석 등) 손대지 않은 사람만 맞춥니다.
  const [seen, setSeen] = useState(saved);
  if (seen !== saved) {
    const next = { ...state };
    for (const p of participants) if ((state[p.id] ?? null) === (seen[p.id] ?? null)) next[p.id] = saved[p.id] ?? null;
    setSeen(saved);
    setState(next);
  }
  const [msg, setMsg] = useState<Msg>(null);
  const [saving, startSave] = useTransition();
  const [qrBusy, startQr] = useTransition();
  const [q, setQ] = useState("");

  const changed = participants.filter((p) => (state[p.id] ?? null) !== (saved[p.id] ?? null));
  const dirtyKey = `attendance-${session.id}`;
  useDirtyFlag(dirtyKey, changed.length > 0);

  const counts = useMemo(() => {
    const c: Record<string, number> = { present: 0, late: 0, absent: 0, excused: 0, none: 0 };
    for (const p of participants) c[state[p.id] ?? "none"] += 1;
    return c;
  }, [participants, state]);

  const shown = useMemo(() => {
    const key = q.replace(/\s+/g, "");
    return key ? participants.filter((p) => p.name.replace(/\s+/g, "").includes(key)) : participants;
  }, [participants, q]);

  const toggle = (pid: string, st: AttendanceStatus) => setState((s) => ({ ...s, [pid]: s[pid] === st ? null : st }));
  const allPresent = () =>
    setState((s) => {
      const next = { ...s };
      for (const p of participants) if (!next[p.id]) next[p.id] = "present";
      return next;
    });

  const save = () => {
    setMsg(null);
    startSave(async () => {
      const res = await saveAttendance(
        round.id,
        session.id,
        changed.map((p) => ({ participant_id: p.id, status: state[p.id] ?? null })),
      );
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      clearUnsaved(dirtyKey);
      setMsg({ ok: true, text: `저장했습니다(${res.saved}명${res.cleared ? `, 해제 ${res.cleared}명` : ""}).` });
      router.refresh();
    });
  };

  const openQr = (renew: boolean) => {
    if (renew && !window.confirm("QR 을 새로 만들면 예전 QR(인쇄물 포함)은 쓸 수 없습니다. 새로 만들까요?")) return;
    setMsg(null);
    startQr(async () => {
      const res = await makeSessionQr(round.id, session.id, renew);
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      setMsg({ ok: true, text: renew ? "QR 을 새로 만들었습니다. [QR 화면·인쇄]를 누르세요." : "QR 을 만들었습니다. [QR 화면·인쇄]를 누르세요." });
      router.refresh();
    });
  };

  return (
    <div className="space-y-3">
      <section className={cardCls} aria-label="QR 출석">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink">QR 출석</h3>
            <p className="text-xs text-ink-muted">
              참여자가 QR 을 찍고 명단에서 자기 이름을 고릅니다(로그인 없음). QR 은 이 일정 날짜
              {session.session_date ? `(${session.session_date.replaceAll("-", ".")})` : ""}에만 됩니다.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {session.qr_token ? (
              <>
                <Link href={`/qr-sheet/${session.id}`} target="_blank" className={btnSecondary}>
                  QR 화면·인쇄
                </Link>
                <button type="button" className="text-xs text-ink-muted hover:underline" disabled={qrBusy} onClick={() => openQr(true)}>
                  QR 새로 만들기
                </button>
              </>
            ) : (
              <Button variant="secondary" loading={qrBusy} onClick={() => openQr(false)} disabled={!session.session_date}>
                QR 만들기
              </Button>
            )}
          </div>
        </div>
        {!session.session_date && <p className="mt-2 text-xs text-warning">일정에 날짜가 있어야 QR 을 만들 수 있습니다.</p>}
      </section>

      {participants.length === 0 ? (
        <p className={`${cardCls} text-center text-sm text-ink-muted`}>명단이 없습니다. [참여자] 탭에서 먼저 명단을 올리세요.</p>
      ) : (
        <section className="rounded-xl border border-line bg-card shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule px-4 py-2">
            <p className="text-sm text-ink-body">
              출석 {counts.present} · 지각 {counts.late} · 결석 {counts.absent} · 사유 {counts.excused}
              {counts.none > 0 && <span className="text-ink-muted"> · 미체크 {counts.none}</span>}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input className={`${inputCls} h-9 w-32`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름 찾기" aria-label="이름 찾기" />
              <button type="button" className={btnSecondary} onClick={allPresent}>
                전원 출석
              </button>
            </div>
          </div>
          <ul className="divide-y divide-rule">
            {shown.map((p) => {
              const st = state[p.id] ?? null;
              return (
                <li key={p.id} className="flex flex-col gap-2 px-4 py-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <span className="font-medium text-ink">{p.name}</span>
                    <span className="ml-2 text-xs text-ink-muted">{gradeClassText(p)}</span>
                    {qrIds.has(p.id) && st === saved[p.id] && <span className="ml-1 rounded bg-navy-soft px-1 text-[10px] text-navy">QR</span>}
                  </div>
                  <div className="grid grid-cols-4 gap-1 sm:flex">
                    {ATTENDANCE_STATUSES.map((s) => (
                      <button
                        key={s.value}
                        type="button"
                        aria-pressed={st === s.value}
                        className={`h-11 min-w-14 rounded-lg border px-2 text-sm font-medium transition ${
                          st === s.value ? STATUS_STYLE[s.value].on : "border-line bg-card text-ink-body hover:bg-surface"
                        }`}
                        onClick={() => toggle(p.id, s.value)}
                      >
                        {STATUS_STYLE[s.value].short}
                      </button>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {participants.length > 0 && (
        <div className="sticky bottom-2 z-10 flex flex-wrap items-center justify-end gap-2 rounded-xl bg-card/90 p-2 backdrop-blur">
          <MsgLine msg={msg} />
          <Button loading={saving} onClick={save} disabled={changed.length === 0}>
            {changed.length > 0 ? `${changed.length}명 저장` : "저장"}
          </Button>
        </div>
      )}
      {participants.length === 0 && <MsgLine msg={msg} />}
    </div>
  );
}
