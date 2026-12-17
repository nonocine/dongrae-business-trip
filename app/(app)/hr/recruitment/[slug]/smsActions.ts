"use server";

// =====================================================================
// 채용 문자 — 심사 화면 [문자 보내기] · 위원 배정 화면 [로그인 안내 문자] (2026-12)
//   · 미리보기: 채용 관리 권한(requireHrAdmin "recruitment").
//   · 발송: 관장·부장(M0)만 — 화면에서 확인창 한 번 뒤 호출.
//   · 받는 사람·문구는 서버가 다시 계산합니다(화면이 보낸 목록을 믿지 않음).
//   · 번호 없음·형식 오류는 건너뛰고 결과에 표시. 같은 지원자에게 같은 서식을 이미
//     보냈으면 미리보기에 경고하고, '다시 보내기'를 고르지 않으면 발송에서 뺍니다.
//   · 지원자 번호는 화면으로 내려보내지 않습니다.
// =====================================================================

import { assignInterviewSlots, parseInterviewSchedule } from "@/lib/recruitmentInterviewSchedule";
import { revalidatePath } from "next/cache";
import { requireHrAdmin } from "@/app/(app)/hr/actions";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getPostingForAdmin } from "./actions";
import {
  BULK_SMS_TEMPLATES,
  RECRUITMENT_SMS_TEMPLATE_LABEL,
  SMS_SKIP_LABEL,
  SMS_TARGETS,
  bulkSmsText,
  isInTarget,
  judgeLoginSmsText,
  smsPhoneProblem,
  type BulkSmsTemplate,
  type SmsTarget,
} from "@/lib/recruitmentSms";
import { RECRUITMENT_SMS_LOG_TABLE, sendRecruitmentSms } from "@/lib/recruitmentSmsServer";
import { recruitmentJudgeLoginUrl } from "@/lib/siteUrl";

export type SmsPreviewRow = {
  key: string; // application_id 또는 judge id
  name: string;
  status: string;
  text: string | null; // 보낼 문구(건너뛰면 null)
  skip: string | null; // 건너뛰는 이유
  alreadySent: boolean; // 같은 서식을 이미 받음
};

export type SmsPreview = {
  rows: SmsPreviewRow[];
  sendable: number; // 실제로 보낼 수 있는 사람(중복 포함)
  duplicates: number;
  skipped: number;
};

export type SmsSendResult = {
  sent: number;
  failed: { name: string; error: string }[];
  skipped: { name: string; reason: string }[];
};

export type RecruitmentSmsLogEntry = {
  id: string;
  application_id: string | null;
  template: string;
  template_label: string;
  text_body: string | null;
  ok: boolean;
  error: string | null;
  sent_by: string | null;
  created_at: string;
};

type Fail = { ok: false; message: string };

async function senderDriverId(name: string): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from("drivers")
    .select("id")
    .eq("name", name)
    .eq("is_active", true)
    .maybeSingle();
  return (data as { id?: string } | null)?.id ?? null;
}

function isBulkTemplate(v: string): v is BulkSmsTemplate {
  return BULK_SMS_TEMPLATES.some((t) => t.key === v);
}
function isTarget(v: string): v is SmsTarget {
  return SMS_TARGETS.some((t) => t.key === v);
}

// 받는 사람·문구 계산(서버). phone 은 서버 안에서만 씁니다.
async function computeBulk(input: {
  slug: string;
  target: string;
  template: string;
  selectedIds: string[];
}): Promise<
  | {
      ok: true;
      postingId: string;
      postingSlug: string;
      rows: (SmsPreviewRow & { phone: string })[];
    }
  | Fail
