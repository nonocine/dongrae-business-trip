import { getSession, isManagerAdmin } from "@/app/actions";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import type { PressArticle } from "@/lib/press";
import { fetchPage, parsePageParams, type PageSize } from "@/lib/paging";

// =====================================================================
// 언론보도(공통 메뉴) 데이터 — 로그인한 직원 누구나 '조회'만.
//   * 2026-11 관장 지시로 관리자 영역 '보도자료 기자' 의 기사 탭을 여기로 옮겼습니다.
//     기자 명단(이메일·전화·메모)·확인 대기열·수집·홈페이지 게시는 /press(관장 전용)에 남습니다.
//   * press_* 테이블은 RLS on + 정책 없음 → service_role 로 읽으므로, 여기서 직접
//     세션을 확인하고 내려보낼 칸을 좁힙니다(기자는 기사 바이라인 이름만).
//   * 관장(isManagerAdmin)에게는 모든 기사(확인 대기·제외 포함)가 내려갑니다 — 되돌리기 버튼도 관장만.
//   * 직원에게는 '승인된 기사'(auto·approved, lib/press isConfirmedArticle 과 같은 기준)만 내려갑니다.
//     확인 대기(needs_review)·제외(rejected)는 서버에서 걸러 화면에 아예 가지 않습니다.
//   * 2026-12 페이지 넘김 — 기간·검색어·'제외한 기사도 보기'를 서버에서 걸고 그 페이지만 읽습니다
//     (lib/paging fetchPage · .range + count exact). 정렬은 예전과 같은 보도일 최신순.
//     주소: ?from= ?to=(기본: 올해 1월 1일 ~ 오늘, "all" = 제한 없음) ?q= ?rejected=1 ?grouped=1
//           ?page= ?size=
// =====================================================================

export type PressNewsArticle = Pick<
  PressArticle,
  | "id"
  | "published_at"
  | "outlet"
  | "title"
  | "url"
  | "event_group"
  | "is_roundup"
  | "reporter_id"
  | "reporter_status"
  | "promotion_id"
  | "source"
  | "url_status"
  | "review_status"
>;

const COLS =
  "id,published_at,outlet,title,url,event_group,is_roundup,reporter_id,reporter_status,promotion_id,source,url_status,review_status";

export const PRESS_ALL = "all";

export type PressNewsFilters = {
  from: string; // YYYY-MM-DD 또는 "" (제한 없음)
  to: string;
  q: string;
  showRejected: boolean;
  grouped: boolean;
  defaultFrom: string;
  defaultTo: string;
};

export type PressNewsData = {
  articles: PressNewsArticle[]; // 이 페이지 기사
  total: number; // 조건에 맞는 전체 건수
  linkedCount: number; // 그중 홍보 실적 연결
  rejectedCount: number; // 제외한 기사(관장만, 기간 무관)
  page: number;
  size: PageSize;
  filters: PressNewsFilters;
  // 이 페이지 기사에 연결된 기자 이름만(id → 이름). 이메일·전화·메모는 내려보내지 않습니다.
  reporterNames: Record<string, string>;
  canManage: boolean;
};

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const isYmd = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

// 날짜 칸 — 없으면 기본값, "all" 이면 제한 없음, 이상한 값도 기본값.
function dateParam(raw: string, fallback: string): string {
  if (raw === PRESS_ALL) return "";
  return isYmd(raw) ? raw : fallback;
}

// PostgREST or() 문법을 깨는 글자는 빼고 찾습니다(쉼표·괄호·와일드카드·역슬래시).
function safeTerm(s: string): string {
  return s.replace(/[,()*%\\]/g, " ").trim().slice(0, 100);
}

type FilterChain = {
  in(column: string, values: string[]): FilterChain;
  neq(column: string, value: string): FilterChain;
  gte(column: string, value: string): FilterChain;
  lte(column: string, value: string): FilterChain;
  or(filters: string): FilterChain;
};

// 로그인하지 않았으면 null — 화면이 "/" 로 돌려보냅니다.
export async function loadPressNews(sp: SP, today: string): Promise<PressNewsData | null> {
  if (!(await getSession())) return null;
  const canManage = await isManagerAdmin();

  const defaultFrom = `${today.slice(0, 4)}-01-01`;
  const defaultTo = today;
  const filters: PressNewsFilters = {
    from: dateParam(one(sp.from), defaultFrom),
    to: dateParam(one(sp.to), defaultTo),
    q: one(sp.q).trim(),
    showRejected: canManage && one(sp.rejected) === "1",
    grouped: one(sp.grouped) === "1",
    defaultFrom,
    defaultTo,
  };
  const term = safeTerm(filters.q);

  // 같은 조건을 목록·연결 건수 두 번 쓰므로 함수로(빌더 타입은 그대로 돌려줌).
  const withFilters = <T,>(q0: T): T => {
    let q = q0 as unknown as FilterChain;
    if (!canManage) q = q.in("review_status", ["auto", "approved"]);
    else if (!filters.showRejected) q = q.neq("review_status", "rejected");
    if (filters.from) q = q.gte("published_at", filters.from);
    if (filters.to) q = q.lte("published_at", filters.to);
    if (term) q = q.or(`title.ilike.%${term}%,outlet.ilike.%${term}%`);
    return q as unknown as T;
  };

  const { page, size } = parsePageParams(sp);
  const [pageRes, linkedRes, rejectedRes] = await Promise.all([
    fetchPage<PressNewsArticle>({ page, size }, (from, to) =>
      withFilters(supabaseAdmin.from("press_articles").select(COLS, { count: "exact" }))
        .order("published_at", { ascending: false })
        .order("id", { ascending: false }) // 같은 날 기사의 순서가 페이지마다 흔들리지 않게
        .range(from, to) as unknown as PromiseLike<{
        data: PressNewsArticle[] | null;
        count: number | null;
        error: { message: string } | null;
      }>
    ),
    withFilters(
      supabaseAdmin.from("press_articles").select("id", { count: "exact", head: true })
    ).not("promotion_id", "is", null),
    canManage
      ? supabaseAdmin
          .from("press_articles")
          .select("id", { count: "exact", head: true })
          .eq("review_status", "rejected")
      : Promise.resolve({ count: 0, error: null }),
  ]);
  if (linkedRes.error) throw new Error(linkedRes.error.message);
  if (rejectedRes.error) throw new Error(rejectedRes.error.message);
  const articles = pageRes.rows;

  // 이 페이지 기사에 연결된 기자 이름만.
  const linked = [...new Set(articles.map((a) => a.reporter_id).filter((v): v is string => !!v))];
  const reporterNames: Record<string, string> = {};
  if (linked.length > 0) {
    const rep = await supabaseAdmin.from("press_reporters").select("id,name").in("id", linked);
    if (rep.error) throw new Error(rep.error.message);
    for (const r of (rep.data ?? []) as { id: string; name: string }[]) reporterNames[r.id] = r.name;
  }

  return {
    articles,
    total: pageRes.total,
    linkedCount: linkedRes.count ?? 0,
    rejectedCount: rejectedRes.count ?? 0,
    page: pageRes.page,
    size: pageRes.size,
    filters,
    reporterNames,
    canManage,
  };
}
