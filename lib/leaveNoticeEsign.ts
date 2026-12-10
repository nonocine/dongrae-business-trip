import "server-only";

// =====================================================================
// 연차 사용촉진 — 전자 촉구·서명 (2026-12)
//   [촉구서 보내기] → 직원 메일(mail@onnainna.kr 발신)·문자로 개인별 링크 → 직원 본인 로그인 후
//   /leave-notice/{id} 에서 확인·손서명 → 서명본 PDF(서명 시각·IP·기기) → 1차면 사용계획 제출 화면.
//   * 미서명자는 보낸 날부터 3일·7일 뒤 자동 재알림(cron /api/cron/leave-esign-remind),
//     재알림을 보낸 날에는 관장에게 미서명 명단을 슬랙 DM.
//   * 링크는 통보서 id 만 담고, 열람·서명은 로그인한 본인(인사카드 driver_id 일치)만 됩니다.
//   * 받는 주소·번호는 로그·기록 어디에도 남기지 않습니다(성공/실패만).
//   * 완료 근거 인정 여부는 settings.leave_esign_counts_as_evidence(기본 false) — lib/leavePromotion.noticeCompleted.
// =====================================================================

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { sendPlainMail, isMailerConfigured } from "@/lib/mailer";
import { sendLoggedSms } from "@/lib/sms/sendOne";
import { publicSiteUrl } from "@/lib/siteUrl";
import { sendSlackDMToUser } from "@/lib/slack";
import { DIRECTOR_SLACK_ID } from "@/lib/slackIds";
import { kstTodayYmd } from "@/lib/erp/duty";
import { ESIGN_REMIND_DAYS, REPLY_DAYS, addDays, daysBetween, koreanYmd, noticeCompleted } from "@/lib/leavePromotion";

export const PROMO_TABLE = "leave_promotion_notices";
export const LEAVE_NOTICE_SMS_SENDER = "0519880924";
// 발신 주소 — 기본 mail@onnainna.kr. GMAIL_SENDER(인증 계정)의 send-as 에 등록돼 있어야 그대로 나갑니다.
export const leaveNoticeMailFrom = () => (process.env.LEAVE_NOTICE_MAIL_FROM ?? "").trim() || "mail@onnainna.kr";

export const leaveNoticePath = (id: string) => `/leave-notice/${id}`;
export const leaveNoticeUrl = (id: string) => `${publicSiteUrl()}${leaveNoticePath(id)}`;

export type DeliveryKind = "initial" | "d3" | "d7";
export type ChannelResult = "ok" | "none" | `fail: ${string}`;
export type DeliveryResult = { mail: ChannelResult; sms: ChannelResult };

const stageTitle = (stage: number) => (stage === 2 ? "연차유급휴가 사용시기 지정 통보서" : "연차유급휴가 사용 촉구서");
const kstDateOf = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600000).toISOString().slice(0, 10);

type Recipient = { name: string; email: string | null; phone: string | null; driverId: string };

export async function recipientOf(profileId: string): Promise<Recipient | null> {
  const { data: p } = await supabaseAdmin
    .from("employee_profiles")
    .select("driver_id, email, phone")
    .eq("id", profileId)
    .maybeSingle();
  if (!p) return null;
  const prof = p as { driver_id: string; email: string | null; phone: string | null };
  const { data: d } = await supabaseAdmin.from("drivers").select("name").eq("id", prof.driver_id).maybeSingle();
  return {
    name: String((d as { name?: string } | null)?.name ?? ""),
    email: prof.email?.trim() || null,
    phone: prof.phone?.trim() || null,
    driverId: String(prof.driver_id),
  };
}

// 메일·문자 1회 발송. 한쪽만 실패해도 다른 쪽은 보냅니다. 절대 throw 하지 않습니다.
export async function deliverEsignNotice(input: {
  noticeId: string;
  stage: number;
  unusedDays: number;
  sentDate: string; // 촉구서 보낸 날(KST) — 회신기한 계산
  kind: DeliveryKind;
  to: Recipient;
  sentBy: string | null; // drivers.id(문자 이력)
}): Promise<DeliveryResult> {
  const url = leaveNoticeUrl(input.noticeId);
  const title = stageTitle(input.stage);
  const remind = input.kind !== "initial";
  const replyDue = addDays(input.sentDate, REPLY_DAYS);
  const lines = [
    `${input.to.name} 님,`,
    "",
    remind
      ? `${title}에 아직 서명하지 않으셨습니다. 아래 링크에서 확인하고 서명해 주세요.`
      : `${title}가 도착했습니다. 아래 링크에서 내용을 확인하고 서명해 주세요.`,
    "",
    `· 미사용 연차유급휴가: ${Number.isInteger(input.unusedDays) ? input.unusedDays : input.unusedDays.toFixed(1)}일`,
    input.stage === 1 ? `· 사용계획서 제출 기한: ${koreanYmd(replyDue)}` : "· 지정된 사용일은 서명 화면에서 확인할 수 있습니다.",
    "",
    `확인·서명하기: ${url}`,
    "(동업자씨 구글 계정으로 로그인한 본인만 열 수 있습니다. 휴대폰에서도 서명할 수 있습니다.)",
    "",
    "동래구청소년센터",
  ];
  const result: DeliveryResult = { mail: "none", sms: "none" };
  if (input.to.email) {
    if (!isMailerConfigured()) result.mail = "fail: 메일 발송 설정 없음";
    else
      try {
        await sendPlainMail({
          to: input.to.email,
          from: leaveNoticeMailFrom(),
          subject: `[동래구청소년센터] ${remind ? "(재알림) " : ""}${title} — 확인·서명 요청`,
          text: lines.join("\n"),
        });
        result.mail = "ok";
      } catch (e) {
        result.mail = `fail: ${e instanceof Error ? e.message.slice(0, 120) : "메일 발송 실패"}`;
      }
  }
  if (input.to.phone) {
    const text = `[동래구청소년센터] ${input.to.name}님, ${remind ? "아직 서명하지 않은 " : ""}${title}가 있습니다. 로그인 후 확인·서명해 주세요. ${url}`;
    const r = await sendLoggedSms({
      to: input.to.phone,
      text,
      sender: LEAVE_NOTICE_SMS_SENDER,
      sentBy: input.sentBy,
      program: "연차 사용촉진",
      purpose: `연차 사용촉진 ${input.stage}차 전자서명 ${remind ? `재알림(${input.kind})` : "요청"}`,
      logTag: "leave-esign",
    }).catch((e) => ({ ok: false as const, error: e instanceof Error ? e.message : "문자 발송 실패" }));
    result.sms = r.ok ? "ok" : `fail: ${r.error.slice(0, 120)}`;
  }
  return result;
}

