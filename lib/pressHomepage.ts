// =====================================================================
// 언론보도 → 홈페이지 게시 (press_articles 기록 포함) — PRESS_AUTOMATION 3-8
//   * 서버 전용. 권한 검사는 호출하는 서버 액션이 합니다(여기는 권한을 보지 않음).
//   * 범위(homepage_scope): 이 환경의 키 범위(test|live). 개발·운영이 같은 DB 를 쓰므로
//     다른 범위로 올린 기록은 "아직 안 올림"으로 봅니다(11/3 test 시험 게시 1건 포함).
//   * external_id: 처음은 press_articles.id. 같은 범위에서 삭제(deleted)한 뒤 다시 올리면
//     {id}-r2, -r3 … (홈페이지는 지운 글도 ID 를 계속 점유합니다).
//   * 2026-12 관장 결정
//     - publish 옵션: true 면 처음부터 공개(published)로 등록. 공개는 live 키(운영)에서만.
//     - 같은 범위의 비공개 글(내린 글 포함)은 새로 만들지 않고 공개로 바꿉니다.
//     - 대상 조건: review_status auto/approved · url_status 'ok' · 묶음기사 아님
//       (allowRoundup 으로 묶음기사 허용 — 화면에서 직접 고른 경우).
//     - 모든 실패(네트워크·이미지·홈페이지 거절·기록 실패)를 homepage_error 에 남기고
//       homepage_attempts +1. 성공하면 0. 자동 게시는 3회 실패한 기사를 건너뜁니다.
//     - 본문(summary 칸) 첫 줄 "○○일보 2026.11.20 보도" — 홈페이지 목록 날짜는 등록일이라(API 로 지정 불가)
//       보도일 순서가 헷갈리지 않게. reported_date 에도 보도일을 보냅니다(본문에 표시).
//   * 2026-12 다듬기: 제목 앞 [언론사] · 빈 줄 뒤 요약 2~3문장(Haiku, lib/pressHomepageSummary) ·
//     대표 이미지 긴 쪽 640px. 원문 링크는 source_url 칸(홈페이지가 자동 표시). 이미 올린 글은
//     refreshHomepagePost 로 같은 글 번호를 갱신.
//   * 내리기: 기본은 비공개 전환(update status=draft — 글 번호 유지, 다시 공개 가능).
//     mode='delete' 는 논리 삭제(다시 올리면 새 external_id).
// =====================================================================

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  HOMEPAGE_NEWS_LIMITS,
  HomepageNewsError,
  homepageNewsConfig,
  homepageNewsCreate,
  homepageNewsDelete,
  homepageNewsErrorText,
  homepageNewsUpdate,
  type HomepageNewsPost,
  type HomepageScope,
} from "@/lib/homepageNewsPublish";
import { fetchArticleImage, loadPressImage, PressImageError, shrinkStoredPressImage } from "@/lib/pressImage";
import { generateHomepageSummary } from "@/lib/pressHomepageSummary";

export const HOMEPAGE_MAX_AUTO_ATTEMPTS = 3;

export type PressHomepageRow = {
  id: string;
  published_at: string;
  outlet: string;
  title: string;
  url: string;
  is_roundup: boolean;
  url_status: string | null;
  review_status: "auto" | "needs_review" | "approved" | "rejected";
  homepage_scope: HomepageScope | null;
  homepage_external_id: string | null;
  homepage_no: number | null;
  homepage_status: "draft" | "published" | "deleted" | null;
  homepage_summary: string | null;
  homepage_image_path: string | null;
  homepage_posted_at: string | null;
  homepage_error: string | null;
  homepage_attempts: number | null;
};

export const PRESS_HOMEPAGE_COLS =
  "id,published_at,outlet,title,url,is_roundup,url_status,review_status,homepage_scope,homepage_external_id,homepage_no,homepage_status,homepage_summary,homepage_image_path,homepage_posted_at,homepage_error,homepage_attempts";

async function loadRow(articleId: string): Promise<PressHomepageRow> {
  const { data, error } = await supabaseAdmin.from("press_articles").select(PRESS_HOMEPAGE_COLS).eq("id", articleId).maybeSingle();
  if (error) throw new Error(`기사 조회 실패: ${error.message}`);
  if (!data) throw new Error("기사를 찾을 수 없습니다.");
  return data as unknown as PressHomepageRow;
}

