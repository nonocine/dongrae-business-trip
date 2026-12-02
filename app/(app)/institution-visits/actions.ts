"use server";

// =====================================================================
// 기관방문 신청자 연락처 [보기] — M0·facility(시설관리) 직무만.
//   누를 때마다 sensitive_access_logs 1건(field='applicant_phone'). 기록에 실패하면
//   값을 내주지 않습니다. 화면은 30초 뒤 다시 가립니다(ApplicantTelReveal).
// =====================================================================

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
