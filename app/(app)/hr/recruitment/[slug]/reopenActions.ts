"use server";

// =====================================================================
// 지원서 [작성 중으로 되돌리기] — 심사 화면 지원자 상세 (2026-12)
//   제출 후 지원자 스스로 수정 불가 정책의 관리자 예외.
//   · 관장·부장(M0)만, 마감 전, 서류 심사 시작 전(서류 점수 없음), 사유 필수(lib/recruitmentReopen).
//   · 되돌리기 전 제출본을 recruitment_application_versions 에 보관(version = revision_count + 1).
//   · 상태 submitted → draft — 트리거가 recruitment_status_logs 에 '누가·사유'를 남깁니다.
//   · #09_직원채용 알림. 지원자 문자는 자동으로 보내지 않고, 화면에서 M0 가 문구를 확인한 뒤
//     sendReopenSmsForAdmin 으로 보냅니다(문자 이력 recruitment_sms_logs 기록).
// =====================================================================

import { revalidatePath } from "next/cache";
import { requireHrAdmin } from "@/app/(app)/hr/actions";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getPostingForAdmin } from "./actions";
import { applicationSnapshot } from "@/lib/recruitmentApplicationData";
import { reopenBlockReason } from "@/lib/recruitmentReopen";
import { SMS_SKIP_LABEL, reopenSmsText, smsPhoneProblem } from "@/lib/recruitmentSms";
import { sendRecruitmentSms } from "@/lib/recruitmentSmsServer";
import { notifyRecruitment, recruitmentAdminUrl } from "@/lib/recruitmentNotify";
import { reopenNotice } from "@/lib/recruitmentNotifyText";
import { recruitmentApplyUrl } from "@/lib/siteUrl";

type Fail = { ok: false; message: string };

async function loadApplication(slug: string, applicationId: string) {
  const adm = await getPostingForAdmin(slug);
  if (!adm) return null;
  if (!applicationId) return null;
  const { data, error } = await supabaseAdmin
    .from("recruitment_applications")
    .select("*")
    .eq("id", applicationId)
    .eq("posting_id", adm.posting.id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const row = (data as Record<string, unknown> | null) ?? null;
  return row ? { adm, row } : null;
}

async function screeningScoreCount(applicationId: string): Promise<number> {
  const { data, error } = await supabaseAdmin
    .from("recruitment_scores")
    .select("id, stage, total_score")
    .eq("application_id", applicationId);
  if (error) throw new Error(error.message);
  return ((data ?? []) as { stage?: unknown; total_score?: unknown }[]).filter(
    (s) => s.stage === "screening" && s.total_score != null
  ).length;
}

async function senderDriverId(name: string): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from("drivers")
    .select("id")
    .eq("name", name)
    .eq("is_active", true)
    .maybeSingle();
  return (data as { id?: string } | null)?.id ?? null;
}

function smsFor(row: Record<string, unknown>, applicationEnd: string, slug: string) {
  const phone = String(row.phone ?? "");
  const problem = smsPhoneProblem(phone);
  return {
    phone,
    text: reopenSmsText({
      name: String(row.name ?? ""),
      applicationEnd,
      applyUrl: recruitmentApplyUrl(slug),
    }),
    skip: problem ? SMS_SKIP_LABEL[problem] : null,
  };
}