// --- 조건 -----------------------------------------------------------------
// 올리면 안 되는 사유(없으면 null). 화면 배지와 같은 기준.
export function homepageBlockReason(
  row: Pick<PressHomepageRow, "review_status" | "url_status" | "is_roundup">,
  opts: { allowRoundup?: boolean } = {},
): string | null {
  if (row.review_status !== "auto" && row.review_status !== "approved") {
    return "확인 필요(또는 제외)인 기사는 올릴 수 없습니다. 보도자료 기자 화면에서 먼저 승인해 주세요.";
  }
  if ((row.url_status ?? "ok") !== "ok") return "기사 주소 확인이 필요합니다. 보도자료 기자 화면에서 주소를 고쳐 주세요.";
  if (row.is_roundup && !opts.allowRoundup) return "묶음기사는 자동으로 올리지 않습니다(화면에서 직접 골라 올리세요).";
  return null;
}

// 이 범위에서 공개 중인지.
export function isPublishedIn(row: Pick<PressHomepageRow, "homepage_scope" | "homepage_status">, scope: HomepageScope): boolean {
  return row.homepage_scope === scope && row.homepage_status === "published";
}

// --- 제목·본문 -----------------------------------------------------------------
// 제목 "[국제신문] 동래구청소년센터, …" — 홈페이지 기존 보도자료 글 형식.
//   기사 제목이 이미 대괄호로 시작하면(“[단독]”, “[국제신문]” 등) 겹치지 않게 그대로, 언론사명이 비면 그대로.
export function homepageTitleFor(row: Pick<PressHomepageRow, "outlet" | "title">): string {
  const title = row.title.trim();
  const outlet = row.outlet.trim();
  if (!outlet || /^[\[［【〔]/.test(title)) return title.slice(0, HOMEPAGE_NEWS_LIMITS.title);
  return `[${outlet}] ${title}`.slice(0, HOMEPAGE_NEWS_LIMITS.title);
}

// 첫 줄 "부산일보 2026.11.20 보도" — 홈페이지 목록 날짜는 등록일이라 보도일을 본문 첫 줄에.
export function reportedLine(row: Pick<PressHomepageRow, "outlet" | "published_at">): string {
  const [y, m, d] = row.published_at.slice(0, 10).split("-");
  return `${row.outlet} ${y}.${m}.${d} 보도`.trim();
}

// 저장된 요약 문장. 예전 형식("보도일 줄\n제목" — 12월 초 자동 공개분)은 요약이 없는 것으로 봅니다.
export function storedSummaryText(
  row: Pick<PressHomepageRow, "outlet" | "published_at" | "title" | "homepage_summary">,
): string | null {
  let s = (row.homepage_summary ?? "").trim();
  if (!s) return null;
  const line = reportedLine(row);
  if (s.startsWith(line)) s = s.slice(line.length).trim();
  if (!s || s === row.title.trim()) return null;
  return s;
}

// 홈페이지 summary 칸 = 본문 글. "국제신문 2026.09.08 보도" / 빈 줄 / 요약 2~3문장.
//   원문 링크는 API 의 source_url 칸으로 보냅니다 — 홈페이지가 본문 아래 '원문 링크'를 자동으로 붙입니다
//   (API 문서: 본문은 언론사·보도일·이미지·요약·원문 링크로 자동 구성). 그래서 링크 줄을 요약에 또 넣지 않습니다.
//   기사 본문 문단은 넣지 않습니다(저작권).
export function composeHomepageBody(row: Pick<PressHomepageRow, "outlet" | "published_at">, text: string): string {
  return `${reportedLine(row)}\n\n${text.trim()}`;
}

// 요약 문장 — 저장된 것이 있으면 그대로(기사당 1회), 없거나 force 면 새로 만듭니다.
//   Haiku 가 원문을 읽고 만든 요약만 저장합니다. 제목 1문장(실패 대비)은 저장하지 않아 다음에 다시 시도합니다.
export async function ensureHomepageSummary(
  row: PressHomepageRow,
  opts: { force?: boolean } = {},
): Promise<{ text: string; generated: boolean; note: string | null }> {
  if (!opts.force) {
    const saved = storedSummaryText(row);
    if (saved) return { text: saved, generated: true, note: null };
  }
  const r = await generateHomepageSummary(row);
  if (r.generated) {
    const { error } = await supabaseAdmin.from("press_articles").update({ homepage_summary: r.text }).eq("id", row.id);
    if (error) return { ...r, note: `요약은 만들었지만 저장하지 못했습니다: ${error.message}` };
  }
  return r;
}

// [요약 다시 만들기] — 원문을 다시 읽어 새로 만듭니다(Haiku 재호출은 이 버튼으로만).
export async function regenerateHomepageSummary(
  articleId: string,
): Promise<{ ok: true; text: string; generated: boolean; note: string | null } | { ok: false; message: string }> {
  let row: PressHomepageRow;
  try {
    row = await loadRow(articleId);
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "기사를 찾을 수 없습니다." };
  }
  const r = await ensureHomepageSummary(row, { force: true });
  return { ok: true, ...r };
}

