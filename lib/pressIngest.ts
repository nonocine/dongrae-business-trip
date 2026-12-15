import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  PRESS_COLLECTOR_PROMOTION_AUTHOR,
  PRESS_PROMOTION_AUTHOR,
  PRESS_PROMOTION_CATEGORY,
  reporterStatusOf,
  type PressArticleSource,
  type PressIngestItem,
  type PressIngestReporter,
  type PressReporterStatus,
} from "@/lib/press";

// =====================================================================
// 헤르메스 입구 처리 — 검증을 통과한 기사 1건을 DB 에 반영합니다.
//   (docs/PRESS_AUTOMATION.md 3-3 + 관장 지시 2026-10-24)
//
//   순서
//     1) 기사 insert — url unique 가 중복 판정입니다. 이미 있으면 "exists" 로
//        끝내고 기자·실적은 건드리지 않습니다(기사 수가 늘지 않음).
//     2) 홍보 실적 — business_promotions(언론보도) 1줄. 묶음기사도 넣습니다(관장 결정
//        2026-11-03). 묶음기사는 홍보내용(title) 앞에 "[묶음기사] " 를 붙여 구분합니다.
//        같은 url 의 언론보도 행이 이미 있으면(수기 포함) 새로 만들지 않고 연결.
//     3) 기자 — 자동 칸만 갱신/생성. 수동 칸은 어떤 경우에도 쓰지 않습니다.
//     4) 기사에 reporter_id · promotion_id 연결.
//   2)~4) 중 실패하면 이번에 만든 기사·실적 행을 지워 되돌립니다. 그래야
//   헤르메스가 다시 보냈을 때 "exists" 로 건너뛰지 않고 처음부터 처리됩니다.
//   (4)가 실패하면 3)에서 올린 기사 수 1 은 되돌리지 못합니다 — 드문 경우라
//    오류 로그로만 남깁니다.)
//
//   ★ 동시성: 기자 갱신은 읽고-고쳐-쓰기입니다. 헤르메스는 하루 한 번 순서대로
//     보내므로 문제없지만, 같은 기자 기사를 병렬로 보내면 기사 수가 덜 셀 수
//     있습니다. 입구 라우트는 배열도 한 건씩 차례로 처리합니다.
//   ★ 이 모듈은 service_role 로 씁니다. 부르는 쪽(라우트)이 토큰을 확인합니다.
// =====================================================================

export type PressIngestResult = {
  url: string;
  article: "created" | "exists";
  reporter: "created" | "updated" | "skipped";
  reporter_status: PressReporterStatus;
  promotion: "created" | "linked" | "skipped";
  // 이름·언론사가 같은 기자에게 다른 이메일이 들어와 '변경 확인' 으로 보류했을 때.
  pending_email?: true;
};

type ReporterRow = {
  id: string;
  email: string | null;
  first_seen_at: string | null;
  last_article_at: string | null;
  article_count: number | null;
  pending_email: string | null;
};

const REPORTER_COLS =
  "id, email, first_seen_at, last_article_at, article_count, pending_email";

// 주소 정리 — 값이 빈 쿼리(…&kid=)·끝의 ?·&·#을 떼어 같은 기사가 두 주소로 들어오지 않게(2026-12 국제신문 중복).
export function normalizeArticleUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (u.searchParams.get(k) === "") u.searchParams.delete(k);
    return u.toString().replace(/[?&]$/, "");
  } catch {
    return raw.trim();
  }
}

// 같은 기사(언론사·제목·날짜 같음, 제외 안 됨)가 이미 있으면 그 기사.
async function findSameArticle(a: { outlet: string; title: string; published_at: string }) {
  const { data, error } = await supabaseAdmin
    .from("press_articles")
    .select("id, url, url_status, promotion_id")
    .eq("outlet", a.outlet)
    .eq("title", a.title)
    .eq("published_at", a.published_at)
    .neq("review_status", "rejected")
    .order("created_at", { ascending: true })
    .limit(1);
  if (error) fail("같은 기사 조회", error.message);
  return ((data ?? [])[0] as { id: string; url: string; url_status: string; promotion_id: string | null } | undefined) ?? null;
}

