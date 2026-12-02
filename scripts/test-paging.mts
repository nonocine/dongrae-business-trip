// =====================================================================
// 목록 페이지 넘김 규칙(lib/paging) 검증 — 주소·번호 줄·범위·범위 밖 페이지.
//   실행: node --import tsx scripts/test-paging.mts
// =====================================================================
import {
  fetchPage,
  filterHref,
  lastPageOf,
  pageHref,
  pageItems,
  pagerHidden,
  parsePageParams,
  rangeOf,
  shownRange,
} from "../lib/paging";

let passed = 0;
function assert(cond: unknown, message: string) {
  if (!cond) throw new Error(`FAIL: ${message}`);
  passed += 1;
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// 주소 읽기
assert(eq(parsePageParams(new URLSearchParams("")), { page: 1, size: 20 }), "기본 1페이지·20개");
assert(eq(parsePageParams({ page: "3", size: "50" }), { page: 3, size: 50 }), "page·size 읽기");
assert(eq(parsePageParams({ page: "0", size: "30" }), { page: 1, size: 20 }), "이상한 값 → 기본");
assert(eq(parsePageParams({ page: "-2" }), { page: 1, size: 20 }), "음수 → 1");
assert(eq(parsePageParams({ page: "2.5" }), { page: 1, size: 20 }), "소수 → 1");
assert(eq(parsePageParams({ page: ["4", "5"] }), { page: 4, size: 20 }), "배열이면 첫 값");

// 범위
assert(eq(rangeOf(1, 20), { from: 0, to: 19 }) && eq(rangeOf(2, 20), { from: 20, to: 39 }), ".range 범위");
assert(lastPageOf(0, 20) === 1 && lastPageOf(234, 20) === 12 && lastPageOf(240, 20) === 12, "마지막 페이지");
assert(eq(shownRange(234, 2, 20), { first: 21, last: 40 }), "전체 234건 중 21–40");
assert(eq(shownRange(234, 12, 20), { first: 221, last: 234 }), "마지막 페이지 줄");

// 번호 줄 — 처음·끝 + 현재 앞뒤 2개, 사이 …
assert(eq(pageItems(1, 1), [1]), "1쪽뿐");
assert(eq(pageItems(1, 12), [1, 2, 3, "…", 12]), "첫 페이지");
assert(eq(pageItems(6, 12), [1, "…", 4, 5, 6, 7, 8, "…", 12]), "가운데");
assert(eq(pageItems(12, 12), [1, "…", 10, 11, 12]), "끝 페이지");
assert(eq(pageItems(4, 12), [1, 2, 3, 4, 5, 6, "…", 12]), "한 칸만 비면 … 대신 번호");
assert(eq(pageItems(3, 5), [1, 2, 3, 4, 5]), "5쪽 이하 전부");

// 주소 만들기 — 기본값은 빼고, 다른 쿼리는 유지
assert(pageHref("/p", "tab=a&q=x", { page: 2 }) === "/p?tab=a&q=x&page=2", "page 붙임·다른 쿼리 유지");
assert(pageHref("/p", "tab=a&page=3", { page: 1 }) === "/p?tab=a", "1페이지면 page 뺌");
assert(pageHref("/p", "page=3", { size: 20 }) === "/p?page=3", "기본 size 는 주소에 없음");
assert(pageHref("/p", "", { page: 2, size: 50 }) === "/p?page=2&size=50", "size 50");
assert(filterHref("/p", "tab=a&page=4&size=50", { q: "청소년" }) === "/p?tab=a&size=50&q=%EC%B2%AD%EC%86%8C%EB%85%84", "필터 바꾸면 page 지움·tab·size 유지");
assert(filterHref("/p", "q=x&page=2", { q: "" }) === "/p", "빈 값이면 지움");

// 페이지 줄 숨김 — 0건 / 20개 이하로 한 쪽에 다 들어가면 숨김
assert(pagerHidden(0, 20) && pagerHidden(20, 20) && !pagerHidden(21, 20), "기본 20개: 20건 이하 숨김");
assert(!pagerHidden(15, 10), "10개씩이면 15건도 2쪽 → 보임");
assert(!pagerHidden(30, 50), "50개씩 30건 → 개수 다시 고를 수 있게 보임");
assert(pagerHidden(12, 50), "50개씩 12건 → 숨김");

// 서버 조회 — 범위 밖이면 마지막 페이지를 다시 읽음
{
  const rows = Array.from({ length: 45 }, (_, i) => i + 1);
  const calls: [number, number][] = [];
  const build = (from: number, to: number) => {
    calls.push([from, to]);
    return Promise.resolve({ data: rows.slice(from, to + 1), count: rows.length, error: null });
  };
  const r = await fetchPage({ page: 2, size: 20 }, build);
  assert(r.page === 2 && r.rows[0] === 21 && r.rows.length === 20 && r.total === 45 && r.lastPage === 3, "2페이지");
  calls.length = 0;
  const r2 = await fetchPage({ page: 9, size: 20 }, build);
  assert(r2.page === 3 && eq(r2.rows, [41, 42, 43, 44, 45]) && calls.length === 2, "범위 밖 → 마지막 페이지");
  // 실제 PostgREST — 범위 밖 offset 은 오류(416, PGRST103)로 답함 → 마지막 페이지로.
  calls.length = 0;
  const strict = (from: number, to: number) => {
    calls.push([from, to]);
    if (from >= rows.length)
      return Promise.resolve({ data: null, count: null, error: { message: "Requested range not satisfiable", code: "PGRST103" } });
    return Promise.resolve({ data: rows.slice(from, to + 1), count: rows.length, error: null });
  };
  const r4 = await fetchPage({ page: 9, size: 20 }, strict);
  assert(r4.page === 3 && eq(r4.rows, [41, 42, 43, 44, 45]) && r4.total === 45, "PostgREST 범위 오류 → 마지막 페이지");
  const r3 = await fetchPage({ page: 1, size: 20 }, () => Promise.resolve({ data: [], count: 0, error: null }));
  assert(r3.total === 0 && r3.page === 1 && r3.rows.length === 0, "0건");
  let threw = false;
  try {
    await fetchPage({ page: 1, size: 20 }, () => Promise.resolve({ data: null, count: null, error: { message: "x" } }));
  } catch {
    threw = true;
  }
  assert(threw, "조회 오류는 그대로 던짐");
}

console.log(`✓ paging: ${passed}개 확인 통과`);
