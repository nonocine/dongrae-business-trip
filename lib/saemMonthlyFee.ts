// =====================================================================
// 월별 수강료 납부 확인 (2026-11 이민정 선생님 요청) — 순수 도우미.
//   * 저장: saem_monthly_fee_checks (enrollment_id, year_month 'YYYY-MM') 유니크.
//   * 직원 수강생 명단 창 전용. 강사 앱(동래샘들)에는 내보내지 않는다.
//   * 화면·서버 공용 — DB 의존 없음.
// =====================================================================

export const MONTHLY_FEE_TABLE = "saem_monthly_fee_checks";

export type MonthlyFeeCheck = {
  enrollment_id: string;
  paid: boolean;
  checked_by_name: string | null;
  checked_at: string | null; // ISO
};

const YM = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isYearMonth(v: unknown): v is string {
  return typeof v === "string" && YM.test(v);
}

// 지금(한국 시간) 기준 'YYYY-MM'.
export function kstYearMonth(now: Date = new Date()): string {
  const k = new Date(now.getTime() + 9 * 3600 * 1000);
  return `${k.getUTCFullYear()}-${String(k.getUTCMonth() + 1).padStart(2, "0")}`;
}

// 'YYYY-MM' 에서 n달 이동(음수 가능, 해 넘김 포함).
export function shiftYearMonth(ym: string, n: number): string {
  const m = YM.exec(ym);
  if (!m) return ym;
  const idx = Number(m[1]) * 12 + (Number(m[2]) - 1) + n;
  const y = Math.floor(idx / 12);
  return `${y}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

// "2026년 11월"
export function yearMonthLabel(ym: string): string {
  const m = YM.exec(ym);
  return m ? `${Number(m[1])}년 ${Number(m[2])}월` : ym;
}

// "11월"
export function monthOnlyLabel(ym: string): string {
  const m = YM.exec(ym);
  return m ? `${Number(m[2])}월` : "";
}

// ISO → 한국 시간 "11/27 15:30".
export function kstShortStamp(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return "";
  const k = new Date(t.getTime() + 9 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${k.getUTCMonth() + 1}/${k.getUTCDate()} ${p(k.getUTCHours())}:${p(k.getUTCMinutes())}`;
}

// 체크 칸 마우스 올림 문구.
//   납부 확인 → "확인: 이름 · 11/27 15:30" / 해제 기록 → "해제: 이름 · …" / 기록 없음 → "미확인".
export function feeCheckTitle(c: MonthlyFeeCheck | null | undefined): string {
  if (!c) return "미확인";
  const who = c.checked_by_name?.trim() || "(이름 없음)";
  const when = kstShortStamp(c.checked_at);
  return `${c.paid ? "확인" : "해제"}: ${who}${when ? ` · ${when}` : ""}`;
}

// 납부 확인 인원 — 활성 수강생 중 paid=true.
export function countPaid(
  activeIds: string[],
  checks: Record<string, MonthlyFeeCheck>,
): number {
  return activeIds.filter((id) => checks[id]?.paid === true).length;
}
