"use client";

// QR 출석 — 이름 찾기 → 이름 누르기 → 확인 → 출석. 같은 사람이 다시 눌러도 한 번만 남습니다.
import { useMemo, useState, useTransition } from "react";
import type { CheckInInfo } from "@/lib/businessRoundData";
import { checkIn } from "../actions";

type Info = Extract<CheckInInfo, { ok: true }>;

export default function CheckInClient({ token, info }: { token: string; info: Info }) {
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Info["people"][number] | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const list = useMemo(() => {
    const key = q.replace(/\s+/g, "");
    return key ? info.people.filter((p) => p.name.replace(/\s+/g, "").includes(key)) : info.people;
  }, [q, info.people]);

  const submit = () => {
    if (!picked) return;
    start(async () => {
      const res = await checkIn(token, picked.id);
      if (res.ok) setResult({ ok: true, text: res.already ? `${res.name} 님은 이미 출석했습니다.` : `${res.name} 님, 출석했습니다!` });
      else setResult({ ok: false, text: res.reason });
    });
  };

  const dateText = info.sessionDate.replaceAll("-", ".");

  if (result?.ok) {
    return (
      <div className="mt-8 text-center">
        <p className="text-5xl" aria-hidden>
          ✅
        </p>
        <p className="mt-4 text-lg font-bold text-ink">{result.text}</p>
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
        <p className="text-xs text-ink-muted">
          {[info.programName, dateText, info.timeText].filter(Boolean).join(" · ")}
        </p>
      </div>

      {picked ? (
        <div className="space-y-3 rounded-xl border border-navy/40 p-4 text-center">
          <p className="text-sm text-ink-muted">이 이름이 맞나요?</p>
          <p className="text-2xl font-bold text-ink">
            {picked.name}
            {picked.hint && <span className="ml-2 text-base font-normal text-ink-muted">{picked.hint}</span>}
          </p>
          {result && !result.ok && <p className="text-sm text-stamp">{result.text}</p>}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className="h-12 rounded-lg border border-line text-base text-ink-body"
              onClick={() => {
                setPicked(null);
                setResult(null);
              }}
              disabled={pending}
            >
              다시 고르기
            </button>
            <button type="button" className="h-12 rounded-lg bg-navy text-base font-semibold text-white disabled:opacity-60" onClick={submit} disabled={pending}>
              {pending ? "저장 중…" : "출석하기"}
            </button>
          </div>
        </div>
      ) : (
        <>
          <label className="block text-sm font-medium text-ink-body">
            내 이름 찾기
            <input
              className="mt-1 h-12 w-full rounded-lg border border-line px-3 text-base"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="이름 일부를 입력하세요"
              autoComplete="off"
            />
          </label>
          {info.people.length === 0 ? (
            <p className="text-sm text-ink-muted">명단이 아직 없습니다. 담당 선생님께 알려 주세요.</p>
          ) : list.length === 0 ? (
            <p className="text-sm text-ink-muted">찾는 이름이 없습니다. 명단에 없으면 담당 선생님께 알려 주세요.</p>
          ) : (
            <ul className="grid grid-cols-2 gap-2">
              {list.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className="flex min-h-12 w-full flex-col items-center justify-center rounded-lg border border-line px-2 py-2 text-base text-ink hover:bg-surface"
                    onClick={() => setPicked(p)}
                  >
                    {p.name}
                    {p.hint && <span className="text-xs text-ink-muted">{p.hint}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
