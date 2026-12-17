// 면접 개인별 시간 배정(2026-12).
//   * 서류 합격자를 이름 가나다순으로 세운 뒤, 시작 시각부터 간격(분)만큼 한 사람씩 배정.
//   * 저장: recruitment_postings.interview_schedule (jsonb).
//   * 쓰는 곳: 면접 대상자 공고(워드), 면접 안내 문자, 채용 심사 화면 일정 창.
//   * 순서는 저장하지 않고 그때그때 계산합니다 — 서류 합격자가 바뀌면 시간도 다시 계산되므로
//     공고를 올리고 문자를 보낸 뒤에는 합격자 상태를 바꾸지 않는 것이 원칙입니다.

export type InterviewSchedule = {
  date: string; // YYYY-MM-DD
  start: string; // HH:MM
  interval: number; // 분
  place: string;
  note: string;
};

export const DEFAULT_INTERVIEW_NOTE =
  "면접 대상자는 미리 오실 필요 없이 본인 면접 시간에 맞춰 오시면 됩니다. 신분증을 지참해 주세요.";

// 면접 대상자로 보는 상태(서류 합격 이후 단계 전부) — 문자 대상과 같은 기준.
export const INTERVIEW_TARGET_STATUSES = [
  "screening_passed",
  "interview_passed",
  "interview_failed",
  "final_passed",
  "final_rejected",
];

export function isInterviewTarget(status: string): boolean {
  return INTERVIEW_TARGET_STATUSES.includes(status);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// jsonb → 스케줄(형식이 틀리면 null).
export function parseInterviewSchedule(raw: unknown): InterviewSchedule | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const date = String(r.date ?? "");
  const start = String(r.start ?? "");
  const interval = Number(r.interval);
  if (!DATE_RE.test(date) || !TIME_RE.test(start)) return null;
  if (!Number.isInteger(interval) || interval < 5 || interval > 120) return null;
  return {
    date,
    start,
    interval,
    place: String(r.place ?? "").trim(),
    note: String(r.note ?? "").trim(),
  };
}

// 입력값 검사 — 저장 전에 쓰는 메시지.
export function validateInterviewSchedule(s: InterviewSchedule): string | null {
  if (!DATE_RE.test(s.date)) return "면접 날짜를 골라 주세요.";
  if (!TIME_RE.test(s.start)) return "시작 시각을 00:00 형식으로 적어 주세요.";
  if (!Number.isInteger(s.interval) || s.interval < 5 || s.interval > 120)
    return "간격은 5분~120분 사이로 적어 주세요.";
  return null;
}

// 전화번호 뒷 4자리 — 면접 대상자 공고에서 본인 확인용(2026-12, 관장 결정: 접수번호 대신).
export function phoneLast4(phone: string | null | undefined): string {
  const d = String(phone ?? "").replace(/\D/g, "");
  return d.length >= 4 ? d.slice(-4) : "----";
}

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];

// "2026-12-22" → "2026. 12. 22. (화)"
export function fmtInterviewDate(date: string): string {
  if (!DATE_RE.test(date)) return date;
  const [y, m, d] = date.split("-").map(Number);
  const w = WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${y}. ${String(m).padStart(2, "0")}. ${String(d).padStart(2, "0")}. (${w})`;
}

function addMinutes(hhmm: string, minutes: number): string {
  const [h, m] = hhmm.split(":").map(Number);
  const t = h * 60 + m + minutes;
  return `${String(Math.floor(t / 60) % 24).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

export type InterviewSlot<T> = { person: T; order: number; time: string };

// 대상자(서류 합격자) → 가나다순 시간 배정. 같은 이름이면 접수번호 순.
export function assignInterviewSlots<
  T extends { name: string; status: string; applicant_number?: string | null },
>(people: readonly T[], schedule: Pick<InterviewSchedule, "start" | "interval">): InterviewSlot<T>[] {
  return people
    .filter((p) => isInterviewTarget(p.status))
    .slice()
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name, "ko") ||
        String(a.applicant_number ?? "").localeCompare(String(b.applicant_number ?? ""))
    )
    .map((person, i) => ({
      person,
      order: i + 1,
      time: addMinutes(schedule.start, i * schedule.interval),
    }));
}