// 직원이 고친 요약 저장. 빈 값이면 지움(다음에 다시 만듦).
export async function saveHomepageSummary(articleId: string, text: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const clean = text.replace(/\r\n?/g, "\n").trim();
  if (clean.length > 1000) return { ok: false, message: "요약은 1000자 이내로 적어 주세요." };
  const { error } = await supabaseAdmin
    .from("press_articles")
    .update({ homepage_summary: clean || null })
    .eq("id", articleId);
  return error ? { ok: false, message: `저장하지 못했습니다: ${error.message}` } : { ok: true };
}

// 이 범위에서 다음에 쓸 external_id.
function nextExternalId(row: PressHomepageRow, scope: HomepageScope): string {
  if (row.homepage_scope !== scope || !row.homepage_external_id) return row.id;
  if (row.homepage_status !== "deleted") return row.homepage_external_id; // 재시도 — 같은 ID
  const m = row.homepage_external_id.match(/-r(\d+)$/);
  return `${row.id}-r${m ? Number(m[1]) + 1 : 2}`;
}

// --- 대표 이미지 -------------------------------------------------------------
// 이미 보관된 게 있으면 그것(예전 1600px 규칙이면 640px 로 줄여 새로 보관), 없으면 기사 페이지
//   og:image 를 가져와 640px 로 보관. 못 찾으면 null(이미지 없이 등록 가능). 실패 사유는 note.
export async function ensureArticleImage(
  articleId: string,
): Promise<{ path: string | null; sourceUrl: string | null; note: string | null }> {
  const row = await loadRow(articleId);
  try {
    if (row.homepage_image_path) {
      const shrunk = await shrinkStoredPressImage(row.id, row.homepage_image_path);
      if (!shrunk) return { path: row.homepage_image_path, sourceUrl: null, note: null };
      const { error } = await supabaseAdmin.from("press_articles").update({ homepage_image_path: shrunk.path }).eq("id", row.id);
      if (error) throw new Error(`이미지 기록 실패: ${error.message}`);
      return { path: shrunk.path, sourceUrl: null, note: null };
    }
    const img = await fetchArticleImage(row.id, row.url);
    if (!img) return { path: null, sourceUrl: null, note: "기사 페이지에 대표 이미지가 없습니다." };
    const { error } = await supabaseAdmin
      .from("press_articles")
      .update({ homepage_image_path: img.path })
      .eq("id", row.id);
    if (error) throw new Error(`이미지 기록 실패: ${error.message}`);
    return { path: img.path, sourceUrl: img.sourceUrl, note: null };
  } catch (e) {
    const note = e instanceof PressImageError || e instanceof Error ? e.message : "대표 이미지를 가져오지 못했습니다.";
    return { path: null, sourceUrl: null, note };
  }
}

// --- 실패 기록 ---------------------------------------------------------------
function failureText(e: unknown): string {
  if (e instanceof HomepageNewsError) return homepageNewsErrorText(e);
  if (e instanceof PressImageError) return `이미지 처리 실패: ${e.message}`;
  return e instanceof Error ? e.message : "홈페이지 게시 중 알 수 없는 오류가 났습니다.";
}

async function recordFailure(row: PressHomepageRow, message: string): Promise<void> {
  try {
    await supabaseAdmin
      .from("press_articles")
      .update({
        homepage_error: message.slice(0, 500),
        homepage_attempts: (row.homepage_attempts ?? 0) + 1,
        homepage_updated_at: new Date().toISOString(),
      })
      .eq("id", row.id);
  } catch {
    // 기록 실패는 호출부 결과(실패 메시지)로 이미 드러납니다.
  }
}

