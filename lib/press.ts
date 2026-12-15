// =====================================================================
// 보도자료 기자·기사 — 타입과 순수 헬퍼 (docs/PRESS_AUTOMATION.md).
//   * 서버(입구 lib/pressIngest, 화면 액션)와 클라이언트 화면이 함께 import 합니다.
//     DB·비밀값에 닿는 코드는 여기 두지 않습니다.
//   * 칸 구분이 핵심입니다.
//       자동 칸 — 헤르메스 입구가 씀: first_seen_at, last_article_*, article_count
//       수동 칸 — 관장만 씀:         phone, beat, memo, receive_press_release,
//                                    last_thanks_sent_at
//     입구는 수동 칸을 어떤 경우에도 쓰지 않습니다(source='manual' 기자 포함).
// =====================================================================

export type PressReporter = {
  id: string;
  name: string;
  email: string | null;
  outlet: string;
  first_seen_at: string | null;
  last_article_at: string | null;
  last_article_title: string | null;
  last_article_url: string | null;
  article_count: number;
  phone: string | null;
  beat: string | null;
  memo: string | null;
  receive_press_release: boolean;
  last_thanks_sent_at: string | null;
  source: "hermes" | "manual" | "naver_import";
  tags: string[];
  pending_email: string | null;
  pending_email_url: string | null;
  pending_email_at: string | null;
  created_at: string;
  updated_at: string;
};

export type PressReporterStatus = "found" | "name_only" | "not_found";

export type PressArticle = {
  id: string;
  published_at: string;
  outlet: string;
  title: string;
  url: string;
  event_group: string | null;
  is_roundup: boolean;
  reporter_id: string | null;
  reporter_status: PressReporterStatus;
  promotion_id: string | null;
  release_id: string | null;
  source: PressArticleSource;
  // 자동 수집(docs/PRESS_COLLECT_동업자씨이전.md) — 헤르메스·수기 기사는 ok / auto.
  url_status: "ok" | "needs_check";
  review_status: PressReviewStatus;
  review_reason: string | null;
  created_at: string;
};

export type PressArticleSource = "hermes" | "manual" | "collector:naver" | "collector:google";

// auto·approved 만 "우리 기사"로 셉니다(슬랙·홍보 실적·홈페이지 게시).
//   needs_review — 사람이 판단할 때까지 보류, rejected — 숨김(지우지 않음: 다시 수집되지 않게).
export type PressReviewStatus = "auto" | "needs_review" | "approved" | "rejected";

export function isConfirmedArticle(a: Pick<PressArticle, "review_status">): boolean {
  return a.review_status === "auto" || a.review_status === "approved";
}

// 홍보 실적(business_promotions) 연결 — 구분값은 BusinessResultsDashboard 의
//   promotionCategories 안의 값을 그대로 씁니다(새 구분을 만들지 않습니다).
export const PRESS_PROMOTION_CATEGORY = "언론보도";
export const PRESS_PROMOTION_AUTHOR = "헤르메스 자동";
export const PRESS_COLLECTOR_PROMOTION_AUTHOR = "동업자씨 자동 수집";

// 입력 길이 상한 — 입구·관장 입력 공통.
export const PRESS_LIMITS = {
  url: 2000,
  title: 500,
  outlet: 100,
  eventGroup: 200,
  name: 50,
  email: 254,
  phone: 30,
  beat: 100,
  memo: 2000,
} as const;

// 한 번에 받는 기사 수 상한({ items: [...] }).
export const PRESS_BATCH_MAX = 50;

// 실용 수준의 이메일 형식 검사 — 공백 없음, @ 하나, 도메인에 점.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(s: string): boolean {
  return s.length <= PRESS_LIMITS.email && EMAIL_RE.test(s);
}

