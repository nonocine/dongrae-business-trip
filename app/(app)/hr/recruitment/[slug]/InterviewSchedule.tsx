"use client";

// 면접 일정·대상자 공고(2026-12) — 날짜·시작 시각·간격을 정하면 서류 합격자를
//   가나다순으로 시간 배정해 미리 보여주고, 저장하면 [면접 대상자 공고] 워드와
//   [문자 보내기 → 면접 안내]에 개인별 시간이 들어갑니다.
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { btnPrimary, btnSecondary, inputCls, labelCls, noticeError, noticeSuccess } from "@/lib/ui";
import {
  assignInterviewSlots,
  DEFAULT_INTERVIEW_NOTE,
  fmtInterviewDate,
  phoneLast4,
  validateInterviewSchedule,
  type InterviewSchedule,
} from "@/lib/recruitmentInterviewSchedule";
import { saveInterviewSchedule, setScreeningResultPublished } from "./scheduleActions";

type Person = { name: string; status: string; applicant_number: string | null; phone: string };

function maskName(name: string): string {
  const n = name.trim();
  if (n.length <= 1) return n;
  if (n.length === 2) return n[0] + "○";
  return n[0] + "○".repeat(n.length - 2) + n[n.length - 1];
}


export function InterviewScheduleButton({
  slug,
  canEdit,
  saved,
  defaultPlace,
  people,
  publishedAt,
}: {
  slug: string;
  publishedAt: string | null;
  canEdit: boolean;
  saved: InterviewSchedule | null;
  defaultPlace: string;
  people: Person[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const init: InterviewSchedule = saved ?? {
    date: "",
    start: "10:00",
    interval: 15,
    place: defaultPlace,
    note: DEFAULT_INTERVIEW_NOTE,
  };
  const [form, setForm] = useState<InterviewSchedule>(init);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const slots = useMemo(
    () =>
      /^([01]\d|2[0-3]):[0-5]\d$/.test(form.start) && form.interval >= 5
        ? assignInterviewSlots(people, form)
        : [],
    [people, form]
  );
  const unchanged =
    saved != null &&
    saved.date === form.date &&
    saved.start === form.start &&
    saved.interval === form.interval &&
    saved.place === form.place.trim() &&
    saved.note === form.note.trim();

  function set<K extends keyof InterviewSchedule>(k: K, v: InterviewSchedule[K]) {
    setForm((f) => ({ ...f, [k]: v }));
    setDone(null);
    setError(null);
  }

  function save() {
    const bad = validateInterviewSchedule(form);
    if (bad) return setError(bad);
    startTransition(async () => {
      const r = await saveInterviewSchedule(slug, form);
      if (r.ok) {
        setDone("저장했습니다. 아래에서 공고문을 내려받을 수 있고, 면접 안내 문자에도 개인별 시간이 들어갑니다.");
        router.refresh();
      } else setError(r.message);
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setForm(init);
          setError(null);
          setDone(null);
          setOpen(true);
        }}
        className="inline-flex items-center gap-1 rounded-lg border border-navy bg-card px-3 py-1.5 text-xs font-semibold text-navy hover:bg-navy-soft"
      >
        🗓 면접 일정·대상자 공고{saved ? "" : " (미정)"}
      </button>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="면접 일정·대상자 공고"
        >
          <div className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-card p-4 shadow-xl sm:max-w-2xl sm:rounded-2xl sm:p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-ink">면접 일정·대상자 공고</h3>
              <button type="button" onClick={() => setOpen(false)} className={btnSecondary}>
                닫기
              </button>
            </div>

            <p className="text-xs text-ink-muted">
              서류 합격자를 이름 가나다순으로 세워 시작 시각부터 간격대로 시간을 정합니다. 저장하면
              면접 대상자 공고(워드)와 면접 안내 문자에 같은 시간이 들어갑니다.
            </p>

            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <label className="col-span-2 sm:col-span-1">
                <span className={labelCls}>면접 날짜</span>
                <input
                  type="date"
                  className={inputCls}
                  value={form.date}
                  disabled={!canEdit}
                  onChange={(e) => set("date", e.target.value)}
                />
              </label>
              <label>
                <span className={labelCls}>시작 시각</span>
                <input
                  type="time"
                  step={300}
                  className={inputCls}
                  value={form.start}
                  disabled={!canEdit}
                  onChange={(e) => set("start", e.target.value)}
                />
              </label>
              <label>
                <span className={labelCls}>한 사람당(분)</span>
                <input
                  type="number"
                  min={5}
                  max={120}
                  step={5}
                  className={inputCls}
                  value={form.interval}
                  disabled={!canEdit}
                  onChange={(e) => set("interval", Number(e.target.value))}
                />
              </label>
              <label className="col-span-2 sm:col-span-3">
                <span className={labelCls}>면접 장소</span>
                <input
                  className={inputCls}
                  value={form.place}
                  disabled={!canEdit}
                  onChange={(e) => set("place", e.target.value)}
                />
              </label>
              <label className="col-span-2 sm:col-span-3">
                <span className={labelCls}>안내 문구 (공고문 유의사항·문자 끝에 들어감)</span>
                <textarea
                  rows={2}
                  className={inputCls}
                  value={form.note}
                  disabled={!canEdit}
                  onChange={(e) => set("note", e.target.value)}
                />
              </label>
            </div>

            <div className="mt-4">
              <p className="text-xs font-bold text-navy">
                시간표 미리보기 — 서류 합격 {slots.length}명
              </p>
              {slots.length === 0 ? (
                <p className="mt-1 rounded-lg border border-dashed border-line p-3 text-center text-xs text-ink-muted">
                  서류 합격자가 없습니다. 지원자 목록에서 상태를 서류합격으로 바꿔 주세요.
                </p>
              ) : (
                <table className="mt-1 w-full border border-line text-sm">
                  <thead className="bg-surface text-xs text-ink-muted">
                    <tr>
                      <th className="px-2 py-1.5 text-left">순서</th>
                      <th className="px-2 py-1.5 text-left">공고 표기</th>
                      <th className="px-2 py-1.5 text-left">실명</th>
                      <th className="px-2 py-1.5 text-left">심사일시</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {slots.map((s) => (
                      <tr key={`${s.person.name}-${s.order}`}>
                        <td className="px-2 py-1.5 text-ink-muted">{s.order}</td>
                        <td className="px-2 py-1.5 font-semibold text-ink">
                          {maskName(s.person.name)}({phoneLast4(s.person.phone)})
                        </td>
                        <td className="px-2 py-1.5 text-xs text-ink-muted">{s.person.name}</td>
                        <td className="px-2 py-1.5">
                          {form.date ? fmtInterviewDate(form.date) : "(날짜)"} {s.time}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {error && <p className={`${noticeError} mt-3`}>{error}</p>}
            {done && <p className={`${noticeSuccess} mt-3`}>{done}</p>}

            <div className="mt-4 flex flex-wrap items-center gap-2">
              {canEdit ? (
                <button type="button" onClick={save} disabled={pending} className={btnPrimary}>
                  {pending ? "저장 중…" : "일정 저장"}
                </button>
              ) : (
                <p className="text-xs text-ink-muted">면접 일정은 관장·부장만 정할 수 있습니다.</p>
              )}
              {unchanged ? (
                <a href={`/hr/recruitment/${slug}/interview-notice`} className={btnSecondary}>
                  📄 면접 대상자 공고 워드 내려받기
                </a>
              ) : (
                <span className="text-xs text-ink-hint">
                  {saved ? "바꾼 내용을 저장하면 공고문을 내려받을 수 있습니다." : "일정을 저장하면 공고문을 내려받을 수 있습니다."}
                </span>
              )}
            </div>
            {canEdit && (
              <div className="mt-4 rounded-lg border border-line bg-surface p-3">
                <p className="text-xs font-bold text-ink">
                  지원자 화면에 서류 결과 {publishedAt ? "공개 중" : "비공개"}
                </p>
                <p className="mt-0.5 text-[11px] text-ink-muted">
                  공개하면 지원자가 &quot;내 지원서&quot;에서 합격(본인 면접 시간) 또는 불합격 안내를 봅니다. 발표 전에는 비공개로 두세요.
                </p>
                <button
                  type="button"
                  disabled={pending}
                  className={`${btnSecondary} mt-2`}
                  onClick={() => {
                    if (!publishedAt && !window.confirm("지원자 화면에 서류 결과를 공개할까요?")) return;
                    startTransition(async () => {
                      const r = await setScreeningResultPublished(slug, !publishedAt);
                      if (r.ok) router.refresh();
                      else setError(r.message);
                    });
                  }}
                >
                  {publishedAt ? "결과 숨기기" : "결과 공개하기"}
                </button>
              </div>
            )}
            <p className="mt-3 text-[11px] text-ink-hint">
              ※ 공고를 올리고 문자를 보낸 뒤에는 서류 합격·불합격을 바꾸지 마세요. 사람이 바뀌면 뒤 순서의 시간이 함께 밀립니다.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
