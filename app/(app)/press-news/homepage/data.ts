import "server-only";

// =====================================================================
// 언론보도 › 홈페이지 게시(M0 전용) — 데이터.
//   * M0(관장·부장·master)만. press_articles 는 RLS 정책 0개 → service_role 로 읽으므로
//     이 게이트가 유일한 방어선입니다(액션도 매번 다시 확인).
//   * '게시 대기' = 이 환경 범위(운영=live)에 공개되지 않은 기사 전부(제외한 기사 빼고).
//     구분: 단독 / 묶음기사 / 검토 필요 / 주소 확인 + 배지(시험 게시 기록·내린 글·실패 n회).
//   * '게시됨' = 이 범위에 공개 중인 글.
// =====================================================================

import { getGoogleSession, getSession } from "@/app/actions";
import { ctxIsM0, resolveAuthContext } from "@/lib/authContext";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { homepageNewsConfig, type HomepageScope } from "@/lib/homepageNewsPublish";
import {
  PRESS_HOMEPAGE_COLS,
  homepageTitleFor,
  isPublishedIn,
  reportedLine,
  storedSummaryText,
  type PressHomepageRow,
} from "@/lib/pressHomepage";
import { readAutoSince } from "@/lib/pressHomepageAuto";

export async function isPressHomepageM0(): Promise<boolean> {
  const g = await getGoogleSession();
  const ctx = await resolveAuthContext(g, g ? null : await getSession());
  return !!ctx && ctxIsM0(ctx);
}

export type HomepageWaitKind = "single" | "roundup" | "needs_review" | "url_check";

export type HomepageWaitRow = {
  id: string;
  publishedAt: string;
  outlet: string;
  title: string;
  url: string;
  previewTitle: string; // 홈페이지에 올라갈 제목([언론사] 포함)
  reportedLine: string; // 본문 첫 줄 "국제신문 2026.09.08 보도"
  summary: string | null; // 저장된 요약 문장(없으면 공개할 때 만듦)
  kind: HomepageWaitKind;
  testRecord: boolean; // 다른 범위(test)에 시험 게시 기록 있음
  takenDown: boolean; // 이 범위에서 내린 글(비공개 전환·삭제)
  attempts: number;
  error: string | null;
};

export type HomepagePostedRow = {
  id: string;
  publishedAt: string;
  outlet: string;
  title: string;
  previewTitle: string; // 갱신하면 바뀔 제목
  no: number | null;
  postedAt: string | null;
  homepageUrl: string | null;
  note: string | null; // 이미지 없이 올림 등
};

export type HomepageBoard = {
  scope: HomepageScope | null; // null = 키 없음
  autoSince: string | null;
  waiting: HomepageWaitRow[]; // 보도일 오래된 순
  posted: HomepagePostedRow[]; // 게시 최신순
};

const VIEW_URL = (no: number) => `https://www.onnainna.kr/community/news_board_view?no=${no}`;

function kindOf(r: PressHomepageRow): HomepageWaitKind {
  if (r.review_status === "needs_review") return "needs_review";
  if ((r.url_status ?? "ok") !== "ok") return "url_check";
  if (r.is_roundup) return "roundup";
  return "single";
}

export async function loadHomepageBoard(): Promise<HomepageBoard> {
  const cfg = homepageNewsConfig();
  const scope: HomepageScope = cfg?.scope ?? "live";
  const [{ data, error }, autoSince] = await Promise.all([
    supabaseAdmin
      .from("press_articles")
      .select(`${PRESS_HOMEPAGE_COLS},created_at`)
      .neq("review_status", "rejected")
      .order("published_at", { ascending: true })
      .order("created_at", { ascending: true })
      .limit(3000),
    readAutoSince(),
  ]);
  if (error) throw new Error(`기사를 불러오지 못했습니다: ${error.message}`);
  const rows = (data ?? []) as unknown as PressHomepageRow[];

  const waiting: HomepageWaitRow[] = [];
  const posted: HomepagePostedRow[] = [];
  for (const r of rows) {
    if (isPublishedIn(r, scope)) {
      posted.push({
        id: r.id,
        publishedAt: r.published_at,
        outlet: r.outlet,
        title: r.title,
        previewTitle: homepageTitleFor(r),
        no: r.homepage_no,
        postedAt: r.homepage_posted_at,
        homepageUrl: r.homepage_no != null ? VIEW_URL(r.homepage_no) : null,
        note: r.homepage_error,
      });
      continue;
    }
    const sameScope = r.homepage_scope === scope && r.homepage_status != null;
    waiting.push({
      id: r.id,
      publishedAt: r.published_at,
      outlet: r.outlet,
      title: r.title,
      url: r.url,
      previewTitle: homepageTitleFor(r),
      reportedLine: reportedLine(r),
      summary: storedSummaryText(r),
      kind: kindOf(r),
      testRecord: r.homepage_scope != null && r.homepage_scope !== scope && r.homepage_status != null,
      takenDown: sameScope && (r.homepage_status === "draft" || r.homepage_status === "deleted"),
      attempts: r.homepage_attempts ?? 0,
      error: r.homepage_error,
    });
  }
  posted.sort((a, b) => (b.postedAt ?? "").localeCompare(a.postedAt ?? ""));
  return { scope: cfg?.scope ?? null, autoSince, waiting, posted };
}