export function isHttpUrl(s: string): boolean {
  if (s.length > PRESS_LIMITS.url) return false;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

// YYYY-MM-DD 이면서 실제 달력 날짜(2026-02-30 거부).
export function isYmd(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return (
    y >= 2000 &&
    y <= 2100 &&
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === mo - 1 &&
    dt.getUTCDate() === d
  );
}

// 문자열 칸 정리 — 앞뒤 공백 제거, 빈 문자열은 null.
export function cleanText(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s.length > 0 ? s : null;
}

// --- 입구 입력 검증 -----------------------------------------------------

export type PressIngestArticle = {
  published_at: string;
  outlet: string;
  title: string;
  url: string;
  event_group: string | null;
  is_roundup: boolean;
};

// 기자 칸: 이름·이메일 둘 다 못 찾았으면 null(=not_found).
export type PressIngestReporter = {
  name: string | null;
  email: string | null;
  outlet: string;
} | null;

export type PressIngestItem = {
  article: PressIngestArticle;
  reporter: PressIngestReporter;
};

export type PressValidation =
  | { ok: true; item: PressIngestItem }
  | { ok: false; error: string };

function textField(
  obj: Record<string, unknown>,
  key: string,
  label: string,
  max: number,
  required: boolean,
): { ok: true; value: string | null } | { ok: false; error: string } {
  const raw = obj[key];
  if (raw != null && typeof raw !== "string") {
    return { ok: false, error: `${label} 는 문자열이어야 합니다.` };
  }
  const value = cleanText(raw);
  if (required && !value) return { ok: false, error: `${label} 가 비었습니다.` };
  if (value && value.length > max) {
    return { ok: false, error: `${label} 는 ${max}자 이하여야 합니다.` };
  }
  return { ok: true, value };
}

// 헤르메스가 보낸 기사 1건 검증. 통과하면 정리된 값(공백 제거·기본값)을 돌려줍니다.
export function validateIngestItem(raw: unknown): PressValidation {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "본문은 { article, reporter } 객체여야 합니다." };
  }
  const body = raw as Record<string, unknown>;
  const a = body.article;
  if (!a || typeof a !== "object" || Array.isArray(a)) {
    return { ok: false, error: "article 객체가 필요합니다." };
  }
  const art = a as Record<string, unknown>;

  const url = textField(art, "url", "article.url", PRESS_LIMITS.url, true);
  if (!url.ok) return url;
  if (!isHttpUrl(url.value!)) {
    return { ok: false, error: "article.url 은 http(s) 주소여야 합니다." };
  }
  const title = textField(art, "title", "article.title", PRESS_LIMITS.title, true);
  if (!title.ok) return title;
  const outlet = textField(art, "outlet", "article.outlet", PRESS_LIMITS.outlet, true);
  if (!outlet.ok) return outlet;
  const published = textField(art, "published_at", "article.published_at", 10, true);
  if (!published.ok) return published;
  if (!isYmd(published.value!)) {
    return { ok: false, error: "article.published_at 은 YYYY-MM-DD 날짜여야 합니다." };
  }
  const group = textField(art, "event_group", "article.event_group", PRESS_LIMITS.eventGroup, false);
  if (!group.ok) return group;
  if (art.is_roundup != null && typeof art.is_roundup !== "boolean") {
    return { ok: false, error: "article.is_roundup 은 true/false 여야 합니다." };
  }

  const article: PressIngestArticle = {
    url: url.value!,
    title: title.value!,
    outlet: outlet.value!,
    published_at: published.value!,
    event_group: group.value,
    is_roundup: art.is_roundup === true,
  };

  let reporter: PressIngestReporter = null;
  const r = body.reporter;
  if (r != null) {
    if (typeof r !== "object" || Array.isArray(r)) {
      return { ok: false, error: "reporter 는 객체 또는 null 이어야 합니다." };
    }
    const rep = r as Record<string, unknown>;
    const name = textField(rep, "name", "reporter.name", PRESS_LIMITS.name, false);
    if (!name.ok) return name;
    const email = textField(rep, "email", "reporter.email", PRESS_LIMITS.email, false);
    if (!email.ok) return email;
    if (email.value && !isValidEmail(email.value)) {
      return { ok: false, error: "reporter.email 형식이 올바르지 않습니다." };
    }
    const rOutlet = textField(rep, "outlet", "reporter.outlet", PRESS_LIMITS.outlet, false);
    if (!rOutlet.ok) return rOutlet;
    if (name.value || email.value) {
      reporter = {
        name: name.value,
        email: email.value ? email.value.toLowerCase() : null,
        outlet: rOutlet.value ?? article.outlet,
      };
    }
  }
  return { ok: true, item: { article, reporter } };
}

// 기사 → 기자 찾기 결과 표시값.
//   이름이 없으면 기자를 만들 수 없으므로(name not null) 이메일만 있어도 not_found.
export function reporterStatusOf(reporter: PressIngestReporter): PressReporterStatus {
  if (!reporter || !reporter.name) return "not_found";
  return reporter.email ? "found" : "name_only";
}

// --- 화면용 집계 ----------------------------------------------------------

// 기자별 해당 연도 기사 수 — press_articles 에서 셉니다(기자 표에 연도 칸 없음).
export function articleCountsForYear(
  articles: Pick<PressArticle, "reporter_id" | "published_at">[],
  year: number,
): Map<string, number> {
  const prefix = `${year}-`;
  const counts = new Map<string, number>();
  for (const a of articles) {
    if (!a.reporter_id || !a.published_at.startsWith(prefix)) continue;
    counts.set(a.reporter_id, (counts.get(a.reporter_id) ?? 0) + 1);
  }
  return counts;
}