export const deliveredAny = (r: DeliveryResult) => r.mail === "ok" || r.sms === "ok";

export function appendSendLog(
  prev: unknown,
  entry: { kind: DeliveryKind; by: string } & DeliveryResult
): unknown[] {
  const log = Array.isArray(prev) ? [...prev] : [];
  log.push({ at: new Date().toISOString(), ...entry });
  return log.slice(-30);
}

// --- 자동 재알림(cron) ----------------------------------------------------------
export type RemindSummary = {
  dryRun: boolean;
  checked: number;
  reminded: { name: string; stage: number; kind: DeliveryKind; mail: ChannelResult; sms: ChannelResult }[];
  unsigned: { name: string; stage: number; sentDate: string; days: number }[];
  dm: "sent" | "skipped" | `fail: ${string}`;
};

export async function runLeaveEsignReminders(opts: { dryRun: boolean }): Promise<RemindSummary> {
  const today = kstTodayYmd();
  const year = Number(today.slice(0, 4));
  const { data, error } = await supabaseAdmin
    .from(PROMO_TABLE)
    .select(
      "id, year, employee_id, stage, unused_days, delivery_method, signed_receipt_path, erp_document_id, esign_sent_at, esign_signed_at, esign_reminders, esign_send_log"
    )
    .gte("year", year - 1)
    .not("esign_sent_at", "is", null)
    .is("esign_signed_at", null);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Record<string, unknown>[];
  const summary: RemindSummary = { dryRun: opts.dryRun, checked: rows.length, reminded: [], unsigned: [], dm: "skipped" };

  for (const r of rows) {
    // 종이·ERP 로 이미 끝난 건은 재알림하지 않습니다.
    if (noticeCompleted(r as never)) continue;
    const to = await recipientOf(String(r.employee_id));
    if (!to) continue;
    const sentDate = kstDateOf(String(r.esign_sent_at));
    const days = daysBetween(sentDate, today);
    summary.unsigned.push({ name: to.name, stage: Number(r.stage), sentDate, days });
    const done = new Set(Array.isArray(r.esign_reminders) ? (r.esign_reminders as unknown[]).map(String) : []);
    // 가장 늦은 회차 하나만 보냅니다(3일 차를 놓쳤다면 7일 차만, 둘 다 보낸 것으로 기록).
    const due = [...ESIGN_REMIND_DAYS].reverse().find((d) => days >= d && !done.has(`d${d}`));
    if (!due) continue;
    const kind = `d${due}` as DeliveryKind;
    if (opts.dryRun) {
      summary.reminded.push({ name: to.name, stage: Number(r.stage), kind, mail: "none", sms: "none" });
      continue;
    }
    const res = await deliverEsignNotice({
      noticeId: String(r.id),
      stage: Number(r.stage),
      unusedDays: Number(r.unused_days ?? 0),
      sentDate,
      kind,
      to,
      sentBy: null,
    });
    for (const d of ESIGN_REMIND_DAYS) if (d <= due) done.add(`d${d}`);
    const log = appendSendLog(r.esign_send_log, { kind, by: "자동 재알림", ...res });
    await supabaseAdmin
      .from(PROMO_TABLE)
      .update({ esign_reminders: [...done], esign_send_log: log, updated_at: new Date().toISOString() })
      .eq("id", String(r.id));
    summary.reminded.push({ name: to.name, stage: Number(r.stage), kind, ...res });
  }

  // 재알림을 보낸 날에만 관장에게 미서명 명단 DM.
  if (summary.reminded.length > 0 && summary.unsigned.length > 0) {
    const list = [...summary.unsigned]
      .sort((a, b) => b.days - a.days)
      .map((u) => `• ${u.name} — ${u.stage}차 (${u.sentDate} 발송, ${u.days}일 경과)`)
      .join("\n");
    const text = `📝 연차 사용촉진 전자서명 미서명 ${summary.unsigned.length}명 — 오늘 ${summary.reminded.length}명에게 재알림을 보냈습니다.\n${list}\n${publicSiteUrl()}/hr/leave-plans`;
    if (opts.dryRun) summary.dm = "skipped";
    else {
      const dm = await sendSlackDMToUser(DIRECTOR_SLACK_ID, text);
      summary.dm = dm.ok ? "sent" : `fail: ${dm.reason ?? "발송 실패"}`;
    }
  }
  return summary;
}