// --- 올릴 내용 준비(게시·갱신 공용) ---------------------------------------------
type HomepageImage = { bytes: Uint8Array; filename: string; mime: string };
type PreparedContent = {
  title: string;
  body: string;
  image: HomepageImage | null;
  summaryNote: string | null; // 요약을 못 만들어 제목 1문장으로 올렸으면 사유
  imageNote: string | null; // 이미지 없이 올렸으면 사유
};

async function prepareContent(
  row: PressHomepageRow,
  opts: { summary?: string; withImage?: boolean; forceSummary?: boolean },
): Promise<PreparedContent> {
  let text: string;
  let summaryNote: string | null = null;
  const custom = opts.summary?.trim();
  if (custom) {
    text = custom;
    await saveHomepageSummary(row.id, custom);
  } else {
    const s = await ensureHomepageSummary(row, { force: opts.forceSummary });
    text = s.text;
    summaryNote = s.generated ? null : (s.note ?? "요약을 만들지 못해 제목으로 1문장만 넣었습니다.");
  }

  let image: HomepageImage | null = null;
  let imageNote: string | null = null;
  if (opts.withImage !== false) {
    try {
      const prepared = await ensureArticleImage(row.id);
      imageNote = prepared.note;
      if (prepared.path) image = { bytes: await loadPressImage(prepared.path), filename: "press.jpg", mime: "image/jpeg" };
    } catch (e) {
      imageNote = e instanceof Error ? e.message : "대표 이미지를 불러오지 못했습니다.";
      image = null;
    }
  }
  return { title: homepageTitleFor(row), body: composeHomepageBody(row, text), image, summaryNote, imageNote };
}

// 올라갔지만 덜 갖춘 점 — homepage_error 에 남깁니다(실패 횟수에는 넣지 않음).
function postedNote(c: Pick<PreparedContent, "summaryNote" | "imageNote">): string | null {
  const parts = [c.summaryNote ? `요약 대신 제목 1문장: ${c.summaryNote}` : null, c.imageNote ? `이미지 없음: ${c.imageNote}` : null].filter(Boolean);
  return parts.length ? `(게시됨) ${parts.join(" / ")}`.slice(0, 500) : null;
}

// --- 게시 ---------------------------------------------------------------------
export type HomepagePublishResult =
  | {
      ok: true;
      kind: "created" | "existing" | "republished" | "refreshed";
      scope: HomepageScope;
      post: HomepageNewsPost;
      imageNote: string | null; // 이미지 없이 올렸으면 사유
      summaryNote: string | null; // 요약 대신 제목 1문장으로 올렸으면 사유
    }
  | { ok: false; message: string };

