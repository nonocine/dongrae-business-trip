// =====================================================================
// 언론보도 → 홈페이지 보도자료 자동 공개 (2026-12 관장 결정) — 수집 Cron(press-collect) 끝에서.
//   * 대상: review_status auto/approved · 묶음기사 아님 · url_status 'ok' · 운영(live)에 아직
//     안 올림(homepage_status 없음 또는 다른 범위의 기록 — 11/3 test 시험 게시 포함) ·
//     보도일 ≥ settings 'press_homepage_auto_since' · 자동 실패 3회 미만.
//     DB 를 훑으므로 헤르메스로 들어온 기사도 같은 조건으로 잡힙니다.
//     운영에서 내린(비공개 전환·삭제) 글은 다시 자동으로 올리지 않습니다(화면에서만).
//   * 한 번에 최대 10건, 보도일 오래된 순. 시간 한도(deadline) 안에서만 새 기사를 시작합니다.
//   * live 키(운영)에서만 돕니다. 기준일 설정이 없으면 꺼진 것으로 봅니다.
//   * 결과: 1건 이상 올렸거나 실패가 있으면 관장 DM 1건(제목·언론사·[보기]·[내리기] 링크).
//     [내리기]는 동업자씨 확인 화면(/press-news/homepage/takedown/{id}) — M0 확인 후 실행.
//   * 서버 전용. 키·기자 정보는 로그·DM 에 넣지 않습니다.
// =====================================================================

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { homepageNewsConfig } from "@/lib/homepageNewsPublish";
import { HOMEPAGE_MAX_AUTO_ATTEMPTS, publishArticleToHomepage } from "@/lib/pressHomepage";
import { sendSlackDMToUser, siteBaseUrl, slackLink } from "@/lib/slack";

export const PRESS_HOMEPAGE_AUTO_SINCE_KEY = "press_homepage_auto_since";
const BOSS_SLACK_USER = "U0ADUPN08Q3"; // 관장
const AUTO_LIMIT = 10;

export type HomepageAutoItem = { id: string; title: string; outlet: string; publishedAt: string };
export type HomepageAutoReport = {
  skipped: string | null; // 돌지 않은 사유(키·범위·설정)
  posted: (HomepageAutoItem & { url: string; no: number; imageNote: string | null; summaryNote?: string | null })[];
  failed: (HomepageAutoItem & { message: string })[];
  deferred: number; // 시간 한도로 다음 실행에 넘긴 건수
  dmSent: boolean;
};

export async function readAutoSince(): Promise<string | null> {
  const { data } = await supabaseAdmin.from("settings").select("value").eq("key", PRESS_HOMEPAGE_AUTO_SINCE_KEY).maybeSingle();
  const v = String((data as { value?: unknown } | null)?.value ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

export async function runHomepageAutoPublish(opts: { deadlineAt: number; limit?: number }): Promise<HomepageAutoReport> {
  const report: HomepageAutoReport = { skipped: null, posted: [], failed: [], deferred: 0, dmSent: false };
  const cfg = homepageNewsConfig();
  if (!cfg) return { ...report, skipped: "홈페이지 게시 키 미설정" };
  if (cfg.scope !== "live") return { ...report, skipped: "운영(live) 키가 아님 — 자동 공개 안 함" };
  const since = await readAutoSince();
  if (!since) return { ...report, skipped: `기준일(settings ${PRESS_HOMEPAGE_AUTO_SINCE_KEY}) 없음 — 자동 공개 꺼짐` };

  const { data, error } = await supabaseAdmin
    .from("press_articles")
    .select("id,title,outlet,published_at")
    .in("review_status", ["auto", "approved"])
    .eq("is_roundup", false)
    .eq("url_status", "ok")
    .gte("published_at", since)
    .lt("homepage_attempts", HOMEPAGE_MAX_AUTO_ATTEMPTS)
    // live 에 아직 안 올림 = 기록 없음 또는 다른 범위(test) 기록.
    .or("homepage_status.is.null,homepage_scope.is.null,homepage_scope.neq.live")
    .order("published_at", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(opts.limit ?? AUTO_LIMIT);
  if (error) return { ...report, skipped: `대상 조회 실패: ${error.message}` };

  const rows = (data ?? []) as { id: string; title: string; outlet: string; published_at: string }[];
  for (let i = 0; i < rows.length; i++) {
    // 기사 1건 = 원문 읽기 + 요약(Haiku) + 이미지 — 30초 여유를 두고 다음 수집으로 미룹니다.
    if (Date.now() > opts.deadlineAt - 30_000) {
      report.deferred = rows.length - i;
      break;
    }
    const a = rows[i];
    const item: HomepageAutoItem = { id: a.id, title: a.title, outlet: a.outlet, publishedAt: a.published_at };
    const r = await publishArticleToHomepage(a.id, { publish: true });
    if (r.ok) report.posted.push({ ...item, url: r.post.url, no: r.post.no, imageNote: r.imageNote, summaryNote: r.summaryNote });
    else report.failed.push({ ...item, message: r.message });
  }

  const text = homepageAutoDmText(report);
  if (text) report.dmSent = (await sendSlackDMToUser(BOSS_SLACK_USER, text)).ok;
  return report;
}

// 관장 DM 문구 — 올린 것도 실패도 없으면 null(보내지 않음).
export function homepageAutoDmText(r: Pick<HomepageAutoReport, "posted" | "failed" | "deferred">): string | null {
  if (!r.posted.length && !r.failed.length) return null;
  const base = siteBaseUrl();
  const lines: string[] = [];
  if (r.posted.length) {
    lines.push(`📰 홈페이지 보도자료에 ${r.posted.length}건 올렸어요:`);
    for (const p of r.posted) {
      const view = p.url ? slackLink(p.url, "보기") : "";
      const down = base ? slackLink(`${base}/press-news/homepage/takedown/${p.id}`, "내리기") : "";
      const short = p.summaryNote ? " _(요약 대신 제목 1문장)_" : "";
      lines.push(`• ${p.title} (${p.outlet}) ${[view, down].filter(Boolean).join(" ")}${short}`.trim());
    }
  }
  if (r.failed.length) {
    lines.push(`⚠️ 실패 ${r.failed.length}건:`);
    for (const f of r.failed) lines.push(`• ${f.title} (${f.outlet}) — ${f.message}`);
  }
  if (r.deferred) lines.push(`(시간 한도로 ${r.deferred}건은 다음 수집 때 올립니다)`);
  return lines.join("\n");
}
