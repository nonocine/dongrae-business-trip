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
// 명단 한 사람. 연락처·주소·주민번호는 표에 칸이 없습니다. member_ref = 반 안의 번호.
export type RoundParticipant = {
  id: string;
  name: string;
  gender: "M" | "F" | null;
  school_level: SchoolLevel | null;
  school: string | null;
  grade: string | null;
  class_no: string | null;
  member_ref: string | null;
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