// 되돌리기 — 성공하면 보낼 문자 문구(확인용)와 못 보내는 이유(번호 없음 등)를 돌려줍니다.
export async function reopenApplicationForAdmin(
  slug: string,
  applicationId: string,
  reason: string
): Promise<{ ok: true; smsText: string; smsSkip: string | null } | Fail> {
  try {
    const me = await requireHrAdmin("recruitment");
    const found = await loadApplication(slug, applicationId);
    if (!found) return { ok: false, message: "이 공고의 지원서를 찾을 수 없습니다." };
    const { adm, row } = found;
    const id = String(row.id);
    const block = reopenBlockReason({
      isM0: me.isM0,
      status: String(row.status ?? ""),
      applicationEnd: adm.posting.application_end,
      screeningScoreCount: await screeningScoreCount(id),
      reason,
    });
    if (block) return { ok: false, message: block };
    const note = reason.trim();

    // 1) 되돌리기 전 제출본 보관.
    const prevCount = Number(row.revision_count ?? 0) || 0;
    const version = prevCount + 1;
    const { data: verRow, error: verErr } = await supabaseAdmin
      .from("recruitment_application_versions")
      .insert({
        application_id: id,
        version,
        data: applicationSnapshot(row),
        submitted_at:
          (row.last_submitted_at as string | null) ?? (row.submitted_at as string | null) ?? null,
      })
      .select("id")
      .single();
    if (verErr) {
      if (/duplicate|unique/i.test(verErr.message))
        return { ok: false, message: "이미 처리되었습니다. 새로 고침해 주세요." };
      throw new Error(verErr.message);
    }
    const versionId = String((verRow as { id: unknown }).id);

    // 2) 상태 submitted → draft (동시에 두 번 눌러도 한 번만 — status·revision_count 조건).
    const nowIso = new Date().toISOString();
    const { data: updated, error: upErr } = await supabaseAdmin
      .from("recruitment_applications")
      .update({
        status: "draft",
        revision_count: version,
        status_changed_by: me.name,
        status_changed_at: nowIso,
        status_note: `작성 중으로 되돌림 — 사유: ${note}`,
        updated_at: nowIso,
      })
      .eq("id", id)
      .eq("status", "submitted")
      .eq("revision_count", prevCount)
      .select("id")
      .maybeSingle();
    if (upErr || !updated) {
      await supabaseAdmin.from("recruitment_application_versions").delete().eq("id", versionId);
      if (upErr) throw new Error(upErr.message);
      return { ok: false, message: "상태가 바뀌었습니다. 새로 고침해 주세요." };
    }

    // 3) 채용 채널 알림(실패해도 되돌리기는 성공).
    try {
      await notifyRecruitment(
        reopenNotice({
          title: adm.posting.title,
          name: String(row.name ?? "").trim() || "지원자",
          by: me.name,
          reason: note,
          adminUrl: recruitmentAdminUrl(slug),
        })
      );
    } catch (e) {
      console.warn("[recruitment] 되돌리기 알림 실패:", e instanceof Error ? e.message : e);
    }

    revalidatePath(`/hr/recruitment/${slug}`);
    const sms = smsFor(row, adm.posting.application_end, slug);
    return { ok: true, smsText: sms.text, smsSkip: sms.skip };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "되돌리지 못했습니다." };
  }
}

// 되돌린 뒤 M0 가 문구를 확인하고 누르는 [문자 보내기]. 받는 번호·문구는 서버가 다시 만듭니다.
export async function sendReopenSmsForAdmin(
  slug: string,
  applicationId: string
): Promise<{ ok: true } | Fail> {
  try {
    const me = await requireHrAdmin("recruitment");
    if (!me.isM0) return { ok: false, message: "문자 발송은 관장·부장만 할 수 있습니다." };
    const found = await loadApplication(slug, applicationId);
    if (!found) return { ok: false, message: "이 공고의 지원서를 찾을 수 없습니다." };
    const { adm, row } = found;
    // 되돌린 지원서(작성 중 + 제출된 적 있음)일 때만.
    if (row.status !== "draft" || !row.submitted_at)
      return { ok: false, message: "작성 중으로 되돌린 지원서에만 보낼 수 있습니다." };
    if (Date.parse(adm.posting.application_end) <= Date.now())
      return { ok: false, message: "접수가 마감되어 보내지 않았습니다." };
    const sms = smsFor(row, adm.posting.application_end, slug);
    if (sms.skip) return { ok: false, message: sms.skip };
    const r = await sendRecruitmentSms({
      to: sms.phone,
      text: sms.text,
      template: "reopen",
      applicationId: String(row.id),
      sentBy: await senderDriverId(me.name),
      sentByName: me.name,
      purpose: `채용 지원서 수정 열림 안내 — ${adm.posting.slug}`,
    });
    revalidatePath(`/hr/recruitment/${slug}`);
    return r.ok ? { ok: true } : { ok: false, message: r.error };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "문자를 보내지 못했습니다." };
  }
}
