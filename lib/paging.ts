// =====================================================================
// 목록 페이지 넘김 — 주소 규칙 · 번호 계산 · 서버 조회 헬퍼 (2026-12)
//
//   약속(화면 부품은 app/components/Pager)
//   · 주소 ?page= (1부터), ?size= (10/20/50, 기본 20). 기본값이면 주소에서 뺍니다.
//   · 범위 밖 page(마지막보다 큼)는 마지막 페이지로 보여 줍니다.
//   · 서버는 그 페이지만 읽습니다 — Supabase .range(from, to) + count: "exact".
//     정렬은 각 목록이 원래 쓰던 기준 그대로(쿼리를 만드는 쪽이 정함).
//   · 검색어·필터·탭이 바뀌면 page 를 지웁니다(=1페이지). 다른 쿼리(?tab= 등)는 유지.
//
//   순수 함수 + 서버 헬퍼(fetchPage)만 — 화면·서버·테스트 어디서나 import 가능
//   (supabase 클라이언트는 부르는 쪽이 넘김).
// =====================================================================

export const PAGE_SIZES = [10, 20, 50] as const;
export type PageSize = (typeof PAGE_SIZES)[number];
export const DEFAULT_PAGE_SIZE: PageSize = 20;
export const PAGE_PARAM = "page";
export const SIZE_PARAM = "size";

type RawParams =
  | URLSearchParams
  | Record<string, string | string[] | undefined>
  | null
  | undefined;

function readParam(sp: RawParams, key: string): string | undefined {
  if (!sp) return undefined;
  if (sp instanceof URLSearchParams) return sp.get(key) ?? undefined;
  const v = sp[key];
  return Array.isArray(v) ? v[0] : v;
}

// 주소 → { page, size }. 이상한 값은 기본값으로.
export function parsePageParams(
  sp: RawParams,
  defaultSize: PageSize = DEFAULT_PAGE_SIZE,
  // 한 화면에 목록이 둘 이상 동시에 보일 때 두 번째 목록의 페이지 이름(예: "dpage").
  pageParam: string = PAGE_PARAM
): { page: number; size: PageSize } {
  const p = Number(readParam(sp, pageParam));
  const s = Number(readParam(sp, SIZE_PARAM));
  return {
    page: Number.isInteger(p) && p >= 1 ? p : 1,
    size: (PAGE_SIZES as readonly number[]).includes(s) ? (s as PageSize) : defaultSize,
  };
}

export function lastPageOf(total: number, size: number): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / size));
}

// 이 페이지의 행 범위(0부터, to 포함) — Supabase .range 에 그대로.
export function rangeOf(page: number, size: number): { from: number; to: number } {
  const from = (Math.max(1, page) - 1) * size;
  return { from, to: from + size - 1 };
}

// 페이지 넘김 줄을 숨길지 — 0건이거나, 기본 개수(20) 이하이면서 한 페이지에 다 들어갈 때.
//   (10개씩 보고 있다면 15건이어도 2쪽이라 보여 주고, 50개씩 보며 30건이면 개수를 다시
//    고를 수 있게 남겨 둡니다.)
export function pagerHidden(total: number, size: number): boolean {
  return total <= 0 || (total <= DEFAULT_PAGE_SIZE && total <= size);
}

// "전체 234건 중 21–40" 의 21·40.
export function shownRange(total: number, page: number, size: number): { first: number; last: number } {
  if (total <= 0) return { first: 0, last: 0 };
  const first = (page - 1) * size + 1;
  return { first, last: Math.min(total, page * size) };
}