// 기사 1건을 홈페이지에 올립니다(공개 또는 비공개).
//   제목 [언론사] · 본문(보도일 줄 + 요약) · 대표 이미지 640px. summary 를 주면 그 요약 문장을 저장하고 씁니다.
export async function publishArticleToHomepage(
  articleId: string,
  opts: { publish: boolean; allowRoundup?: boolean; summary?: string; withImage?: boolean },
): Promise<HomepagePublishResult> {
  const cfg = homepageNewsConfig();
  if (!cfg) return { ok: false, message: "홈페이지 게시 키가 설정되지 않았습니다." };
  if (opts.publish && cfg.scope !== "live") {
    return { ok: false, message: "공개 게시는 운영(Production) 환경에서만 할 수 있습니다(지금은 테스트 키)." };
  }

  let row: PressHomepageRow;
  try {
    row = await loadRow(articleId);
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "기사를 찾을 수 없습니다." };
  }

  const blocked = homepageBlockReason(row, { allowRoundup: opts.allowRoundup });
  if (blocked) return { ok: false, message: blocked };
  if (isPublishedIn(row, cfg.scope)) {
    return { ok: false, message: `이미 홈페이지에 공개된 기사입니다(글 번호 ${row.homepage_no}).` };
  }
  const reDraft = row.homepage_scope === cfg.scope && row.homepage_no !== null && row.homepage_status === "draft";
  if (reDraft && !opts.publish) {
    return { ok: false, message: `이미 홈페이지에 비공개로 올라가 있습니다(글 번호 ${row.homepage_no}).` };
  }

  const status = opts.publish ? "published" : "draft";
  const now = () => new Date().toISOString();

  let content: PreparedContent;
  try {
    content = await prepareContent(row, { summary: opts.summary, withImage: opts.withImage });
  } catch (e) {
    const message = failureText(e);
    await recordFailure(row, message);
    return { ok: false, message };
  }
  if (content.body.length > HOMEPAGE_NEWS_LIMITS.summary) {
    const message = "본문(요약)이 4000자를 넘습니다.";
    await recordFailure(row, message);
    return { ok: false, message };
  }

  // 같은 범위의 비공개 글(직접 비공개 등록했거나 내린 글) — 새로 만들지 않고 같은 글 번호를 지금 규칙으로 고쳐 공개.
  if (reDraft && row.homepage_no !== null) {
    try {
      const post = await homepageNewsUpdate({
        no: row.homepage_no,
        title: content.title,
        summary: content.body,
        status: "published",
        ...(content.image ? { image: content.image } : {}),
      });
      const { error } = await supabaseAdmin
        .from("press_articles")
        .update({ homepage_status: post.status, homepage_updated_at: now(), homepage_error: postedNote(content), homepage_attempts: 0 })
        .eq("id", row.id);
      if (error) throw new Error(`홈페이지 공개는 됐지만 기록에 실패했습니다: ${error.message}`);
      return { ok: true, kind: "republished", scope: cfg.scope, post, imageNote: content.imageNote, summaryNote: content.summaryNote };
    } catch (e) {
      const message = failureText(e);
      await recordFailure(row, message);
      return { ok: false, message };
    }
  }

  const externalId = nextExternalId(row, cfg.scope);
  try {
    const r = await homepageNewsCreate({
      external_id: externalId,
      title: content.title,
      publisher: row.outlet.slice(0, HOMEPAGE_NEWS_LIMITS.publisher),
      reported_date: row.published_at.slice(0, 10),
      source_url: row.url,
      summary: content.body,
      status,
      image: content.image,
    });
    let post = r.post;
    // 409(이미 있던 글)인데 상태가 다르면 맞춰 줍니다(응답 유실 뒤 재시도 등).
    if (r.kind === "existing" && opts.publish && post.status === "draft") {
      post = await homepageNewsUpdate({ no: post.no, status: "published" });
    }
    const { error } = await supabaseAdmin
      .from("press_articles")
      .update({
        homepage_scope: cfg.scope,
        homepage_external_id: externalId,
        homepage_no: post.no,
        homepage_status: post.status,
        homepage_posted_at: now(),
        homepage_updated_at: now(),
        homepage_error: postedNote(content),
        homepage_attempts: 0,
      })
      .eq("id", row.id);
    if (error) {
      // 홈페이지에는 올라갔음 — 다시 시도하면 같은 external_id 409 → 이 글로 연결됩니다.
      const message = `홈페이지 등록은 됐지만 기록에 실패했습니다. 다시 시도해 주세요. (${error.message})`;
      await recordFailure(row, message);
      return { ok: false, message };
    }
    return { ok: true, kind: r.kind, scope: cfg.scope, post, imageNote: content.imageNote, summaryNote: content.summaryNote };
  } catch (e) {
    const message = failureText(e);
    await recordFailure(row, message);
    return { ok: false, message };
  }
}

