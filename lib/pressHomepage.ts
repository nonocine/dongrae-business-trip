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
//     - 요약 첫 줄 "○○일보 2026.11.20 보도" — 홈페이지 목록 날짜는 등록일이라(API 로 지정 불가)
//       보도일 순서가 헷갈리지 않게. reported_date 에도 보도일을 보냅니다(본문에 표시).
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
import { fetchArticleImage, loadPressImage, PressImageError } from "@/lib/pressImage";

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

// --- 요약 -----------------------------------------------------------------
// 첫 줄 "부산일보 2026.11.20 보도".
export function reportedLine(row: Pick<PressHomepageRow, "outlet" | "published_at">): string {
  const [y, m, d] = row.published_at.slice(0, 10).split("-");
  return `${row.outlet} ${y}.${m}.${d} 보도`;
}

// 요약 초안 — 본문을 복사하지 않습니다(링크·요약 원칙). 첫 줄은 보도일 줄.
export function defaultHomepageSummary(row: Pick<PressHomepageRow, "outlet" | "published_at" | "title">): string {
  return `${reportedLine(row)}\n${row.title}`;
}

// 저장된(직원이 다듬은) 요약이 있으면 그 앞에 보도일 줄을 보장합니다.
export function homepageSummaryFor(
  row: Pick<PressHomepageRow, "outlet" | "published_at" | "title" | "homepage_summary">,
  custom?: string,
): string {
  const base = (custom ?? row.homepage_summary ?? "").trim();
  if (!base) return defaultHomepageSummary(row);
  const line = reportedLine(row);
  return base.startsWith(line) ? base : `${line}\n${base}`;
}

// 이 범위에서 다음에 쓸 external_id.
function nextExternalId(row: PressHomepageRow, scope: HomepageScope): string {
  if (row.homepage_scope !== scope || !row.homepage_external_id) return row.id;
  if (row.homepage_status !== "deleted") return row.homepage_external_id; // 재시도 — 같은 ID
  const m = row.homepage_external_id.match(/-r(\d+)$/);
  return `${row.id}-r${m ? Number(m[1]) + 1 : 2}`;
}

// --- 대표 이미지 -------------------------------------------------------------
// 이미 보관된 게 있으면 그대로, 없으면 기사 페이지 og:image 를 가져와 보관.
//   못 찾으면 null(이미지 없이 등록 가능). 실패 사유는 note 로 돌려줍니다.
export async function ensureArticleImage(
  articleId: string,
): Promise<{ path: string | null; sourceUrl: string | null; note: string | null }> {
  const row = await loadRow(articleId);
  if (row.homepage_image_path) return { path: row.homepage_image_path, sourceUrl: null, note: null };
  try {
    const img = await fetchArticleImage(row.id, row.url);
    if (!img) return { path: null, sourceUrl: null, note: "기사 페이지에 대표 이미지가 없습니다." };
    const { error } = await supabaseAdmin
      .from("press_articles")
      .update({ homepage_image_path: img.path })
      .eq("id", row.id);
    if (error) throw new Error(`이미지 기록 실패: ${error.message}`);
    return { path: img.path, sourceUrl: img.sourceUrl, note: null };
  } catch (e) {
    const note = e instanceof PressImageError ? e.message : "대표 이미지를 가져오지 못했습니다.";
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

// --- 게시 ---------------------------------------------------------------------
export type HomepagePublishResult =
  | {
      ok: true;
      kind: "created" | "existing" | "republished";
      scope: HomepageScope;
      post: HomepageNewsPost;
      imageNote: string | null; // 이미지 없이 올렸으면 사유
    }
  | { ok: false; message: string };

// 기사 1건을 홈페이지에 올립니다(공개 또는 비공개).
//   summary 를 주면 그걸(앞에 보도일 줄 보장), 없으면 저장된 요약 → 초안.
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

  const status = opts.publish ? "published" : "draft";
  const now = () => new Date().toISOString();

  // 같은 범위의 비공개 글(직접 비공개 등록했거나 내린 글) — 새로 만들지 않고 상태만 바꿉니다.
  if (row.homepage_scope === cfg.scope && row.homepage_no !== null && row.homepage_status === "draft") {
    if (!opts.publish) return { ok: false, message: `이미 홈페이지에 비공개로 올라가 있습니다(글 번호 ${row.homepage_no}).` };
    try {
      const post = await homepageNewsUpdate({ no: row.homepage_no, status: "published" });
      const { error } = await supabaseAdmin
        .from("press_articles")
        .update({ homepage_status: post.status, homepage_updated_at: now(), homepage_error: null, homepage_attempts: 0 })
        .eq("id", row.id);
      if (error) throw new Error(`홈페이지 공개는 됐지만 기록에 실패했습니다: ${error.message}`);
      return { ok: true, kind: "republished", scope: cfg.scope, post, imageNote: null };
    } catch (e) {
      const message = failureText(e);
      await recordFailure(row, message);
      return { ok: false, message };
    }
  }

  const summary = homepageSummaryFor(row, opts.summary);
  if (summary.length > HOMEPAGE_NEWS_LIMITS.summary) {
    const message = "요약이 4000자를 넘습니다.";
    await recordFailure(row, message);
    return { ok: false, message };
  }

  // 대표 이미지 — 못 가져와도 이미지 없이 올립니다(사유는 기록).
  let imageNote: string | null = null;
  let image: { bytes: Uint8Array; filename: string; mime: string } | null = null;
  if (opts.withImage !== false) {
    try {
      const prepared = await ensureArticleImage(row.id);
      imageNote = prepared.note;
      if (prepared.path) {
        image = { bytes: await loadPressImage(prepared.path), filename: "press.jpg", mime: "image/jpeg" };
      }
    } catch (e) {
      imageNote = e instanceof Error ? e.message : "대표 이미지를 불러오지 못했습니다.";
      image = null;
    }
  }

  const externalId = nextExternalId(row, cfg.scope);
  try {
    const r = await homepageNewsCreate({
      external_id: externalId,
      title: row.title.slice(0, HOMEPAGE_NEWS_LIMITS.title),
      publisher: row.outlet.slice(0, HOMEPAGE_NEWS_LIMITS.publisher),
      reported_date: row.published_at.slice(0, 10),
      source_url: row.url,
      summary,
      status,
      image,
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
        homepage_summary: summary,
        homepage_posted_at: now(),
        homepage_updated_at: now(),
        // 올라갔지만 이미지 없이 — 사유만 남깁니다(실패 횟수에는 넣지 않음).
        homepage_error: imageNote ? `(게시됨 · 이미지 없음) ${imageNote}`.slice(0, 500) : null,
        homepage_attempts: 0,
      })
      .eq("id", row.id);
    if (error) {
      // 홈페이지에는 올라갔음 — 다시 시도하면 같은 external_id 409 → 이 글로 연결됩니다.
      const message = `홈페이지 등록은 됐지만 기록에 실패했습니다. 다시 시도해 주세요. (${error.message})`;
      await recordFailure(row, message);
      return { ok: false, message };
    }
    return { ok: true, kind: r.kind, scope: cfg.scope, post, imageNote };
  } catch (e) {
    const message = failureText(e);
    await recordFailure({ ...row, homepage_summary: summary }, message);
    return { ok: false, message };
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