// PC 번호 줄 — 처음·끝 + 현재 앞뒤 2개, 사이가 비면 "…".
//   예) 12쪽 중 6쪽: [1, "…", 4, 5, 6, 7, 8, "…", 12]
export function pageItems(page: number, last: number): (number | "…")[] {
  const set = new Set<number>([1, last]);
  for (let p = page - 2; p <= page + 2; p++) if (p >= 1 && p <= last) set.add(p);
  const nums = [...set].sort((a, b) => a - b);
  const out: (number | "…")[] = [];
  for (let i = 0; i < nums.length; i++) {
    if (i > 0 && nums[i] - nums[i - 1] > 1) {
      // 한 칸만 비면 "…" 대신 그 번호(1 … 3 보다 1 2 3 이 낫다).
      if (nums[i] - nums[i - 1] === 2) out.push(nums[i] - 1);
      else out.push("…");
    }
    out.push(nums[i]);
  }
  return out;
}

// 주소 만들기 — page·size 를 바꾸고(기본값이면 지움) 나머지 쿼리는 그대로.
export function pageHref(
  pathname: string,
  current: URLSearchParams | string,
  next: { page?: number; size?: number },
  defaultSize: PageSize = DEFAULT_PAGE_SIZE,
  pageParam: string = PAGE_PARAM
): string {
  const q = new URLSearchParams(typeof current === "string" ? current : current.toString());
  if (next.page !== undefined) {
    if (next.page <= 1) q.delete(pageParam);
    else q.set(pageParam, String(next.page));
  }
  if (next.size !== undefined) {
    if (next.size === defaultSize) q.delete(SIZE_PARAM);
    else q.set(SIZE_PARAM, String(next.size));
  }
  const qs = q.toString();
  return `${pathname}${qs ? `?${qs}` : ""}`;
}

// 필터·검색어를 바꾼 주소 — 값이 비었거나 기본값이면 지우고, page 는 항상 지움(1페이지).
export function filterHref(
  pathname: string,
  current: URLSearchParams | string,
  changes: Record<string, string | null | undefined>
): string {
  const q = new URLSearchParams(typeof current === "string" ? current : current.toString());
  for (const [k, v] of Object.entries(changes)) {
    if (v == null || v === "") q.delete(k);
    else q.set(k, v);
  }
  q.delete(PAGE_PARAM);
  const qs = q.toString();
  return `${pathname}${qs ? `?${qs}` : ""}`;
}

// ---------------------------------------------------------------------
// 서버 조회 — 그 페이지만. build(from, to) 는 정렬·필터를 다 건 쿼리에
//   .range(from, to) 를 붙여 돌려줍니다(select 에는 { count: "exact" }).
//   마지막보다 큰 page 를 부르면 마지막 페이지를 다시 읽어 돌려줍니다.
// ---------------------------------------------------------------------
type PageQueryResult<T> = PromiseLike<{
  data: T[] | null;
  count: number | null;
  error: { message: string; code?: string } | null;
}>;

export type PageResult<T> = {
  rows: T[];
  total: number;
  page: number; // 실제로 보여 준 페이지(범위 밖이면 마지막)
  size: PageSize;
  lastPage: number;
};

function isRangeError(e: { message: string; code?: string }): boolean {
  return e.code === "PGRST103" || /range not satisfiable|PGRST103/i.test(e.message);
}

export async function fetchPage<T>(
  params: { page: number; size: PageSize },
  build: (from: number, to: number) => PageQueryResult<T>
): Promise<PageResult<T>> {
  let page = params.page;
  let { from, to } = rangeOf(page, params.size);
  let r = await build(from, to);
  // 범위 밖 offset 은 PostgREST 가 빈 목록이 아니라 오류(416 · PGRST103)로 답합니다
  //   → 1페이지를 읽어 전체 건수를 알아낸 뒤 아래에서 마지막 페이지로 다시 읽습니다.
  if (r.error && page > 1 && isRangeError(r.error)) r = await build(0, params.size - 1);
  if (r.error) throw new Error(r.error.message);
  let total = r.count ?? 0;
  const last = lastPageOf(total, params.size);
  if (page > last) {
    page = last;
    ({ from, to } = rangeOf(page, params.size));
    r = await build(from, to);
    if (r.error) throw new Error(r.error.message);
    total = r.count ?? total;
  }
  return {
    rows: (r.data ?? []) as T[],
    total,
    page,
    size: params.size,
    lastPage: lastPageOf(total, params.size),
  };
}
