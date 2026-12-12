"use client";

// 만족도 설문 입력 — 5점은 큰 버튼, 선택지는 버튼, 글은 칸. 보내면 고맙다는 화면.
//   종이 응답 입력(c=paper)이면 보낸 뒤 바로 다음 사람을 넣을 수 있게 비웁니다.
import { useState, useTransition } from "react";
import { SCALE5_LABELS, SURVEY_TEXT_MAX, type SurveyChannel } from "@/lib/businessRoundOptions";
import type { PublicSurvey } from "@/lib/businessSurveyData";
import { sendSurvey } from "../actions";

type Info = Extract<PublicSurvey, { ok: true }>;

export default function SurveyForm({
  roundId,
  surveyKey,
  channel,
  info,
}: {
  roundId: string;
  surveyKey: string;
  channel: SurveyChannel;
  info: Info;
}) {
  const [answers, setAnswers] = useState<Record<string, number | string>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(0);
  const [pending, start] = useTransition();
  const paper = channel === "paper";

  const set = (k: string, v: number | string) => setAnswers((a) => ({ ...a, [k]: v }));
  const missing = info.questions.filter((q) => q.required && (answers[q.key] === undefined || answers[q.key] === ""));

  const submit = () => {
    setError(null);
    if (missing.length > 0) {
      setError(`'${missing[0].text}' 에 답해 주세요.`);
      document.getElementById(`q-${missing[0].key}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    start(async () => {
      const res = await sendSurvey(roundId, surveyKey, channel, info.templateId, info.version, answers);
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setDone((n) => n + 1);
      setAnswers({});
      window.scrollTo({ top: 0 });
    });
  };

  if (done > 0 && !paper) {
    return (
      <div className="mt-10 text-center">
        <p className="text-5xl" aria-hidden>
          🙏
        </p>
        <p className="mt-4 text-lg font-bold text-ink">응답해 주셔서 고맙습니다!</p>
        <p className="mt-2 text-sm text-ink-muted">{info.roundTitle}</p>
      </div>
    );
  }

  return (
    <div className="mt-3 space-y-5">
      <div className="rounded-lg bg-surface px-3 py-2 text-sm">
        <p className="font-medium text-ink">{info.roundTitle}</p>
        {info.programName && <p className="text-xs text-ink-muted">{info.programName}</p>}
        {paper && <p className="mt-1 text-xs font-semibold text-navy">종이 응답 입력 중 · 넣은 응답 {done}건</p>}
      </div>

      {info.questions.map((q, i) => (
        <fieldset key={q.key} id={`q-${q.key}`} className="space-y-2">
          <legend className="text-base font-medium text-ink">
            {i + 1}. {q.text}
            {!q.required && <span className="ml-1 text-xs font-normal text-ink-muted">(선택)</span>}
          </legend>
          {q.type === "scale5" && (
            <div className="grid grid-cols-5 gap-1">
              {[5, 4, 3, 2, 1].map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={answers[q.key] === n}
                  className={`flex min-h-14 flex-col items-center justify-center rounded-lg border px-1 text-xs leading-tight ${
                    answers[q.key] === n ? "border-navy bg-navy text-white" : "border-line text-ink-body"
                  }`}
                  onClick={() => set(q.key, n)}
                >
                  <span className="text-base font-bold">{n}</span>
                  {SCALE5_LABELS[n - 1]}
                </button>
              ))}
            </div>
          )}
          {q.type === "choice" && (
            <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {q.options?.map((o) => (
                <button
                  key={o}
                  type="button"
                  aria-pressed={answers[q.key] === o}
                  className={`min-h-12 rounded-lg border px-3 text-left text-sm ${answers[q.key] === o ? "border-navy bg-navy text-white" : "border-line text-ink-body"}`}
                  onClick={() => set(q.key, o)}
                >
                  {o}
                </button>
              ))}
            </div>
          )}
          {q.type === "text" && (
            <textarea
              className="w-full rounded-lg border border-line px-3 py-2 text-base"
              rows={4}
              maxLength={SURVEY_TEXT_MAX}
              value={String(answers[q.key] ?? "")}
              onChange={(e) => set(q.key, e.target.value)}
            />
          )}
        </fieldset>
      ))}

      {error && <p className="rounded-lg bg-stamp-soft px-3 py-2 text-sm text-stamp">{error}</p>}
      <button type="button" className="h-14 w-full rounded-lg bg-navy text-base font-semibold text-white disabled:opacity-60" onClick={submit} disabled={pending}>
        {pending ? "보내는 중…" : paper ? "저장하고 다음 응답" : "보내기"}
      </button>
    </div>
  );
}
