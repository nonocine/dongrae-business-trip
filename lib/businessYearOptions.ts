// 연도별 사업(1단계) 고정 선택지 — 화면·서버 공용(클라이언트 import 가능, DB 접근 없음).
//   DB 의 CHECK 제약(business_program_years.program_type·status, business_year_goals.goal_kind)과
//   값이 같아야 합니다. 바꿀 때는 DB 제약부터 확인하세요.

export const PROGRAM_TYPES = [
  { value: "one_time", label: "일회성" },
  { value: "regular", label: "정기" },
  { value: "event", label: "행사(축제·캠프·전시)" },
  { value: "open_space", label: "상시 공간(자유공간·스낵바 등)" },
  { value: "operation", label: "운영·집계(평가 프로그램 수 제외)" },
  { value: "other", label: "기타" },
] as const;
export type ProgramType = (typeof PROGRAM_TYPES)[number]["value"];

// 목록 칸처럼 좁은 곳에 쓰는 짧은 이름.
export const PROGRAM_TYPE_SHORT: Record<ProgramType, string> = {
  one_time: "일회성",
  regular: "정기",
  event: "행사",
  open_space: "상시 공간",
  operation: "운영·집계",
  other: "기타",
};

// 행정사무감사 운영실적 분류.
export const AUDIT_CATEGORIES = [
  "학교 연계형",
  "디지털 특성화",
  "방과후 활동지원",
  "청소년 참여·자치",
  "체험",
  "청소년수련활동 인증",
  "자유공간·시설대관",
  "지도자 역량강화",
  "예비 청소년지도자 연수",
  "대외 협력",
  "기타",
] as const;

export const PROGRAM_YEAR_STATUSES = [
  { value: "planned", label: "계획" },
  { value: "active", label: "운영 중" },
  { value: "closed", label: "종료" },
  { value: "cancelled", label: "취소" },
] as const;
export type ProgramYearStatus = (typeof PROGRAM_YEAR_STATUSES)[number]["value"];

export const GOAL_KINDS = [
  { value: "strategy", label: "전략목표" },
  { value: "support", label: "지원" },
] as const;
export type GoalKind = (typeof GOAL_KINDS)[number]["value"];

// 성과지표(kpis jsonb 배열) 한 줄.
export type Kpi = { name: string; target: string; unit: string; tool: string };

export function labelOf<T extends { value: string; label: string }>(
  list: readonly T[],
  value: string | null | undefined,
): string {
  return list.find((x) => x.value === value)?.label ?? (value ?? "");
}

export function isProgramType(v: unknown): v is ProgramType {
  return PROGRAM_TYPES.some((t) => t.value === v);
}
export function isProgramYearStatus(v: unknown): v is ProgramYearStatus {
  return PROGRAM_YEAR_STATUSES.some((t) => t.value === v);
}
export function isGoalKind(v: unknown): v is GoalKind {
  return GOAL_KINDS.some((t) => t.value === v);
}

// 기본 연도: 오늘이 12월이면 다음 해, 아니면 올해. todayYmd = "YYYY-MM-DD"(KST).
export function defaultFiscalYear(todayYmd: string): number {
  const y = Number(todayYmd.slice(0, 4));
  const m = Number(todayYmd.slice(5, 7));
  return m === 12 ? y + 1 : y;
}

// 금액 표시 — 천 단위 쉼표.
export function won(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "";
  return Math.round(n).toLocaleString("ko-KR");
}