// 구글 경유 주소로 먼저 들어온 기사에 진짜 주소를 붙임(연결된 홍보 실적 주소도).
async function upgradeArticleUrl(id: string, promotionId: string | null, url: string) {
  const { error } = await supabaseAdmin.from("press_articles").update({ url, url_status: "ok" }).eq("id", id);
  if (error) fail("주소 고치기", error.message);
  if (promotionId) await supabaseAdmin.from("business_promotions").update({ url }).eq("id", promotionId);
}

function isUniqueViolation(err: { code?: string } | null): boolean {
  return err?.code === "23505";
}

// ilike 로 '같은 문자열(대소문자 무시)' 을 찾을 때 와일드카드를 무력화합니다.
function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

class IngestError extends Error {}

function fail(step: string, message: string): never {
  throw new IngestError(`${step}: ${message}`);
}

// --- 기자 ------------------------------------------------------------

// 자동 칸 갱신값. 기사 날짜가 더 이르면 first_seen_at 을, 같거나 늦으면 최근 기사를 바꿉니다.
function autoPatch(cur: ReporterRow, a: PressIngestItem["article"]) {
  const patch: Record<string, unknown> = {
    article_count: (cur.article_count ?? 0) + 1,
    updated_at: new Date().toISOString(),
  };
  if (!cur.first_seen_at || a.published_at < cur.first_seen_at) {
    patch.first_seen_at = a.published_at;
  }
  if (!cur.last_article_at || a.published_at >= cur.last_article_at) {
    patch.last_article_at = a.published_at;
    patch.last_article_title = a.title;
    patch.last_article_url = a.url;
  }
  return patch;
}

async function findByEmail(email: string): Promise<ReporterRow | null> {
  const { data, error } = await supabaseAdmin
    .from("press_reporters")
    .select(REPORTER_COLS)
    .ilike("email", escapeLike(email))
    .limit(1);
  if (error) fail("기자 조회(이메일)", error.message);
  return (data?.[0] as ReporterRow | undefined) ?? null;
}

async function findByNameOutlet(name: string, outlet: string): Promise<ReporterRow[]> {
  const { data, error } = await supabaseAdmin
    .from("press_reporters")
    .select(REPORTER_COLS)
    .eq("name", name)
    .eq("outlet", outlet)
    .order("last_article_at", { ascending: false, nullsFirst: false });
  if (error) fail("기자 조회(이름·언론사)", error.message);
  return (data ?? []) as ReporterRow[];
}

async function updateReporter(id: string, patch: Record<string, unknown>) {
  const { error } = await supabaseAdmin
    .from("press_reporters")
    .update(patch)
    .eq("id", id);
  if (error) fail("기자 갱신", error.message);
}

type ReporterOutcome = {
  id: string | null;
  action: PressIngestResult["reporter"];
  pendingEmail: boolean;
};