// [제목·본문 다시 만들어 갱신] — 이미 올라간 글(같은 글 번호)을 지금 규칙으로 고칩니다.
//   제목 [언론사] + 요약 새로 만들기 + 이미지 640px. 공개·비공개 상태는 그대로 둡니다.
//   이미지를 준비하지 못하면 홈페이지의 기존 이미지를 그대로 둡니다(API 가 이미지 제거를 지원하지 않음).
export async function refreshHomepagePost(articleId: string): Promise<HomepagePublishResult> {
  const cfg = homepageNewsConfig();
  if (!cfg) return { ok: false, message: "홈페이지 게시 키가 설정되지 않았습니다." };
  let row: PressHomepageRow;
  try {
    row = await loadRow(articleId);
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "기사를 찾을 수 없습니다." };
  }
  if (row.homepage_scope !== cfg.scope || row.homepage_no === null || row.homepage_status === "deleted" || !row.homepage_status) {
    return { ok: false, message: "이 환경의 홈페이지에 올라간 글이 없습니다." };
  }
  try {
    const content = await prepareContent(row, { forceSummary: true });
    if (content.body.length > HOMEPAGE_NEWS_LIMITS.summary) return { ok: false, message: "본문(요약)이 4000자를 넘습니다." };
    const post = await homepageNewsUpdate({
      no: row.homepage_no,
      title: content.title,
      publisher: row.outlet.slice(0, HOMEPAGE_NEWS_LIMITS.publisher),
      reported_date: row.published_at.slice(0, 10),
      source_url: row.url,
      summary: content.body,
      ...(content.image ? { image: content.image } : {}),
    });
    const { error } = await supabaseAdmin
      .from("press_articles")
      .update({ homepage_status: post.status, homepage_updated_at: new Date().toISOString(), homepage_error: postedNote(content) })
      .eq("id", row.id);
    if (error) return { ok: false, message: `홈페이지는 갱신됐지만 기록에 실패했습니다: ${error.message}` };
    return { ok: true, kind: "refreshed", scope: cfg.scope, post, imageNote: content.imageNote, summaryNote: content.summaryNote };
  } catch (e) {
    return { ok: false, message: failureText(e) };
  }
}

// [홈페이지 비공개 등록] — 예전 이름(호환). 첫 등록을 비공개로.
export async function createHomepageDraft(
  articleId: string,
  opts: { summary?: string; withImage?: boolean; allowRoundup?: boolean } = {},
): Promise<HomepagePublishResult> {
  return publishArticleToHomepage(articleId, { ...opts, publish: false });
}

// 이미 올라간 비공개 글을 공개로.
export async function publishHomepageDraft(articleId: string): Promise<HomepagePublishResult> {
  const cfg = homepageNewsConfig();
  if (!cfg) return { ok: false, message: "홈페이지 게시 키가 설정되지 않았습니다." };
  const row = await loadRow(articleId);
  if (row.homepage_scope !== cfg.scope || row.homepage_no === null || row.homepage_status !== "draft") {
    return { ok: false, message: "이 환경에 비공개로 올라간 글이 없습니다." };
  }
  return publishArticleToHomepage(articleId, { publish: true, allowRoundup: true });
}

// --- 내리기 -------------------------------------------------------------------
export type HomepageTakeDownResult = { ok: true; status: "draft" | "deleted"; no: number } | { ok: false; message: string };

// mode 'draft'(기본) = 비공개 전환, 'delete' = 논리 삭제.
export async function takeDownHomepageArticle(
  articleId: string,
  mode: "draft" | "delete" = "draft",
): Promise<HomepageTakeDownResult> {
  const cfg = homepageNewsConfig();
  if (!cfg) return { ok: false, message: "홈페이지 게시 키가 설정되지 않았습니다." };
  let row: PressHomepageRow;
  try {
    row = await loadRow(articleId);
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "기사를 찾을 수 없습니다." };
  }
  if (row.homepage_scope !== cfg.scope || row.homepage_no === null || row.homepage_status === "deleted") {
    return { ok: false, message: "이 환경의 홈페이지에 올라간 글이 없습니다." };
  }
  if (mode === "draft" && row.homepage_status === "draft") {
    return { ok: true, status: "draft", no: row.homepage_no };
  }
  try {
    let status: "draft" | "deleted";
    if (mode === "delete") {
      await homepageNewsDelete(row.homepage_no);
      status = "deleted";
    } else {
      await homepageNewsUpdate({ no: row.homepage_no, status: "draft" });
      status = "draft";
    }
    const { error } = await supabaseAdmin
      .from("press_articles")
      .update({ homepage_status: status, homepage_updated_at: new Date().toISOString(), homepage_error: null })
      .eq("id", row.id);
    if (error) return { ok: false, message: `홈페이지에서는 내렸지만 기록에 실패했습니다: ${error.message}` };
    return { ok: true, status, no: row.homepage_no };
  } catch (e) {
    const message = failureText(e);
    try {
      await supabaseAdmin
        .from("press_articles")
        .update({ homepage_error: `내리기 실패: ${message}`.slice(0, 500), homepage_updated_at: new Date().toISOString() })
        .eq("id", row.id);
    } catch {
      /* 결과 메시지로 드러남 */
    }
    return { ok: false, message };
  }
}
