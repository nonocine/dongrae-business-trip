// 회계 설정 — 브라우저·서버 공용(타입·기본값·번호 모양). DB: finance_settings(한 줄) · finance_org_units.
export type OrgCode = "G1" | "G2" | "G3";
export const ORG_CODES: OrgCode[] = ["G1", "G2", "G3"];
export const isOrgCode = (v: unknown): v is OrgCode => v === "G1" || v === "G2" || v === "G3";

export type OrgUnitRow = {
  code: OrgCode;
  name: string;
  short_name: string;
  settles_separately: boolean;
  department_keywords: string[];
  is_active: boolean;
  sort_order: number;
};

export type TransferLevelKey = "gwan" | "hang" | "mok" | "semok";
export type FinanceSettings = {
  payment_methods: string[];
  budget_viewer_ranks: string[];
  head_rank: string;
  exp_resolution_format: string;
  exp_payorder_format: string;
  rev_resolution_format: string;
  transfer_rules: Record<TransferLevelKey, string>;
  transfer_basis_required: TransferLevelKey[];
  supplementary_note: string;
  updated_by: string | null;
  updated_at: string | null;
};

// DB 를 못 읽을 때만 쓰는 기본값(설정 표의 기본값과 같음)
export const DEFAULT_FINANCE_SETTINGS: FinanceSettings = {
  payment_methods: ["계좌이체", "법인카드", "현금", "자동이체", "기타"],
  budget_viewer_ranks: ["관장", "부장"],
  head_rank: "관장",
  exp_resolution_format: "증{year}-결{n}호",
  exp_payorder_format: "제{year}-{n}호",
  rev_resolution_format: "증{year}-수결{n}호",
  transfer_rules: {
    gwan: "관 사이 전용 — 이사회 의결 + 구청장 승인 필요(운영규정 제20조)",
    hang: "항 사이 전용 — 이사회 의결 필요, 구청장에게 즉시 보고(운영규정 제20조)",
    mok: "목 사이 전용 — 법인 사무총장 승인 필요(운영규정 제20조)",
    semok: "같은 목 안 세목 사이 — 관장 결재",
  },
  transfer_basis_required: ["gwan", "hang", "mok"],
  supplementary_note: "결재 후 이사회 승인일을 입력하고 확정하면 예산에 반영됩니다(운영규정 제14조).",
  updated_by: null,
  updated_at: null,
};

// 번호 모양: {year} 연도, {n} 번호, {org} 회계 짧은 이름. 번호가 없으면 null.
export function formatDocNo(format: string, year: number, n: number | null, orgShort = ""): string | null {
  if (!n) return null;
  return format.replaceAll("{year}", String(year)).replaceAll("{n}", String(n)).replaceAll("{org}", orgShort);
}
export function isValidNoFormat(format: string) {
  return format.includes("{n}") && format.length <= 40;
}

// 부서 이름에 회계 단위의 낱말이 들어가면 그 회계가 기본. 없으면 첫 활성 회계.
export function defaultOrgFor(department: string | null | undefined, units: OrgUnitRow[]): OrgCode {
  const active = units.filter((u) => u.is_active);
  const dep = department ?? "";
  const hit = active.find((u) => u.department_keywords.some((k) => k && dep.includes(k)));
  return (hit ?? active[0])?.code ?? "G1";
}

export type NoFormats = { exp_resolution: string; exp_payorder: string; rev_resolution: string };
export const noFormatsOf = (s: FinanceSettings): NoFormats => ({
  exp_resolution: s.exp_resolution_format,
  exp_payorder: s.exp_payorder_format,
  rev_resolution: s.rev_resolution_format,
});
