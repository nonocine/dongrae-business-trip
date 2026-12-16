// 지출결의서 — 브라우저·서버 공용(값·타입만, DB 없음)
export type ExpenseStatus = "draft" | "cause_pending" | "cause_approved" | "payment_pending" | "approved" | "paid" | "rejected" | "canceled";
export const EXPENSE_STATUS_LABEL: Record<ExpenseStatus, string> = {
  draft: "작성 중",
  cause_pending: "원인행위 결재 중",
  cause_approved: "지출 결재 대기",
  payment_pending: "지출 결재 중",
  approved: "지급명령",
  paid: "지급 완료",
  rejected: "반려",
  canceled: "취소",
};
import { DEFAULT_FINANCE_SETTINGS, formatDocNo, type OrgCode } from "@/lib/financeSettings.shared";
// 결제방법·번호 모양은 회계 설정(finance_settings)에서 — 아래는 화면에 설정이 안 넘어왔을 때의 기본값.
export const PAYMENT_METHODS = DEFAULT_FINANCE_SETTINGS.payment_methods;

export type ExpenseItem = { item: string; qty: number; unit_price: number; amount: number; note: string };
export type ExpenseAttachment = { path: string; name: string; size: number; mime: string | null };

export type Expense = {
  id: string;
  org_unit: OrgCode;
  fiscal_year: number;
  kind: "expenditure" | "refund";
  status: ExpenseStatus;
  business_program_id: string | null;
  program_year_id: string | null;
  budget_line_id: string | null;
  account_id: string | null;
  account_label: string | null;
  funding_source_id: string | null;
  funding_name: string | null;
  bank_account_id: string | null;
  amount: number;
  summary: string;
  content: string | null;
  details: ExpenseItem[];
  payee_name: string | null;
  payee_bank: string | null;
  payee_account_last4: string | null;
  payment_method: string | null;
  needs_contract: boolean;
  needs_inspection: boolean;
  draft_document_id: string | null;
  draft_doc_label: string | null;
  round_id: string | null;
  attachments: ExpenseAttachment[];
  resolution_no: number | null;
  payment_order_no: number | null;
  cause_document_id: string | null;
  payment_document_id: string | null;
  initiated_on: string | null;
  cause_recorded_on: string | null;
  payment_initiated_on: string | null;
  ledger_recorded_on: string | null;
  payment_ordered_on: string | null;
  drafter_driver_id: string | null;
  drafter_name: string | null;
  created_at: string;
  updated_at: string;
};

export const resolutionLabel = (year: number, no: number | null, fmt = DEFAULT_FINANCE_SETTINGS.exp_resolution_format) => formatDocNo(fmt, year, no);
export const payOrderLabel = (year: number, no: number | null, fmt = DEFAULT_FINANCE_SETTINGS.exp_payorder_format) => formatDocNo(fmt, year, no);

// 금액 한글(지출결의서 "금 일십이만삼천원정")
const DIG = ["", "일", "이", "삼", "사", "오", "육", "칠", "팔", "구"];
const SMALL = ["", "십", "백", "천"];
const BIG = ["", "만", "억", "조"];
export function amountKorean(n: number): string {
  const v = Math.abs(Math.trunc(n));
  if (v === 0) return "영원";
  let out = "";
  let group = 0;
  let rest = v;
  while (rest > 0) {
    const chunk = rest % 10000;
    if (chunk > 0) {
      let s = "";
      let c = chunk;
      for (let i = 0; i < 4 && c > 0; i++) {
        const d = c % 10;
        if (d) s = DIG[d] + SMALL[i] + s;
        c = Math.floor(c / 10);
      }
      out = s + BIG[group] + out;
    }
    rest = Math.floor(rest / 10000);
    group++;
  }
  return `${n < 0 ? "마이너스 " : ""}금 ${out}원정`;
}

