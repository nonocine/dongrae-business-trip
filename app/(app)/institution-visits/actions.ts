"use server";

// =====================================================================
// 기관방문 신청자 연락처 [보기] — M0·facility(시설관리) 직무만.
//   누를 때마다 sensitive_access_logs 1건(field='applicant_phone'). 기록에 실패하면
//   값을 내주지 않습니다. 화면은 30초 뒤 다시 가립니다(ApplicantTelReveal).
// =====================================================================

import { revalidatePath } from "next/cache";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isOrgType, isPurposeCategory, isVisitStatus } from "@/lib/erp/institutionClassify";
import { syncVisitsToBusinessResults } from "@/lib/businessVisitSync";
import {
  canRevealApplicantTel,
  logSensitiveAccess,
  readInstitutionApplicantTel,
  resolveSensitiveActor,
} from "@/lib/sensitiveServer";

export async function revealInstitutionApplicantTel(
  visitId: number
): Promise<{ ok: true; tel: string } | { ok: false; message: string }> {
  const actor = await resolveSensitiveActor();
  if (!actor || !canRevealApplicantTel(actor)) {
    return { ok: false, message: "신청자 연락처는 관장·부장 또는 시설관리 담당자만 볼 수 있습니다." };
  }
  const id = Math.trunc(Number(visitId));
  if (!Number.isFinite(id) || id <= 0) return { ok: false, message: "신청을 찾을 수 없습니다." };
  const tel = await readInstitutionApplicantTel(id);
  if (!tel) return { ok: false, message: "등록된 연락처가 없습니다." };
  const logged = await logSensitiveAccess({
    actor,
    targetTable: "erp_institution_visits",
    targetId: String(id),
    field: "applicant_phone",
    purpose: "기관방문 신청자 연락처 확인",
  });
  if (!logged) return { ok: false, message: "열람 기록을 남기지 못해 표시하지 않습니다. 잠시 뒤 다시 시도하세요." };
  return { ok: true, tel };
}

// =====================================================================
// 기관방문 대장 정리 칸 저장 — M0·facility(시설관리) 직무만. 수정자·시각(reviewed_by/at) 기록.
//   방문 상태·실제 인원·목적 분류·기관 유형·메모. 홈페이지 내용(기관명·방문일 등)은 고치지 않습니다.
//   저장하면 그 방문 달의 사업실적 '회의 및 기관방문' 자동 행을 다시 계산합니다
//   (제출·수기 수정 행은 숫자 보존 — lib/businessVisitSync).
// =====================================================================
export type VisitLedgerInput = {
  visitStatus: string;
  personsActual: string; // 빈 값 = 지움(글자에서 뽑은 인원 사용)
  purposeCategory: string;
  orgType: string;
  staffNote: string;
};

export async function saveInstitutionVisitLedger(
  visitId: number,
  input: VisitLedgerInput
): Promise<{ ok: true; resultNote: string | null } | { ok: false; message: string }> {
  const actor = await resolveSensitiveActor();
  if (!actor || !canRevealApplicantTel(actor)) {
    return { ok: false, message: "기관방문 정리는 관장·부장 또는 시설관리 담당자만 할 수 있습니다." };
  }
  const id = Math.trunc(Number(visitId));
  if (!Number.isFinite(id) || id <= 0) return { ok: false, message: "신청을 찾을 수 없습니다." };
  if (!isVisitStatus(input.visitStatus)) return { ok: false, message: "방문 상태를 고르세요." };
  if (!isPurposeCategory(input.purposeCategory)) return { ok: false, message: "목적 분류를 고르세요." };
  if (!isOrgType(input.orgType)) return { ok: false, message: "기관 유형을 고르세요." };
  const raw = String(input.personsActual ?? "").trim();
  let personsActual: number | null = null;
  if (raw) {
    if (!/^\d{1,4}$/.test(raw)) return { ok: false, message: "실제 인원은 0~9999 사이 숫자로 적어 주세요." };
    personsActual = Number(raw);
  }
  const note = String(input.staffNote ?? "").replace(/\r\n?/g, "\n").trim();
  if (note.length > 1000) return { ok: false, message: "메모는 1000자 이내로 적어 주세요." };

  const { data: before, error: beforeError } = await supabaseAdmin
    .from("erp_institution_visits")
    .select("visit_date")
    .eq("institution_visit_id", id)
    .maybeSingle();
  if (beforeError) {
    return {
      ok: false,
      message: beforeError.code === "42703" ? "정리 칸이 아직 준비되지 않았습니다(관리자 SQL 적용 필요)." : beforeError.message,
    };
  }
  if (!before) return { ok: false, message: "신청을 찾을 수 없습니다." };

  const { error } = await supabaseAdmin
    .from("erp_institution_visits")
    .update({
      visit_status: input.visitStatus,
      persons_actual: personsActual,
      purpose_category: input.purposeCategory,
      org_type: input.orgType,
      staff_note: note || null,
      reviewed_by: actor.name,
      reviewed_at: new Date().toISOString(),
    })
    .eq("institution_visit_id", id);
  if (error) {
    return {
      ok: false,
      message: error.code === "42703" ? "정리 칸이 아직 준비되지 않았습니다(관리자 SQL 적용 필요)." : `저장하지 못했습니다: ${error.message}`,
    };
  }

  // 사업실적 자동 행 — 방문 달.
  let resultNote: string | null = null;
  const vd = (before as { visit_date: string | null }).visit_date;
  if (vd) {
    const v = await syncVisitsToBusinessResults({ year: Number(vd.slice(0, 4)), month: Number(vd.slice(5, 7)) });
    if (v.errors.length || v.warnings.length) resultNote = [...v.errors, ...v.warnings].join(" / ");
    revalidatePath("/business-results");
  }
  revalidatePath(`/institution-visits/${id}`);
  revalidatePath("/hr/facility/institution-visits");
  return { ok: true, resultNote };
}
