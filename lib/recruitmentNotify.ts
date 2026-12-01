// =====================================================================
// 채용 알림 — 관장 개인 슬랙 DM 으로만 (2026-12) — 서버 전용(service_role·봇 토큰).
//   · 보내는 방법: SLACK_BOT_TOKEN · chat.postMessage(lib/slack sendSlackDMToUser), 받는 사람 관장 1명.
//     채용 알림은 더 이상 SLACK_WEBHOOK_ADMIN(채널)으로 보내지 않습니다.
//   · 종류: 🔑 로그인 · ✏️ 작성 시작 · 📥 제출 완료/수정 재제출 · ⏰ 마감 전 요약(아침 알림).
//   · 무엇이 실패해도 throw 하지 않습니다 — 지원 흐름에 영향 없음.
//   · 로그인 알림은 같은 사람·같은 공고 30분 안에 다시 보내지 않음(DB recruitment_notify_log 기준).
//     카카오 ID 는 그대로 남기지 않고 해시만 저장합니다.
// =====================================================================

import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { sendSlackDMToUser } from "@/lib/slack";
import { DIRECTOR_SLACK_ID } from "@/lib/slackIds";
import { publicSiteUrl } from "@/lib/siteUrl";
import {
  LOGIN_NOTICE_COOLDOWN_MS,
  deadlineEveNotice,
  deadlineEveTarget,
  loginNotice,
  notifyDisplayName,
  type ApplicantState,
} from "@/lib/recruitmentNotifyText";

export const RECRUITMENT_NOTIFY_LOG_TABLE = "recruitment_notify_log";

export function recruitmentAdminUrl(slug: string): string {
  return `${publicSiteUrl()}/hr/recruitment/${slug}`;
}

// 관장에게 DM — 실패해도 조용히(콘솔 경고만).
export async function notifyDirector(text: string): Promise<boolean> {
  try {
    const r = await sendSlackDMToUser(DIRECTOR_SLACK_ID, text);
    return r.ok;
  } catch (e) {
    console.warn("[recruitment-notify] DM 실패:", e instanceof Error ? e.message : e);
    return false;
  }
}

// 이 공고의 작성 중(draft) / 제출(그 외) 인원.
export async function postingApplicationCounts(
  postingId: string
): Promise<{ drafts: number; submitted: number }> {
  const { data, error } = await supabaseAdmin
    .from("recruitment_applications")
    .select("status")
    .eq("posting_id", postingId);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as { status?: unknown }[];
  const drafts = rows.filter((r) => r.status === "draft").length;
  return { drafts, submitted: rows.length - drafts };
}

function kakaoSubject(kakaoId: string): string {
  return createHash("sha256").update(`recruit-login:${kakaoId}`).digest("hex");
}

// 🔑 카카오 로그인 알림 — kakao 콜백에서 응답 뒤(after)에 부릅니다.
export async function notifyRecruitmentLogin(input: {
  slug: string;
  kakaoId: string;
  nickname: string;
  now?: Date;
}): Promise<"sent" | "skipped" | "failed"> {
  try {
    const now = input.now ?? new Date();
    const { data: posting } = await supabaseAdmin
      .from("recruitment_postings")
      .select("id, slug, title")
      .eq("slug", input.slug)
      .maybeSingle();
    const p = posting as { id: string; slug: string; title: string } | null;
    if (!p) return "skipped";

    const subject = kakaoSubject(input.kakaoId);
    // 30분 안에 같은 사람·같은 공고 로그인 알림을 보냈으면 건너뜀.
    const since = new Date(now.getTime() - LOGIN_NOTICE_COOLDOWN_MS).toISOString();
    const { data: recent, error: rErr } = await supabaseAdmin
      .from(RECRUITMENT_NOTIFY_LOG_TABLE)
      .select("id")
      .eq("kind", "login")
      .eq("posting_id", p.id)
      .eq("subject", subject)
      .gte("created_at", since)
      .limit(1);
    if (rErr) console.warn("[recruitment-notify] 로그인 기록 조회 실패:", rErr.message);
    else if ((recent ?? []).length > 0) return "skipped";

    // 이 공고 지원서 상태 — 처음 방문 = 이 공고 지원서가 아직 없음.
    const { data: person } = await supabaseAdmin
      .from("recruitment_applicants")
      .select("id")
      .eq("kakao_id", input.kakaoId)
      .maybeSingle();
    let state: ApplicantState = "none";
    let formName: string | null = null;
    const personId = (person as { id?: string } | null)?.id;
    if (personId) {
      const { data: app } = await supabaseAdmin
        .from("recruitment_applications")
        .select("status, name, edit_draft")
        .eq("posting_id", p.id)
        .eq("applicant_id", personId)
        .maybeSingle();
      const a = app as { status?: string; name?: string | null; edit_draft?: unknown } | null;
      if (a) {
        state = a.status === "draft" ? "draft" : a.edit_draft ? "editing" : "submitted";
        formName = a.name ?? null;
      }
    }

    const ok = await notifyDirector(
      loginNotice({
        title: p.title,
        name: notifyDisplayName(formName, input.nickname),
        firstVisit: state === "none",
        state,
        adminUrl: recruitmentAdminUrl(p.slug),
      })
    );
    const { error: wErr } = await supabaseAdmin
      .from(RECRUITMENT_NOTIFY_LOG_TABLE)
      .insert({ kind: "login", posting_id: p.id, subject, ok });
    if (wErr) console.warn("[recruitment-notify] 로그인 기록 실패:", wErr.message);
    return ok ? "sent" : "failed";
  } catch (e) {
    console.warn("[recruitment-notify] 로그인 알림 실패:", e instanceof Error ? e.message : e);
    return "failed";
  }
}

// ⏰ 마감 전 요약 — 아침 알림(runPendingDigest)에 붙어 돕니다. 공개 중 + 마감이 내일(금요일이면 월요일까지).
export async function runRecruitmentDeadlineEve(opts: {
  dryRun?: boolean;
  now?: Date;
}): Promise<{ texts: string[]; sent: number; failed: number }> {
  const now = opts.now ?? new Date();
  const { data, error } = await supabaseAdmin
    .from("recruitment_postings")
    .select("id, slug, title, application_end")
    .eq("status", "published")
    .gt("application_end", now.toISOString());
  if (error) throw new Error(error.message);
  const out = { texts: [] as string[], sent: 0, failed: 0 };
  for (const p of (data ?? []) as { id: string; slug: string; title: string; application_end: string }[]) {
    const target = deadlineEveTarget(p.application_end, now);
    if (!target) continue;
    const counts = await postingApplicationCounts(p.id);
    const text = deadlineEveNotice({
      title: p.title,
      whenLabel: target.whenLabel,
      time: target.time,
      submitted: counts.submitted,
      drafts: counts.drafts,
      adminUrl: recruitmentAdminUrl(p.slug),
    });
    out.texts.push(text);
    if (opts.dryRun) continue;
    if (await notifyDirector(text)) out.sent += 1;
    else out.failed += 1;
  }
  return out;
}