async function upsertReporter(
  item: PressIngestItem,
  retry = true,
): Promise<ReporterOutcome> {
  const r = item.reporter;
  const a = item.article;
  // 이름이 없으면 기자를 만들 수 없습니다(name not null) — 기사만 저장.
  if (!r || !r.name) return { id: null, action: "skipped", pendingEmail: false };

  if (r.email) {
    const byEmail = await findByEmail(r.email);
    if (byEmail) {
      await updateReporter(byEmail.id, autoPatch(byEmail, a));
      return { id: byEmail.id, action: "updated", pendingEmail: false };
    }
  }

  const same = await findByNameOutlet(r.name, r.outlet);
  if (same.length > 0) {
    if (!r.email) {
      // 이름만 온 기사 — 같은 이름·언론사 기자에게 붙입니다.
      const cur = same[0];
      await updateReporter(cur.id, autoPatch(cur, a));
      return { id: cur.id, action: "updated", pendingEmail: false };
    }
    // 이메일이 비어 있던 기자면 채워 넣습니다(다른 이메일이 아니라 '없던' 이메일).
    const blank = same.find((s) => !s.email);
    if (blank) {
      await updateReporter(blank.id, { ...autoPatch(blank, a), email: r.email });
      return { id: blank.id, action: "updated", pendingEmail: false };
    }
    // 이메일이 다른 같은 이름·언론사 기자 — 이메일은 그대로 두고 변경 확인으로 보류.
    const cur = same[0];
    await updateReporter(cur.id, {
      ...autoPatch(cur, a),
      pending_email: r.email,
      pending_email_url: a.url,
      pending_email_at: new Date().toISOString(),
    });
    return { id: cur.id, action: "updated", pendingEmail: true };
  }

  const { data, error } = await supabaseAdmin
    .from("press_reporters")
    .insert({
      name: r.name,
      email: r.email,
      outlet: r.outlet,
      first_seen_at: a.published_at,
      last_article_at: a.published_at,
      last_article_title: a.title,
      last_article_url: a.url,
      article_count: 1,
      source: "hermes",
    })
    .select("id")
    .single();
  if (error) {
    // 조회와 insert 사이에 같은 기자가 생긴 경우 — 한 번만 다시 찾아 갱신합니다.
    if (isUniqueViolation(error) && retry) return upsertReporter(item, false);
    fail("기자 추가", error.message);
  }
  return { id: (data as { id: string }).id, action: "created", pendingEmail: false };
}

// --- 홍보 실적 -------------------------------------------------------

async function linkPromotion(
  a: PressIngestItem["article"],
  author: string,
): Promise<{ id: string | null; action: PressIngestResult["promotion"] }> {
  const { data: found, error: findErr } = await supabaseAdmin
    .from("business_promotions")
    .select("id")
    .eq("category", PRESS_PROMOTION_CATEGORY)
    .eq("url", a.url)
    .order("created_at", { ascending: true })
    .limit(1);
  if (findErr) fail("실적 조회", findErr.message);
  if (found && found.length > 0) {
    return { id: (found[0] as { id: string }).id, action: "linked" };
  }

  const [y, m] = a.published_at.split("-");
  const { data, error } = await supabaseAdmin
    .from("business_promotions")
    .insert({
      report_year: Number(y),
      report_month: Number(m),
      activity_date: a.published_at,
      category: PRESS_PROMOTION_CATEGORY,
      title: promotionTitle(a),
      count: 1,
      url: a.url,
      description: a.outlet,
      author_name: author,
      source: "auto",
    })
    .select("id")
    .single();
  if (error) fail("실적 추가", error.message);
  return { id: (data as { id: string }).id, action: "created" };
}

// 홍보 실적 홍보내용 — 묶음기사는 앞에 표시(실적 화면에 비고 칸이 없어 제목으로 구분).
export const ROUNDUP_PROMOTION_PREFIX = "[묶음기사] ";
function promotionTitle(a: PressIngestItem["article"]): string {
  return a.is_roundup ? `${ROUNDUP_PROMOTION_PREFIX}${a.title}` : a.title;
}

// 이미 저장된 확정 기사(auto·approved)에 실적만 연결 — 묶음기사 실적 백필용.
//   이미 연결돼 있으면 건드리지 않습니다. 실패하면 이번에 만든 실적 행을 지웁니다.
export async function linkPromotionForArticle(articleId: string): Promise<PressIngestResult["promotion"]> {
  const { data, error } = await supabaseAdmin
    .from("press_articles")
    .select("published_at,outlet,title,url,event_group,is_roundup,source,review_status,promotion_id")
    .eq("id", articleId)
    .maybeSingle();
  if (error) fail("기사 조회", error.message);
  if (!data) fail("기사 조회", "기사를 찾을 수 없습니다.");
  const row = data as PressIngestItem["article"] & {
    source: PressArticleSource;
    review_status: string;
    promotion_id: string | null;
  };
  if (row.promotion_id) return "skipped";
  if (row.review_status !== "auto" && row.review_status !== "approved") return "skipped";
  const p = await linkPromotion(row, promotionAuthorOf(row.source));
  const { error: upErr } = await supabaseAdmin
    .from("press_articles")
    .update({ promotion_id: p.id })
    .eq("id", articleId)
    .is("promotion_id", null);
  if (upErr) {
    if (p.action === "created") await supabaseAdmin.from("business_promotions").delete().eq("id", p.id);
    fail("기사 연결", upErr.message);
  }
  return p.action;
}

