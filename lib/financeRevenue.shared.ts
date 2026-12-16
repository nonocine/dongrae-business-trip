// 수입결의서 — 브라우저·서버 공용(값·타입만).
//   결의는 건(학생·기관·예약)마다 1건. 함께 입력한 건들은 묶음(batch) 하나로 결재 문서 한 장에 올림.
export type RevenueStatus = "draft" | "pending" | "approved" | "deposited" | "rejected" | "canceled";
export const REVENUE_STATUS_LABEL: Record<RevenueStatus, string> = {
  draft: "작성 중",
  pending: "결재 중",
  approved: "결의 · 예치 대기",
  deposited: "예치 완료",
  rejected: "반려",
  canceled: "취소",
};
import { DEFAULT_FINANCE_SETTINGS, formatDocNo, type OrgCode } from "@/lib/financeSettings.shared";
export const revResolutionLabel = (year: number, no: number | null, fmt = DEFAULT_FINANCE_SETTINGS.rev_resolution_format) => formatDocNo(fmt, year, no);

export type RevenueRow = {
  id: string;
  batch_id: string | null;
  org_unit: OrgCode;
  fiscal_year: number;
  account_id: string;
  account_label: string;
  funding_source_id: string | null;
  funding_name: string | null;
  bank_account_id: string | null;
  business_program_id: string | null;
  amount: number;
  summary: string;
  note: string | null;
  payer_name: string | null;
  applicant_name: string | null;
  is_electronic: boolean;
  status: RevenueStatus;
  resolution_no: number | null;
  revenue_document_id: string | null;
  initiated_on: string | null;
  receipt_recorded_on: string | null;
  ledger_recorded_on: string | null;
  deposited_on: string | null;
  drafter_driver_id: string | null;
  drafter_name: string | null;
  created_at: string;
};

export type RevenueLineInput = { id: string | null; applicant_name: string; payer_name: string; summary: string; amount: number; note: string };

// 엑셀에서 복사한 줄(탭 구분): 신청자 · 입금자 · 적요 · 금액 · 비고. 머리줄·빈 줄은 건너뜀.
export function parsePastedRows(text: string): RevenueLineInput[] {
  const out: RevenueLineInput[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const c = raw.split("\t").map((x) => x.trim());
    const amount = Math.trunc(Number((c[3] ?? "").replace(/[^0-9-]/g, "")));
    if (!amount) continue; // 머리줄 등
    out.push({ id: null, applicant_name: c[0] ?? "", payer_name: c[1] ?? "", summary: c[2] ?? "", amount, note: c[4] ?? "" });
  }
  return out;
}
