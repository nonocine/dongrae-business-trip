// 예산(2027~) — 브라우저·서버 공용: 타입·이름표·계산(DB 없음).
//   예산 한 칸 = 회계 × 세목(finance_accounts) × 예산출처(finance_funding_sources).
//   예산출처 = 재원 이름(구비보조금(민간위탁금), 통합방과후학교, 센터운영비(수익금)…) + 통장 + 보조사업.

export const FUNDING_KINDS = [
  { value: "district", label: "구비" },
  { value: "city", label: "시비" },
  { value: "national", label: "국비" },
  { value: "education", label: "교육청" },
  { value: "revenue", label: "사업수입(수익금)" },
  { value: "self", label: "자부담" },
  { value: "external", label: "민간·외부 공모" },
  { value: "carryover", label: "이월금" },
  { value: "other", label: "기타" },
] as const;
export type FundingKind = (typeof FUNDING_KINDS)[number]["value"];
export const fundingKindLabel = (v: string) => FUNDING_KINDS.find((k) => k.value === v)?.label ?? v;
export const isFundingKind = (v: unknown): v is FundingKind => FUNDING_KINDS.some((k) => k.value === v);

export const ORG_UNITS = [
  { value: "G1", label: "센터(일반회계)" },
  { value: "G3", label: "방과후아카데미(방카)" },
] as const;
export type OrgUnit = "G1" | "G3";
export const orgLabel = (v: string) => ORG_UNITS.find((o) => o.value === v)?.label ?? v;

export const CHANGE_KIND_LABEL: Record<string, string> = {
  original: "본예산",
  supplementary: "추경",
  subsidy_change: "교부액 변경",
  transfer: "전용",
  reserve: "예비비 사용",
  correction: "정정",
};
// 수시 변경으로 올릴 수 있는 종류(본예산·추경은 버전으로)
export const REQUEST_KINDS = ["subsidy_change", "transfer", "reserve", "correction"] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

export const VERSION_STATUS_LABEL: Record<string, string> = {
  draft: "작성 중",
  pending: "결재 중",
  approved: "결재 완료 · 확정 대기",
  confirmed: "확정",
  rejected: "반려",
};

export type AccountRef = {
  id: string;
  org_unit: string;
  side: "expenditure" | "revenue";
  gwan_name: string | null;
  hang_name: string | null;
  mok_name: string | null;
  semok_name: string | null;
  sort_order: number;
};
export const accountPath = (a: Pick<AccountRef, "gwan_name" | "hang_name" | "mok_name" | "semok_name">) =>
  [a.gwan_name, a.hang_name, a.mok_name, a.semok_name && !/미지정/.test(a.semok_name) ? a.semok_name : null].filter(Boolean).join(" > ");

// 운영규정 제20조 전용 — 두 과목이 어디서 갈리는지로 승인 단계를 정합니다.
//   관 사이: 이사회 의결 + 구청장 승인 / 같은 관 안 항 사이: 이사회 의결(구청장 즉시 보고) / 같은 항 안 목 사이: 법인 사무총장 승인
//   같은 목 안 세목 사이: 관장
export type TransferLevel = "gwan" | "hang" | "mok" | "semok";
export function transferLevel(a: AccountRef, b: AccountRef): TransferLevel {
  if ((a.gwan_name ?? "") !== (b.gwan_name ?? "")) return "gwan";
  if ((a.hang_name ?? "") !== (b.hang_name ?? "")) return "hang";
  if ((a.mok_name ?? "") !== (b.mok_name ?? "")) return "mok";
  return "semok";
}
export const TRANSFER_LEVEL_RULE: Record<TransferLevel, string> = {
  gwan: "관 사이 전용 — 이사회 의결 + 구청장 승인 필요(운영규정 제20조)",
  hang: "항 사이 전용 — 이사회 의결 필요, 구청장에게 즉시 보고(운영규정 제20조)",
  mok: "목 사이 전용 — 법인 사무총장 승인 필요(운영규정 제20조)",
  semok: "같은 목 안 세목 사이 — 관장 결재",
};
export const TRANSFER_LEVEL_ORDER: TransferLevel[] = ["semok", "mok", "hang", "gwan"];

export const zeros12 = () => Array.from({ length: 12 }, () => 0);
export const sum = (xs: number[]) => xs.reduce((s, x) => s + (Number(x) || 0), 0);

// 집행내역 한 줄(예산 칸)
export type ExecRow = {
  key: string; // account_id|funding_source_id
  account: AccountRef;
  funding_source_id: string | null;
  funding_name: string;
  original: number; // 본예산
  budget: number; // 현액(본예산 + 추경 + 수시 변경)
  plan: number[]; // 월별 계획
  committed: number; // 계약 = 원인행위 결재 끝난 금액(지출) / 수입은 결의 승인
  pending: number; // 결재 중(원인행위 결재 중)
  spent: number; // 지출 = 지급명령(지출) / 수입은 예치(입금)
  monthly: number[]; // 월별 지출(지급명령일) · 수입(예치일)
};
export const execBalance = (r: ExecRow) => r.budget - r.committed; // 잔액
export const execUnpaid = (r: ExecRow) => r.committed - r.spent; // 미지급