// --- 진입점 ----------------------------------------------------------

// 자동 수집기(lib/pressCollect)용 선택 사항. 아무것도 안 주면 헤르메스 입구와 똑같이 동작합니다.
export type PressIngestOptions = {
  source?: PressArticleSource; // 기본 'hermes'
  // 'needs_review' — 기사 행만 저장하고 홍보 실적·기자는 건드리지 않습니다.
  //   사람이 승인하면(approvePressArticle) 그때 연결합니다.
  reviewStatus?: "auto" | "needs_review";
  reviewReason?: string | null;
  urlStatus?: "ok" | "needs_check"; // needs_check — 구글 경유 주소. 화면에서 직원이 고칩니다.
};

function promotionAuthorOf(source: PressArticleSource): string {
  return source === "hermes" || source === "manual" ? PRESS_PROMOTION_AUTHOR : PRESS_COLLECTOR_PROMOTION_AUTHOR;
}

// 기사 행이 이미 있을 때 2)~4) — 홍보 실적·기자·연결. 실패하면 이번에 만든 실적 행만 되돌리고 throw.
async function linkArticle(
  articleId: string,
  item: PressIngestItem,
  source: PressArticleSource,
): Promise<{ reporter: ReporterOutcome; promotion: { id: string | null; action: PressIngestResult["promotion"] } }> {
  let createdPromotionId: string | null = null;
  try {
    const promotion = await linkPromotion(item.article, promotionAuthorOf(source));
    if (promotion.action === "created") createdPromotionId = promotion.id;
    const reporter = await upsertReporter(item);
    const { error: linkErr } = await supabaseAdmin
      .from("press_articles")
      .update({
        reporter_id: reporter.id,
        promotion_id: promotion.id,
        reporter_status: reporterStatusOf(item.reporter),
      })
      .eq("id", articleId);
    if (linkErr) fail("기사 연결", linkErr.message);
    return { reporter, promotion };
  } catch (e) {
    if (createdPromotionId) {
      await supabaseAdmin.from("business_promotions").delete().eq("id", createdPromotionId);
    }
    throw e;
  }
}

export async function ingestPressItem(
  item: PressIngestItem,
  opts: PressIngestOptions = {},
): Promise<PressIngestResult> {
  const a = { ...item.article, url: normalizeArticleUrl(item.article.url) };
  item = { ...item, article: a };
  const reporterStatus = reporterStatusOf(item.reporter);
  const source = opts.source ?? "hermes";
  const reviewStatus = opts.reviewStatus ?? "auto";

  // 같은 기사가 다른 주소로 이미 있으면 새로 만들지 않음 — 먼저 들어온 쪽이 구글 경유 주소이고
  //   지금 것이 진짜 주소면 그 주소로 바꿔 줌(홍보 실적이 두 번 잡히지 않게).
  const same = await findSameArticle(a);
  if (same && same.url !== a.url) {
    if (same.url_status === "needs_check" && (opts.urlStatus ?? "ok") === "ok") {
      await upgradeArticleUrl(same.id, same.promotion_id, a.url).catch(() => undefined);
    }
    return { url: a.url, article: "exists", reporter: "skipped", reporter_status: reporterStatus, promotion: "skipped" };
  }

  const { data: inserted, error: insErr } = await supabaseAdmin
    .from("press_articles")
    .insert({
      published_at: a.published_at,
      outlet: a.outlet,
      title: a.title,
      url: a.url,
      event_group: a.event_group,
      is_roundup: a.is_roundup,
      reporter_status: reporterStatus,
      source,
      review_status: reviewStatus,
      review_reason: opts.reviewReason ?? null,
      url_status: opts.urlStatus ?? "ok",
    })
    .select("id")
    .single();
  if (insErr) {
    if (isUniqueViolation(insErr)) {
      return {
        url: a.url,
        article: "exists",
        reporter: "skipped",
        reporter_status: reporterStatus,
        promotion: "skipped",
      };
    }
    fail("기사 추가", insErr.message);
  }
  const articleId = (inserted as { id: string }).id;

  // 확인 필요 — 실적·기자는 승인 때.
  if (reviewStatus === "needs_review") {
    return { url: a.url, article: "created", reporter: "skipped", reporter_status: reporterStatus, promotion: "skipped" };
  }

  try {
    const { reporter, promotion } = await linkArticle(articleId, item, source);
    return {
      url: a.url,
      article: "created",
      reporter: reporter.action,
      reporter_status: reporterStatus,
      promotion: promotion.action,
      ...(reporter.pendingEmail ? { pending_email: true as const } : {}),
    };
  } catch (e) {
    // 되돌리기 — 실적은 linkArticle 이 지웠고, 기사도 지워 다음에 처음부터 처리되게 합니다.
    await supabaseAdmin.from("press_articles").delete().eq("id", articleId);
    throw e;
  }
}

