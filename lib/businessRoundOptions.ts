// =====================================================================
// 연도별 사업 > 회차 — 공용 상수·타입·순수 함수(클라이언트 안전, DB 접근 없음).
//   표: business_rounds(회차) · business_round_sessions(세부 일정) · business_participants(명단) ·
//       business_attendance(출석) · business_round_photos · business_survey_templates/responses ·
//       보기 v_round_summary. (마이그레이션 business_rounds_stage3 — 모두 RLS 켜짐, 서버만 씀)
//   ⚠️ 명단에는 연락처·주소·주민번호 칸이 없습니다. 엑셀에 있어도 저장하지 않습니다(lib/rosterImport).
//   서버 읽기·쓰기는 lib/businessRoundData, 서버 액션은 app/(app)/business-years/roundActions.
// =====================================================================

// 회차 사진·동의서 파일 — 비공개 버킷. 서버가 서명 업로드 URL 을 주고 브라우저가 직접 올립니다.
export const ROUND_PHOTO_BUCKET = "business-photos";

export const ROUND_STATUSES = [
  { value: "planned", label: "계획" },
  { value: "confirmed", label: "확정" },
  { value: "done", label: "운영 완료" },
  { value: "reported", label: "보고 완료" },
  { value: "cancelled", label: "취소" },
] as const;
export type RoundStatus = (typeof ROUND_STATUSES)[number]["value"];

// 명단형 = 참여자 이름을 올리고 출석을 체크 / 인원수형 = 일정마다 청소년·성인 남녀 숫자만.
export const COUNT_MODES = [
  { value: "roster", label: "명단형" },
  { value: "headcount", label: "인원수형" },
] as const;
export type CountMode = (typeof COUNT_MODES)[number]["value"];

// 사진 동의 근거 · 범위 — 회차 단위.
export const CONSENT_BASES = [
  { value: "none", label: "동의 없음" },
  { value: "school", label: "학교 일괄 동의" },
  { value: "center_daily", label: "센터 당일 동의서" },
  { value: "individual", label: "개인별 동의서" },
] as const;
export const CONSENT_SCOPES = [
  { value: "none", label: "사용 안 함" },
  { value: "report", label: "보고서용" },
  { value: "public", label: "홍보(SNS) 가능" },
] as const;
export type ConsentBasis = (typeof CONSENT_BASES)[number]["value"];
export type ConsentScope = (typeof CONSENT_SCOPES)[number]["value"];

export const ATTENDANCE_STATUSES = [
  { value: "present", label: "출석" },
  { value: "late", label: "지각" },
  { value: "absent", label: "결석" },
  { value: "excused", label: "사유" },
] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number]["value"];

export const SCHOOL_LEVELS = ["초", "중", "고", "대", "학교밖", "성인", "기타"] as const;
export type SchoolLevel = (typeof SCHOOL_LEVELS)[number];
// 청소년으로 셀 학교급(is_youth 기본값).
export const YOUTH_LEVELS: readonly string[] = ["초", "중", "고", "학교밖"];

const has = <T extends { value: string }>(list: readonly T[], v: unknown): v is T["value"] =>
  typeof v === "string" && list.some((x) => x.value === v);
export const isRoundStatus = (v: unknown): v is RoundStatus => has(ROUND_STATUSES, v);
export const isCountMode = (v: unknown): v is CountMode => has(COUNT_MODES, v);
export const isConsentBasis = (v: unknown): v is ConsentBasis => has(CONSENT_BASES, v);
export const isConsentScope = (v: unknown): v is ConsentScope => has(CONSENT_SCOPES, v);
export const isAttendanceStatus = (v: unknown): v is AttendanceStatus => has(ATTENDANCE_STATUSES, v);
export const isSchoolLevel = (v: unknown): v is SchoolLevel =>
  typeof v === "string" && (SCHOOL_LEVELS as readonly string[]).includes(v);

