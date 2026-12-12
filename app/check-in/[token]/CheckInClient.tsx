"use client";

// QR 출석 — 성 또는 이름 첫 글자 넣기 → 맞는 사람만(가린 이름 + 학년·반) → 누르기 → 확인 → 출석.
//   처음에는 명단을 보여 주지 않습니다. 같은 사람이 다시 눌러도 한 번만 남습니다.
import { useState, useTransition } from "react";
import type { CheckInInfo, CheckInMatch } from "@/lib/businessRoundData";
import { CHECKIN_QUERY_MAX } from "@/lib/rosterImport";
import { checkIn, findCheckIn } from "../actions";

type Info = Extract<CheckInInfo, { ok: true }>;

export default function CheckInClient({ token, info }: { token: string; info: Info }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ query: string; people: CheckInMatch[] } | null>(null);
  const [picked, setPicked] = useState<CheckInMatch | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [doneText, setDoneText] = useState<string | null>(null);
  const [searching, startSearch] = useTransition();
  const [saving, startSave] = useTransition();

  const search = () => {
    const query = q.replace(/\s+/g, "");
    setError(null);
    setPicked(null);
    if (!query) {
      setError("성 또는 이름 첫 글자를 넣어 주세요.");
      return;
    }
    startSearch(async () => {
      const res = await findCheckIn(token, query);
      if (!res.ok) {
        setFound(null);
        setError(res.reason);
        return;
      }
      setFound({ query, people: res.people });
    });
  };

  const submit = () => {
    if (!picked) return;
    setError(null);
    startSave(async () => {
      const res = await checkIn(token, picked.id);
      if (res.ok) setDoneText(res.already ? `${res.masked} 님은 이미 출석했습니다.` : `${res.masked} 님, 출석했습니다!`);
      else setError(res.reason);
    });
  };

  const dateText = info.sessionDate.replaceAll("-", ".");

  if (doneText) {
    return (
      <div className="mt-8 text-center">
        <p className="text-5xl" aria-hidden>
          ✅
        </p>
        <p className="mt-4 text-lg font-bold text-ink">{doneText}</p>
        <p className="mt-2 text-sm text-ink-muted">
          {info.roundTitle} · {dateText}
        </p>
      </div>
    );
  }

  return (
    <div className="mt-3 space-y-3">
      <div className="rounded-lg bg-surface px-3 py-2 text-sm">
        <p className="font-medium text-ink">{info.roundTitle}</p>
        <p className="text-xs text-ink-muted">{[info.programName, dateText, info.timeText].filter(Boolean).join(" · ")}</p>
      </div>

      {!info.hasPeople ? (
        <p className="text-sm text-ink-muted">명단이 아직 없습니다. 담당 선생님께 알려 주세요.</p>
      ) : picked ? (
        <div className="space-y-3 rounded-xl border border-navy/40 p-4 text-center">
          <p className="text-sm text-ink-muted">내가 맞나요?</p>
          <p className="text-2xl font-bold text-ink">
            {picked.masked}
            {picked.hint && <span className="ml-2 text-base font-normal text-ink-muted">{picked.hint}</span>}
          </p>
          {error && <p className="text-sm text-stamp">{error}</p>}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className="h-12 rounded-lg border border-line text-base text-ink-body"
              onClick={() => {
                setPicked(null);
                setError(null);
              }}
              disabled={saving}
            >
              다시 고르기
            </button>
            <button type="button" className="h-12 rounded-lg bg-navy text-base font-semibold text-white disabled:opacity-60" onClick={submit} disabled={saving}>
              {saving ? "저장 중…" : "출석하기"}
            </button>
          </div>
        </div>
      ) : (
        <>
          <form
            className="space-y-1"
            onSubmit={(e) => {
              e.preventDefault();
              search();
            }}
          >
            <label className="block text-sm font-medium text-ink-body" htmlFor="checkin-q">
              성 또는 이름 첫 글자
            </label>
            <div className="flex gap-2">
              <input
                id="checkin-q"
                className="h-12 min-w-0 flex-1 rounded-lg border border-line px-3 text-base"
                value={q}
                maxLength={CHECKIN_QUERY_MAX}
                onChange={(e) => setQ(e.target.value)}
                placeholder="예: 김"
                autoComplete="off"
              />
              <button type="submit" className="h-12 rounded-lg bg-navy px-5 text-base font-semibold text-white disabled:opacity-60" disabled={searching}>
                {searching ? "찾는 중…" : "찾기"}
              </button>
            </div>
            <p className="text-xs text-ink-muted">개인정보 보호를 위해 이름 일부를 가려서 보여 줍니다. 학년·반을 보고 나를 고르세요.</p>
          </form>
          {error && <p className="text-sm text-stamp">{error}</p>}
          {found &&
            (found.people.length === 0 ? (
              <p className="text-sm text-ink-muted">&lsquo;{found.query}&rsquo;(으)로 시작하는 이름이 없습니다. 명단에 없으면 담당 선생님께 알려 주세요.</p>
            ) : (
              <ul className="grid grid-cols-2 gap-2">
                {found.people.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      className="flex min-h-14 w-full flex-col items-center justify-center rounded-lg border border-line px-2 py-2 text-base text-ink hover:bg-surface"
                      onClick={() => setPicked(p)}
                    >
                      {p.masked}
                      <span className="text-xs text-ink-muted">{p.hint || "학년·반 없음"}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ))}
        </>
      )}
    </div>
  );
}