> {
  if (!isTarget(input.target)) return { ok: false, message: "대상을 골라주세요." };
  if (!isBulkTemplate(input.template)) return { ok: false, message: "문구 서식을 골라주세요." };
  const adm = await getPostingForAdmin(input.slug);
  if (!adm) return { ok: false, message: "공고를 찾을 수 없습니다." };

  const { data: posting, error: pErr } = await supabaseAdmin
    .from("recruitment_postings")
    .select("title, interview_datetime, interview_location, interview_schedule")
    .eq("id", adm.posting.id)
    .maybeSingle();
  if (pErr) throw new Error(pErr.message);
  const p = (posting ?? {}) as {
    title?: string;
    interview_datetime?: string | null;
    interview_location?: string | null;
    interview_schedule?: unknown;
  };
  const schedule = parseInterviewSchedule(p.interview_schedule);

  const { data: apps, error } = await supabaseAdmin
    .from("recruitment_applications")
    .select("id, status, name, phone, anonymized_at, person:recruitment_applicants(applicant_number)")
    .eq("posting_id", adm.posting.id)
    .neq("status", "draft");
  if (error) throw new Error(error.message);

  // 면접 개인별 시간 — 일정이 저장돼 있으면 서류 합격자 전체를 가나다순으로 배정.
  const slotTime = new Map<string, string>();
  if (schedule) {
    const people = ((apps ?? []) as Record<string, unknown>[]).map((a) => {
      const person = (Array.isArray(a.person) ? a.person[0] : a.person) as
        | { applicant_number?: string | null }
        | null
        | undefined;
      return {
        id: String(a.id),
        name: String(a.name ?? ""),
        status: String(a.status ?? ""),
        applicant_number: person?.applicant_number ?? null,
      };
    });
    for (const s of assignInterviewSlots(people, schedule)) slotTime.set(s.person.id, s.time);
  }

  const selected = new Set(input.selectedIds);
  const target = input.target;
  const template = input.template;
  const inTarget = ((apps ?? []) as Record<string, unknown>[]).filter((a) =>
    isInTarget(target, String(a.status ?? ""), selected.has(String(a.id)))
  );

  // 같은 서식 이미 보낸 지원서.
  const ids = inTarget.map((a) => String(a.id));
  const sentBefore = new Set<string>();
  if (ids.length > 0) {
    const { data: logs, error: lErr } = await supabaseAdmin
      .from(RECRUITMENT_SMS_LOG_TABLE)
      .select("application_id")
      .in("application_id", ids)
      .eq("template", template)
      .eq("ok", true);
    if (lErr) throw new Error(`문자 기록 조회 실패: ${lErr.message}`);
    for (const l of (logs ?? []) as { application_id?: string }[])
      if (l.application_id) sentBefore.add(l.application_id);
  }

  const rows = inTarget.map((a) => {
    const id = String(a.id);
    const name = String(a.name ?? "");
    const status = String(a.status ?? "");
    const phone = String(a.phone ?? "");
    let skip: string | null = null;
    let text: string | null = null;
    if (a.anonymized_at) skip = "개인정보 삭제됨";
    else {
      const phoneProblem = smsPhoneProblem(phone);
      if (phoneProblem) skip = SMS_SKIP_LABEL[phoneProblem];
      const t = bulkSmsText(template, { name, status, slotTime: slotTime.get(id) ?? null }, {
        title: p.title ?? adm.posting.title,
        interview_datetime: p.interview_datetime ?? null,
        interview_location: p.interview_location ?? null,
        schedule,
      });
      if ("skip" in t) skip = skip ?? t.skip;
      else text = t.text;
      if (skip) text = text ?? null;
    }
    return { key: id, name, status, text: skip ? null : text, skip, alreadySent: sentBefore.has(id), phone };
  });
  return { ok: true, postingId: adm.posting.id, postingSlug: adm.posting.slug, rows };
}

export async function previewRecruitmentSms(input: {
  slug: string;
  target: string;
  template: string;
  selectedIds: string[];
}): Promise<{ ok: true; preview: SmsPreview } | Fail> {
  try {
    await requireHrAdmin("recruitment");
    const c = await computeBulk(input);
    if (!c.ok) return c;
    const rows = c.rows.map(({ phone: _p, ...r }) => {
      void _p;
      return r;
    });
    return {
      ok: true,
      preview: {
        rows,
        sendable: rows.filter((r) => !r.skip).length,
        duplicates: rows.filter((r) => !r.skip && r.alreadySent).length,
        skipped: rows.filter((r) => r.skip).length,
      },
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "미리보기를 만들지 못했습니다." };
  }
}

export async function sendRecruitmentSmsBulk(input: {
  slug: string;
  target: string;
  template: string;
  selectedIds: string[];
  includeDuplicates: boolean;
}): Promise<{ ok: true; result: SmsSendResult } | Fail> {
  try {
    const me = await requireHrAdmin("recruitment");
    if (!me.isM0) return { ok: false, message: "문자 발송은 관장·부장만 할 수 있습니다." };
    const c = await computeBulk(input);
    if (!c.ok) return c;
    const sentBy = await senderDriverId(me.name);
    const label = RECRUITMENT_SMS_TEMPLATE_LABEL[input.template as BulkSmsTemplate];
    const result: SmsSendResult = { sent: 0, failed: [], skipped: [] };
    for (const r of c.rows) {
      if (r.skip || !r.text) {
        result.skipped.push({ name: r.name, reason: r.skip ?? "문구 없음" });
        continue;
      }
      if (r.alreadySent && !input.includeDuplicates) {
        result.skipped.push({ name: r.name, reason: "이미 같은 문자를 받음" });
        continue;
      }
      const s = await sendRecruitmentSms({
        to: r.phone,
        text: r.text,
        template: input.template as BulkSmsTemplate,
        applicationId: r.key,
        sentBy,
        sentByName: me.name,
        purpose: `채용 ${label} — ${c.postingSlug}`,
      });
      if (s.ok) result.sent += 1;
      else result.failed.push({ name: r.name, error: s.error });
    }
    revalidatePath(`/hr/recruitment/${c.postingSlug}`);
    return { ok: true, result };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "문자 발송 중 오류가 발생했습니다." };
  }
}

