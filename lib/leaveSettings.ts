import "server-only";

// =====================================================================
// 연차 관련 설정(settings 표 key/value) — 서버 전용.
//   * leave_first_year_policy : 'payout'(입사 첫해 월차 12/31 리셋분을 12월 연차수당으로 정산, 기본)
//                               'carryover'(입사 1주년까지 이월 + 1년 미만 사용촉진)
//     근거: 근로기준법 제60조 ⑦·취업규칙 제29조 ① — 첫해 월차는 근속 1년까지 사용 가능.
//     ERP 는 첫해 월차를 12월까지 선부여하고 1/1 에 리셋합니다(회계연도 기준, 취업규칙 제28조 ⑤).
//   * leave_payout_staff_visible : 'true' 일 때만 직원 화면(인사기록카드 복무 기록)에 본인 연차수당 표시.
//     ⚠️ 이 값을 바꾸는 화면은 만들지 않습니다(관장 확정 후 DB 로 변경).
//   * leave_esign_counts_as_evidence : 'true' 일 때만 연차 사용촉진 전자서명본을 완료 근거로 인정.
//     기본 'false' — 지금 완료 기준은 '종이 수령본 또는 ERP 문서번호'(고용노동부 근로기준정책과-3801).
//     /hr/leave-plans '설정' 탭에서 관장(M0)만 바꿉니다.
//   * leave_promotion_act_only_years : "2026" 처럼 쉼표로 구분한 연도 — 그 해는 연차 사용촉진을
//     '행위만 확인'(법정 기한 판정 생략)으로 봅니다(lib/leavePromotion.judgeRow). 없으면 기존 판정.
// =====================================================================

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { parseActOnlyYears } from "@/lib/leavePromotion";

export type FirstYearPolicy = "payout" | "carryover";
export const FIRST_YEAR_POLICY_KEY = "leave_first_year_policy";
export const PAYOUT_STAFF_VISIBLE_KEY = "leave_payout_staff_visible";
export const FIRST_YEAR_POLICY_LABEL: Record<FirstYearPolicy, string> = {
  payout: "12월 연차수당 정산(기본)",
  carryover: "입사 1주년까지 이월 + 1년 미만 사용촉진",
};

async function readSetting(key: string): Promise<string | null> {
  const { data } = await supabaseAdmin.from("settings").select("value").eq("key", key).maybeSingle();
  return (data as { value?: string | null } | null)?.value ?? null;
}

export async function getFirstYearPolicy(): Promise<FirstYearPolicy> {
  const v = (await readSetting(FIRST_YEAR_POLICY_KEY).catch(() => null))?.trim();
  return v === "carryover" ? "carryover" : "payout";
}

// 직원 노출 — 'true' 일 때만. 읽기 실패·값 없음은 꺼진 것으로 봅니다.
export async function isPayoutStaffVisible(): Promise<boolean> {
  const v = (await readSetting(PAYOUT_STAFF_VISIBLE_KEY).catch(() => null))?.trim().toLowerCase();
  return v === "true";
}

export const ACT_ONLY_YEARS_KEY = "leave_promotion_act_only_years";
export async function getActOnlyYears(): Promise<number[]> {
  return parseActOnlyYears(await readSetting(ACT_ONLY_YEARS_KEY).catch(() => null));
}
export async function writeActOnlyYears(years: number[]): Promise<void> {
  await writeSetting(ACT_ONLY_YEARS_KEY, parseActOnlyYears(years.join(",")).join(","));
}

export const ESIGN_EVIDENCE_KEY = "leave_esign_counts_as_evidence";
export async function getEsignCountsAsEvidence(): Promise<boolean> {
  const v = (await readSetting(ESIGN_EVIDENCE_KEY).catch(() => null))?.trim().toLowerCase();
  return v === "true";
}
export async function writeEsignCountsAsEvidence(on: boolean): Promise<void> {
  await writeSetting(ESIGN_EVIDENCE_KEY, on ? "true" : "false");
}

async function writeSetting(key: string, value: string): Promise<void> {
  const { data } = await supabaseAdmin.from("settings").select("id").eq("key", key).maybeSingle();
  if (data) {
    const { error } = await supabaseAdmin.from("settings").update({ value }).eq("key", key);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabaseAdmin.from("settings").insert({ key, value });
    if (error) throw new Error(error.message);
  }
}

export async function writeFirstYearPolicy(policy: FirstYearPolicy): Promise<void> {
  const { data } = await supabaseAdmin.from("settings").select("id").eq("key", FIRST_YEAR_POLICY_KEY).maybeSingle();
  if (data) {
    const { error } = await supabaseAdmin.from("settings").update({ value: policy }).eq("key", FIRST_YEAR_POLICY_KEY);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabaseAdmin.from("settings").insert({ key: FIRST_YEAR_POLICY_KEY, value: policy });
    if (error) throw new Error(error.message);
  }
}