// ---------------------------------------------------------------------
// 타입(서버 → 화면)
// ---------------------------------------------------------------------
// 목록 한 줄 = business_rounds + v_round_summary 숫자.
export type RoundBrief = {
  id: string;
  program_year_id: string;
  round_no: number | null;
  title: string;
  start_date: string | null;
  end_date: string | null;
  partner_name: string | null;
  count_mode: CountMode;
  status: RoundStatus;
  session_count: number;
  real_people: number;
  total_attendance: number;
  youth_people: number;
  survey_count: number;
  revenue: number;
  expense: number;
};

export type ConsentFile = { path: string; name: string; uploaded_at: string; uploaded_by: string | null };

export type Round = {
  id: string;
  program_year_id: string;
  round_no: number | null;
  title: string;
  start_date: string | null;
  end_date: string | null;
  place: string | null;
  partner_name: string | null;
  partner_id: string | null;
  target_text: string | null;
  count_mode: CountMode;
  planned_participants: number | null;
  unit_fee: number | null;
  planned_revenue: number | null;
  planned_expense: number | null;
  photo_consent_basis: ConsentBasis;
  photo_consent_scope: ConsentScope;
  photo_consent_files: ConsentFile[];
  survey_template_id: string | null;
  status: RoundStatus;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type RoundSession = {
  id: string;
  round_id: string;
  session_no: number;
  session_date: string | null;
  time_start: string | null; // "HH:MM"
  time_end: string | null;
  place: string | null;
  plan_content: string | null;
  log_content: string | null;
  instructor_id: string | null;
  instructor_name: string | null;
  youth_male: number | null;
  youth_female: number | null;
  other_male: number | null;
  other_female: number | null;
  qr_token: string | null;
};

// 회차를 연 연도별 사업 정보(상세 머리말·문서 연결 범위).
export type RoundOwner = {
  program_year_id: string;
  program_id: string;
  fiscal_year: number;
  program_name: string;
};

export type PartnerOption = { id: string; name: string; category: string };
export type InstructorOption = { id: string; name: string; kind: string };

// 이 회차에 붙일 수 있는 / 붙은 문서(결의서·결재 문서).
export type RoundDocKind = "expenditure" | "revenue" | "approval";
export type RoundDoc = {
  kind: RoundDocKind;
  id: string;
  title: string;
  amount: number | null;
  status: string;
  date: string | null;
  no: string | null;
  round_id: string | null;
};

// ---------------------------------------------------------------------
// 입력 → 저장 값
// ---------------------------------------------------------------------
export type RoundInput = {
  title: string;
  start_date: string | null;
  end_date: string | null;
  place: string | null;
  partner_id: string | null;
  partner_name: string | null;
  target_text: string | null;
  count_mode: string;
  planned_participants: number | string | null;
  unit_fee: number | string | null;
  planned_revenue: number | string | null;
  planned_expense: number | string | null;
  status?: string;
  note?: string | null;
};

export type SessionInput = {
  session_date: string | null;
  time_start: string | null;
  time_end: string | null;
  place: string | null;
  plan_content: string | null;
  log_content: string | null;
  instructor_id: string | null;
  youth_male: number | string | null;
  youth_female: number | string | null;
  other_male: number | string | null;
  other_female: number | string | null;
};

export function periodText(start: string | null, end: string | null): string {
  const f = (s: string) => s.replaceAll("-", ".");
  if (!start && !end) return "";
  if (start && end && start !== end) {
    // 같은 해면 뒤 날짜의 연도를 줄입니다.
    return start.slice(0, 4) === end.slice(0, 4) ? `${f(start)}~${f(end).slice(5)}` : `${f(start)}~${f(end)}`;
  }
  return f((start ?? end) as string);
}

export function roundLabel(r: { round_no: number | null; title: string }): string {
  return r.round_no ? `${r.round_no}회차 · ${r.title}` : r.title;
}

export function headcountTotal(s: Pick<RoundSession, "youth_male" | "youth_female" | "other_male" | "other_female">): number {
  return (s.youth_male ?? 0) + (s.youth_female ?? 0) + (s.other_male ?? 0) + (s.other_female ?? 0);
}

// ---------------------------------------------------------------------
// 명단·출석(B 단계)
// ---------------------------------------------------------------------
// 명단 한 사람. 연락처·주소·주민번호는 표에 칸이 없습니다. student_no = 반 안의 번호.
//   (member_ref 는 홈페이지 회원 ID 전용이라 이 화면에서는 읽지도 쓰지도 않습니다.)
export type RoundParticipant = {
  id: string;
  name: string;
  gender: "M" | "F" | null;
  school_level: SchoolLevel | null;
  school: string | null;
  grade: string | null;
  class_no: string | null;
  student_no: string | null;
  birth_year: number | null;
  is_youth: boolean;
  source: string;
  import_batch_id: string | null;
  note: string | null;
  sort_order: number;
  created_at: string;
};

export type AttendanceMark = {
  session_id: string;
  participant_id: string;
  status: AttendanceStatus;
  method: "manual" | "qr";
  checked_at: string;
  checked_by: string | null;
};

export const GENDER_LABEL: Record<"M" | "F", string> = { M: "남", F: "여" };

// QR 출석 주소(로그인 없이 여는 화면). 토큰은 그 일정 날짜에만 통합니다.
export const checkInPath = (token: string) => `/check-in/${token}`;

// ---------------------------------------------------------------------
// 사진(C 단계)
// ---------------------------------------------------------------------
export type RoundPhoto = {
  id: string;
  session_id: string | null;
  storage_path: string;
  taken_at: string | null;
  uploaded_by: string | null;
  use_for: "report" | "sns";
  caption: string | null;
  sort_order: number;
  created_at: string;
  url: string | null; // 서명 URL(1시간)
};
export const PHOTO_MAX_EDGE = 1600;
export const PHOTO_MAX_FILES = 30; // 한 번에 고를 수 있는 사진 수
export const CONSENT_MAX_BYTES = 10 * 1024 * 1024;

// ---------------------------------------------------------------------
// 만족도(C 단계) — business_survey_templates.questions · business_survey_responses.answers
//   answers = { [문항 key]: 숫자(5점) | 글 | 고른 선택지 글 }. 문항 key 는 한 양식 안에서 다시 쓰지 않습니다
//   (문항을 지우고 새로 만들면 새 key) — 이전 버전 응답이 다른 문항으로 섞이지 않게.
// ---------------------------------------------------------------------
export const QUESTION_TYPES = [
  { value: "scale5", label: "5점(매우 불만족~매우 만족)" },
  { value: "choice", label: "선택지" },
  { value: "text", label: "글(소감)" },
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number]["value"];
export const isQuestionType = (v: unknown): v is QuestionType => has(QUESTION_TYPES, v);

export type SurveyQuestion = {
  key: string;
  text: string;
  type: QuestionType;
  required: boolean;
  options?: string[]; // choice 만
};

export type SurveyTemplate = {
  id: string;
  name: string;
  version: number;
  questions: SurveyQuestion[];
  is_default: boolean;
  is_active: boolean;
  note: string | null;
  updated_at: string;
};

export const SCALE5_LABELS = ["매우 불만족", "불만족", "보통", "만족", "매우 만족"] as const;
export const SURVEY_CHANNELS = [
  { value: "qr", label: "QR" },
  { value: "link", label: "링크" },
  { value: "paper", label: "종이(직원 입력)" },
] as const;
export type SurveyChannel = (typeof SURVEY_CHANNELS)[number]["value"];
export const isSurveyChannel = (v: unknown): v is SurveyChannel => has(SURVEY_CHANNELS, v);
export const SURVEY_TEXT_MAX = 1000;

export type SurveyAnswers = Record<string, number | string>;
export type SurveyResponseRow = {
  id: string;
  template_id: string | null;
  template_version: number | null;
  answers: SurveyAnswers;
  channel: SurveyChannel;
  submitted_at: string;
};

// 문항 정리 — 빈 문항 빼기, key 없으면 새로(기존 key 와 겹치지 않게), 선택지 정리.
export function sanitizeQuestions(v: unknown): SurveyQuestion[] | string {
  if (!Array.isArray(v)) return "문항이 올바르지 않습니다.";
  const used = new Set<string>();
  const out: SurveyQuestion[] = [];
  let max = 0;
  for (const q of v) {
    const m = /^q(\d+)$/.exec(String((q as { key?: unknown })?.key ?? ""));
    if (m) max = Math.max(max, Number(m[1]));
  }
  for (const raw of v) {
    const o = (raw ?? {}) as Record<string, unknown>;
    const text = String(o.text ?? "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    if (text.length > 200) return "문항 글은 200자까지입니다.";
    if (!isQuestionType(o.type)) return `'${text}' 문항의 유형을 고르세요.`;
    let key = String(o.key ?? "");
    if (!/^q\d+$/.test(key) || used.has(key)) key = `q${++max}`;
    used.add(key);
    const q: SurveyQuestion = { key, text, type: o.type, required: o.required !== false && o.type !== "text" ? true : o.required === true };
    if (o.type === "choice") {
      const opts = (Array.isArray(o.options) ? o.options : [])
        .map((x) => String(x ?? "").trim())
        .filter(Boolean)
        .filter((x, i, a) => a.indexOf(x) === i)
        .slice(0, 10);
      if (opts.length < 2) return `'${text}' 문항에 선택지를 2개 이상 넣으세요.`;
      q.options = opts;
    }
    out.push(q);
  }
  if (out.length === 0) return "문항을 하나 이상 넣으세요.";
  if (out.length > 30) return "문항은 30개까지입니다.";
  return out;
}

// 응답 검사 — 양식 문항에 맞는 값만 남깁니다.
export function sanitizeAnswers(questions: SurveyQuestion[], v: unknown): SurveyAnswers | string {
  const o = (v ?? {}) as Record<string, unknown>;
  const out: SurveyAnswers = {};
  for (const q of questions) {
    const a = o[q.key];
    const empty = a === undefined || a === null || (typeof a === "string" && !a.trim());
    if (empty) {
      if (q.required) return `'${q.text}' 에 답해 주세요.`;
      continue;
    }
    if (q.type === "scale5") {
      const n = Number(a);
      if (!Number.isInteger(n) || n < 1 || n > 5) return `'${q.text}' 답이 올바르지 않습니다.`;
      out[q.key] = n;
    } else if (q.type === "choice") {
      const s = String(a);
      if (!q.options?.includes(s)) return `'${q.text}' 답이 올바르지 않습니다.`;
      out[q.key] = s;
    } else {
      out[q.key] = String(a).trim().slice(0, SURVEY_TEXT_MAX);
    }
  }
  return out;
}

export type QuestionStat =
  | { q: SurveyQuestion; kind: "scale5"; n: number; avg: number | null; dist: number[] }
  | { q: SurveyQuestion; kind: "choice"; n: number; counts: { option: string; count: number }[] }
  | { q: SurveyQuestion; kind: "text"; n: number; texts: string[] };

// 문항별 평균·분포·소감 목록.
export function summarizeSurvey(questions: SurveyQuestion[], responses: { answers: SurveyAnswers }[]): QuestionStat[] {
  return questions.map((q): QuestionStat => {
    const vals = responses.map((r) => r.answers?.[q.key]).filter((x) => x !== undefined && x !== null && x !== "");
    if (q.type === "scale5") {
      const nums = vals.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 5);
      const dist = [0, 0, 0, 0, 0];
      for (const n of nums) dist[n - 1] += 1;
      const avg = nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100 : null;
      return { q, kind: "scale5", n: nums.length, avg, dist };
    }
    if (q.type === "choice") {
      const counts = (q.options ?? []).map((option) => ({ option, count: vals.filter((x) => String(x) === option).length }));
      return { q, kind: "choice", n: vals.length, counts };
    }
    return { q, kind: "text", n: vals.length, texts: vals.map(String) };
  });
}

export const surveyPath = (roundId: string, key: string, channel: SurveyChannel) =>
  `/survey/${roundId}?k=${encodeURIComponent(key)}${channel === "link" ? "" : `&c=${channel}`}`;