// 지원자 상세의 문자 이력 — 이 공고 지원서들 것.
export async function listRecruitmentSmsLogs(slug: string): Promise<RecruitmentSmsLogEntry[]> {
  await requireHrAdmin("recruitment");
  const adm = await getPostingForAdmin(slug);
  if (!adm) return [];
  const { data: apps, error: aErr } = await supabaseAdmin
    .from("recruitment_applications")
    .select("id")
    .eq("posting_id", adm.posting.id);
  if (aErr) throw new Error(aErr.message);
  const ids = ((apps ?? []) as { id: string }[]).map((a) => a.id);
  if (ids.length === 0) return [];
  const { data, error } = await supabaseAdmin
    .from(RECRUITMENT_SMS_LOG_TABLE)
    .select("id, application_id, template, text_body, ok, error, sent_by, created_at")
    .in("application_id", ids)
    .order("created_at", { ascending: false });
  if (error) {
    // 표가 아직 없을 때(SQL 적용 전)도 심사 화면은 열리게.
    console.warn("[recruitment-sms] 기록 조회 실패:", error.message);
    return [];
  }
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id ?? ""),
    application_id: (r.application_id as string | null) ?? null,
    template: String(r.template ?? ""),
    template_label:
      RECRUITMENT_SMS_TEMPLATE_LABEL[String(r.template ?? "") as keyof typeof RECRUITMENT_SMS_TEMPLATE_LABEL] ??
      String(r.template ?? ""),
    text_body: (r.text_body as string | null) ?? null,
    ok: r.ok === true,
    error: (r.error as string | null) ?? null,
    sent_by: (r.sent_by as string | null) ?? null,
    created_at: String(r.created_at ?? ""),
  }));
}

// ---------------------------------------------------------------------
// 심사위원 로그인 안내 문자 — 이 공고에 배정된 활성 외부위원의 휴대폰으로 judge-login 주소.
// ---------------------------------------------------------------------
async function computeJudges(slug: string) {
  const adm = await getPostingForAdmin(slug);
  if (!adm) return null;
  const { data, error } = await supabaseAdmin
    .from("recruitment_judges")
    .select("id, name, is_active, judge_type, pool:external_judges_pool(name, phone)")
    .eq("posting_id", adm.posting.id)
    .eq("judge_type", "external");
  if (error) throw new Error(error.message);
  const url = recruitmentJudgeLoginUrl(adm.posting.slug);
  const rows = ((data ?? []) as Record<string, unknown>[])
    .filter((j) => j.is_active !== false)
    .map((j) => {
      const pool = (j.pool ?? null) as { name?: string; phone?: string | null } | null;
      const name = String(pool?.name ?? j.name ?? "");
      const phone = String(pool?.phone ?? "");
      const problem = smsPhoneProblem(phone);
      return {
        key: String(j.id),
        name,
        status: "external",
        text: problem ? null : judgeLoginSmsText({ name, title: adm.posting.title, url }),
        skip: problem ? SMS_SKIP_LABEL[problem] : null,
        alreadySent: false,
        phone,
      };
    });
  return { adm, rows };
}

export async function previewJudgeLoginSms(slug: string): Promise<{ ok: true; preview: SmsPreview } | Fail> {
  try {
    await requireHrAdmin("recruitment");
    const c = await computeJudges(slug);
    if (!c) return { ok: false, message: "공고를 찾을 수 없습니다." };
    const rows = c.rows.map(({ phone: _p, ...r }) => {
      void _p;
      return r;
    });
    return {
      ok: true,
      preview: {
        rows,
        sendable: rows.filter((r) => !r.skip).length,
        duplicates: 0,
        skipped: rows.filter((r) => r.skip).length,
      },
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "미리보기를 만들지 못했습니다." };
  }
}

export async function sendJudgeLoginSms(slug: string): Promise<{ ok: true; result: SmsSendResult } | Fail> {
  try {
    const me = await requireHrAdmin("recruitment");
    if (!me.isM0) return { ok: false, message: "문자 발송은 관장·부장만 할 수 있습니다." };
    const c = await computeJudges(slug);
    if (!c) return { ok: false, message: "공고를 찾을 수 없습니다." };
    const sentBy = await senderDriverId(me.name);
    const result: SmsSendResult = { sent: 0, failed: [], skipped: [] };
    for (const r of c.rows) {
      if (r.skip || !r.text) {
        result.skipped.push({ name: r.name, reason: r.skip ?? "문구 없음" });
        continue;
      }
      const s = await sendRecruitmentSms({
        to: r.phone,
        text: r.text,
        template: "judge_login",
        applicationId: null,
        judgeId: r.key,
        sentBy,
        sentByName: me.name,
        purpose: `채용 심사위원 로그인 안내 — ${c.adm.posting.slug}`,
      });
      if (s.ok) result.sent += 1;
      else result.failed.push({ name: r.name, error: s.error });
    }
    return { ok: true, result };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "문자 발송 중 오류가 발생했습니다." };
  }
}