// 보도자료 배포용 이메일 목록 — 받기 체크 + 이메일 있는 기자만, 중복 제거.
export function pressReleaseEmails(
  reporters: Pick<PressReporter, "email" | "receive_press_release">[],
): string[] {
  const seen = new Set<string>();
  for (const r of reporters) {
    if (!r.receive_press_release || !r.email) continue;
    seen.add(r.email.trim().toLowerCase());
  }
  return [...seen];
}


// ---------------------------------------------------------------------
// 보도자료 배포(2026-12) — 기자 구분·태그·받는 사람 고르기
// ---------------------------------------------------------------------
export const PRESS_SOURCE_LABEL: Record<PressReporter["source"], string> = {
  hermes: "수집",
  manual: "직접",
  naver_import: "주소록",
};

// 우리 기사를 실어 준 정도 — 3건 이상 '단골', 1~2건 '기사 있음', 0건 '보내기만'.
export type PressRelation = "regular" | "wrote" | "send_only";
export function pressRelation(r: Pick<PressReporter, "article_count">): PressRelation {
  return r.article_count >= 3 ? "regular" : r.article_count >= 1 ? "wrote" : "send_only";
}
export const PRESS_RELATION_LABEL: Record<PressRelation, string> = {
  regular: "단골",
  wrote: "기사 있음",
  send_only: "보내기만",
};

// 태그 입력 "청소년, 교육 부산" → ["청소년","교육","부산"] (중복·빈 값 제거, 각 20자·최대 10개).
export function parseTags(raw: string | string[] | null | undefined): string[] {
  const parts = Array.isArray(raw) ? raw : String(raw ?? "").split(/[,\s#]+/);
  const out: string[] = [];
  for (const p of parts) {
    const t = p.trim().slice(0, 20);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= 10) break;
  }
  return out;
}

export type PressRecipientFilter = {
  base: "receive" | "wrote" | "regular" | "none"; // 보도자료 받기 전체 / 기사 실어 준 기자 / 단골만 / 직접 고르기만
  tags: string[]; // 하나라도 맞으면 포함(비우면 태그 조건 없음)
  add: string[]; // 조건 밖에서 직접 더한 기자 id
  remove: string[]; // 조건 안에서 직접 뺀 기자 id
};
export const DEFAULT_RECIPIENT_FILTER: PressRecipientFilter = { base: "receive", tags: [], add: [], remove: [] };

// 받는 사람 — 이메일 있는 기자만, 같은 이메일은 한 번. 조건(base·tags) + 직접 더하기 − 직접 빼기.
export function pickRecipients<R extends Pick<PressReporter, "id" | "email" | "receive_press_release" | "article_count" | "tags">>(
  reporters: R[],
  f: PressRecipientFilter,
): R[] {
  const add = new Set(f.add);
  const remove = new Set(f.remove);
  const seen = new Set<string>();
  const out: R[] = [];
  for (const r of reporters) {
    const email = r.email?.trim().toLowerCase();
    if (!email) continue;
    const baseOk =
      f.base === "receive"
        ? r.receive_press_release
        : f.base === "wrote"
          ? r.article_count >= 1
          : f.base === "regular"
            ? r.article_count >= 3
            : false;
    const tagOk = f.tags.length === 0 || f.tags.some((t) => (r.tags ?? []).includes(t));
    const inSet = (baseOk && tagOk) || add.has(r.id);
    if (!inSet || remove.has(r.id) || seen.has(email)) continue;
    seen.add(email);
    out.push(r);
  }
  return out;
}

export type PressRelease = {
  id: string;
  title: string;
  subject: string;
  body_html: string | null;
  body_text: string | null;
  attachments: PressReleaseAttachment[];
  status: "draft" | "sending" | "sent" | "partial" | "failed";
  recipient_filter: PressRecipientFilter;
  greeting: boolean;
  sent_count: number;
  fail_count: number;
  created_by: string | null;
  sent_by: string | null;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
};
export type PressReleaseAttachment = { path: string; name: string; size: number; mime: string | null };
export const PRESS_RELEASE_STATUS_LABEL: Record<PressRelease["status"], string> = {
  draft: "작성 중",
  sending: "보내는 중",
  sent: "보냄",
  partial: "일부 실패",
  failed: "실패",
};
// 첨부 한도 — Gmail 한 통 25MB(인코딩 포함). 원본 합계 18MB 로 막습니다.
export const PRESS_ATTACH_MAX_TOTAL = 18 * 1024 * 1024;
