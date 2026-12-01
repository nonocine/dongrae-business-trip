import "server-only";

// =====================================================================
// 채용 문자 발송 1건 + 기록 (2026-12) — 서버 전용.
//   · 발송·문자 이력(sms_send_logs)은 lib/sms/sendOne(sendLoggedSms) 그대로.
//   · 지원자·위원별 기록은 recruitment_sms_logs(지원자 상세의 문자 이력, 같은 서식 중복 경고).
//   · 기록 실패는 발송 결과에 영향 주지 않습니다(콘솔 경고만).
//   ⚠️ 받는 번호는 어디에도 남기지 않습니다(sendOne 규칙과 같음).
// =====================================================================

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { sendLoggedSms } from "@/lib/sms/sendOne";
import {
  RECRUITMENT_SMS_PROGRAM,
  RECRUITMENT_SMS_SENDER,
  type RecruitmentSmsTemplate,
} from "@/lib/recruitmentSms";

export const RECRUITMENT_SMS_LOG_TABLE = "recruitment_sms_logs";

export async function sendRecruitmentSms(input: {
  to: string;
  text: string;
  template: RecruitmentSmsTemplate;
  applicationId: string | null;
  judgeId?: string | null;
  sentBy: string | null; // drivers.id(없으면 null — 자동 발송·master)
  sentByName: string; // 기록 표시용
  purpose: string; // sms_send_logs.audience_desc
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = await sendLoggedSms({
    to: input.to,
    text: input.text,
    sender: RECRUITMENT_SMS_SENDER,
    sentBy: input.sentBy,
    program: RECRUITMENT_SMS_PROGRAM,
    purpose: input.purpose,
    invalidPhoneMessage: "휴대전화 번호가 없거나 올바르지 않습니다.",
    logTag: "recruitment-sms",
  });
  try {
    const { error } = await supabaseAdmin.from(RECRUITMENT_SMS_LOG_TABLE).insert({
      application_id: input.applicationId,
      judge_id: input.judgeId ?? null,
      template: input.template,
      text_body: input.text,
      ok: r.ok,
      error: r.ok ? null : r.error,
      sent_by: input.sentByName,
    });
    if (error) console.warn("[recruitment-sms] 기록 실패:", error.message);
  } catch (e) {
    console.warn("[recruitment-sms] 기록 실패:", e instanceof Error ? e.message : e);
  }
  return r;
}
