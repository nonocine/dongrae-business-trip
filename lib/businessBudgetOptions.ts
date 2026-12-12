// 연도별 사업 '예산' 고정 선택지·계산 — 화면·서버 공용(클라이언트 import 가능, DB 접근 없음).
//   DB CHECK 제약과 값이 같아야 합니다:
//     business_program_years.budget_kind · business_program_budget_lines.side·funding_source ·
//     business_program_budget_changes.change_kind

export const BUDGET_KINDS = [
  { value: "fixed", label: "고정형", hint: "정해진 예산 안에서 씁니다." },
  { value: "revenue_linked", label: "수입연동형", hint: "참가비 등 수입이 들어오는 만큼 지출을 늘릴 수 있습니다." },
] as const;
export type BudgetKind = (typeof BUDGET_KINDS)[number]["value"];

export const BUDGET_SIDES = [
  { value: "expenditure", label: "지출" },
  { value: "revenue", label: "수입" },
] as const;
export type BudgetSide = (typeof BUDGET_SIDES)[number]["value"];

export const FUNDING_SOURCES = [
  { value: "national", label: "국비" },
  { value: "city", label: "시비" },
  { value: "district", label: "구비" },
  { value: "self", label: "자부담" },
  { value: "revenue", label: "사업수입" },
  { value: "external", label: "민간 공모·외부 지원금" },
  { value: "carryover", label: "이월금·잔액" },
  { value: "other", label: "기타" },
] as const;
export type FundingSource = (typeof FUNDING_SOURCES)[number]["value"];

export const CHANGE_KINDS = [
  { value: "revision", label: "일반 변경" },
  { value: "revenue_linked", label: "수입 따라 증감" },
  { value: "transfer", label: "줄 사이 이동" },
  { value: "supplementary", label: "추경" },
] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number]["value"];

const has = (list: readonly { value: string }[], v: unknown) => list.some((x) => x.value === v);
export const isBudgetKind = (v: unknown): v is BudgetKind => has(BUDGET_KINDS, v);
export const isBudgetSide = (v: unknown): v is BudgetSide => has(BUDGET_SIDES, v);
export const isFundingSource = (v: unknown): v is FundingSource => has(FUNDING_SOURCES, v);
export const isChangeKind = (v: unknown): v is ChangeKind => has(CHANGE_KINDS, v);

// 단가 × 인원 × 횟수. 빈 칸은 1로 보지 않고 '계산 안 함'(null) — 단가가 없으면 계산하지 않습니다.
//   인원·횟수는 소수(예: 0.5개월)도 받습니다. 결과는 원 단위로 반올림.
export function calcLineAmount(
  unitPrice: number | null,
  qty: number | null,
  times: number | null,
): number | null {
  if (unitPrice === null || !Number.isFinite(unitPrice)) return null;
  if (qty === null && times === null) return null;
  const v = unitPrice * (qty ?? 1) * (times ?? 1);
  return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
}

// 과목 이름 — '편성목 미지정' 같은 빈 세목은 빼고 목 › 세목.
export function accountLabel(a: { hang_name: string; mok_name: string; semok_name: string | null }): string {
  const semok = a.semok_name && !a.semok_name.includes("미지정") ? a.semok_name : "";
  return [a.hang_name, a.mok_name, semok].filter(Boolean).join(" › ");
}