// --- 확인 필요 기사 승인 ------------------------------------------------
//   needs_review 로 저장된 기사를 사람이 승인 — 그때 홍보 실적·기자를 연결합니다.
//   reporter 는 부르는 쪽이 원문을 다시 읽어 넘깁니다(못 읽으면 null → 기자 없이).
//   실패하면 상태를 needs_review 로 되돌립니다.
export async function approvePressArticle(
  articleId: string,
  reporter: PressIngestReporter,
): Promise<PressIngestResult> {
  const { data, error } = await supabaseAdmin
    .from("press_articles")
    .select("published_at,outlet,title,url,event_group,is_roundup,source,review_status")
    .eq("id", articleId)
    .maybeSingle();
  if (error) fail("기사 조회", error.message);
  if (!data) fail("기사 조회", "기사를 찾을 수 없습니다.");
  const row = data as PressIngestItem["article"] & { source: PressArticleSource; review_status: string };
  if (row.review_status !== "needs_review") fail("승인", "확인 필요 상태의 기사만 승인할 수 있습니다.");

  // 먼저 상태를 바꿔 두 번 눌러도 두 번 연결되지 않게 합니다(조건부 갱신).
  const { data: claimed, error: claimErr } = await supabaseAdmin
    .from("press_articles")
    .update({ review_status: "approved" })
    .eq("id", articleId)
    .eq("review_status", "needs_review")
    .select("id");
  if (claimErr) fail("승인", claimErr.message);
  if (!claimed || claimed.length === 0) fail("승인", "이미 처리된 기사입니다.");

  const item: PressIngestItem = {
    article: {
      published_at: row.published_at,
      outlet: row.outlet,
      title: row.title,
      url: row.url,
      event_group: row.event_group,
      is_roundup: row.is_roundup,
    },
    reporter: row.is_roundup ? null : reporter,
  };
  try {
    const { reporter: r, promotion } = await linkArticle(articleId, item, row.source);
    return {
      url: row.url,
      article: "exists",
      reporter: r.action,
      reporter_status: reporterStatusOf(item.reporter),
      promotion: promotion.action,
      ...(r.pendingEmail ? { pending_email: true as const } : {}),
    };
  } catch (e) {
    await supabaseAdmin.from("press_articles").update({ review_status: "needs_review" }).eq("id", articleId);
    throw e;
  }
}

// --- 주소 고치기 (url_status = needs_check) --------------------------------
//   구글 경유 주소로 저장된 기사를 직원이 실제 언론사 주소로 고칩니다.
//   * 연결된 홍보 실적 행의 url 도 같이 고칩니다.
//   * 확정 기사(auto·approved)이고 기자가 비어 있으면, 부르는 쪽이 새 주소에서 읽은 기자를 붙입니다.
export async function fixPressArticleUrl(
  articleId: string,
  rawUrl: string,
  reporter: PressIngestReporter,
): Promise<"fixed" | "merged"> {
  const url = normalizeArticleUrl(rawUrl);
  const { data, error } = await supabaseAdmin
    .from("press_articles")
    .select("published_at,outlet,title,url,event_group,is_roundup,review_status,reporter_id,promotion_id")
    .eq("id", articleId)
    .maybeSingle();
  if (error) fail("기사 조회", error.message);
  if (!data) fail("기사 조회", "기사를 찾을 수 없습니다.");
  const row = data as PressIngestItem["article"] & {
    review_status: string;
    reporter_id: string | null;
    promotion_id: string | null;
  };

  const { error: upErr } = await supabaseAdmin
    .from("press_articles")
    .update({ url, url_status: "ok" })
    .eq("id", articleId);
  if (upErr) {
    if (isUniqueViolation(upErr)) {
      await mergeIntoExisting(articleId, row.promotion_id);
      return "merged";
    }
    fail("주소 고치기", upErr.message);
  }
  if (row.promotion_id) {
    const { error: pErr } = await supabaseAdmin
      .from("business_promotions")
      .update({ url })
      .eq("id", row.promotion_id);
    if (pErr) console.error("[press] 실적 주소 갱신 실패:", pErr.message);
  }

  const confirmed = row.review_status === "auto" || row.review_status === "approved";
  if (confirmed && !row.reporter_id && !row.is_roundup && reporter?.name) {
    const item: PressIngestItem = { article: { ...row, url }, reporter };
    const r = await upsertReporter(item);
    await supabaseAdmin
      .from("press_articles")
      .update({ reporter_id: r.id, reporter_status: reporterStatusOf(reporter) })
      .eq("id", articleId);
  }
  return "fixed";
}

// 고친 주소의 기사가 이미 있음 = 같은 기사가 두 번 들어온 것 → 이 기사(구글 경유 사본)를 지우고,
//   이 기사만 쓰던 자동 홍보 실적도 지움(실적 중복 방지). 이미 있는 기사·실적은 그대로.
async function mergeIntoExisting(articleId: string, promotionId: string | null): Promise<void> {
  const { error } = await supabaseAdmin.from("press_articles").delete().eq("id", articleId);
  if (error) fail("중복 기사 정리", error.message);
  if (!promotionId) return;
  const { count } = await supabaseAdmin
    .from("press_articles")
    .select("id", { count: "exact", head: true })
    .eq("promotion_id", promotionId);
  if ((count ?? 0) === 0) {
    await supabaseAdmin.from("business_promotions").delete().eq("id", promotionId).eq("source", "auto");
  }
}

// [구글 주소 그대로 두기] — 언론사 주소를 못 찾을 때 넘어가기(실적·기자는 그대로).
export async function keepPressArticleUrl(articleId: string): Promise<void> {
  const { error } = await supabaseAdmin
    .from("press_articles")
    .update({ url_status: "ok" })
    .eq("id", articleId)
    .eq("url_status", "needs_check");
  if (error) fail("넘어가기", error.message);
}

// ---------------------------------------------------------------------
// 기자 못 찾은 기사에 기자 붙이기(2026-12) — 페이지에서 다시 찾기·직접 입력 공용.
//   묶음기사도 붙입니다(쓴 기자는 우리 소식을 다루는 기자라 배포 명단에 필요). 이미 기자가 있으면 그대로.
// ---------------------------------------------------------------------
export async function linkReporterToArticle(
  articleId: string,
  reporter: { name: string; email: string | null; outlet: string },
): Promise<"linked" | "skipped"> {
  const { data, error } = await supabaseAdmin
    .from("press_articles")
    .select("id, published_at, outlet, title, url, event_group, is_roundup, reporter_id")
    .eq("id", articleId)
    .maybeSingle();
  if (error) fail("기사 조회", error.message);
  const row = data as (PressIngestItem["article"] & { id: string; reporter_id: string | null }) | null;
  if (!row || row.reporter_id || !reporter.name) return "skipped";
  const r = await upsertReporter({ article: row, reporter });
  if (!r.id) return "skipped";
  const { error: upErr } = await supabaseAdmin
    .from("press_articles")
    .update({ reporter_id: r.id, reporter_status: reporterStatusOf(reporter) })
    .eq("id", articleId)
    .is("reporter_id", null);
  if (upErr) fail("기자 연결", upErr.message);
  return "linked";
}
