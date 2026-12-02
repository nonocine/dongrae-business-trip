"use client";

// =====================================================================
// 목록 페이지 넘김 — 화면 공통 부품 (2026-12). UrlTabs 와 같은 '주소에 남는' 방식.
//
//   · 주소 ?page=(1부터) · ?size=(10/20/50, 기본 20). 기본값이면 주소에서 뺍니다.
//     다른 쿼리(?tab=·검색어·필터)는 그대로 둡니다. 규칙·계산은 lib/paging.
//   · PC(768px 이상): "‹ 1 2 3 … 12 ›" + 오른쪽 "전체 234건 중 21–40" + 개수 선택.
//     휴대폰: "‹ 이전 · 2 / 12 · 다음 ›".
//   · 0건이거나 20개 이하로 한 페이지에 다 들어가면 그리지 않습니다(빈 화면 문구는 목록 쪽 그대로).
//   · 번호는 링크(<a>) — 키보드 Tab·Enter, 새 탭 열기 됨. aria-label "2페이지",
//     지금 페이지는 aria-current="page".
//   · 서버 목록(서버 컴포넌트가 searchParams 로 그 페이지만 조회 — lib/paging fetchPage)용.
//     링크를 누르면 서버가 그 페이지를 다시 그립니다.
//
//   검색어·필터를 바꾸는 쪽은 useListFilter().set({...}) — page 를 지우고(1페이지) 주소를 바꿉니다.
//   UrlTabs 로 탭을 바꾸면 UrlTabs 가 page 를 지웁니다.
//
//   ⚠️ useSearchParams 를 쓰므로 정적 렌더 페이지에서는 <Suspense> 로 감싸세요.
// =====================================================================

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useTransition } from "react";
import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  filterHref,
  lastPageOf,
  pageHref,
  pageItems,
  pagerHidden,
  parsePageParams,
  shownRange,
  type PageSize,
} from "@/lib/paging";

const box =
  "inline-flex h-9 min-w-9 items-center justify-center rounded-lg px-2 text-sm font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy";
const idle = `${box} text-ink-body hover:bg-surface`;
const current = `${box} bg-navy text-white`;
const disabled = `${box} text-ink-hint cursor-default`;

export default function Pager({
  total,
  page,
  size,
  defaultSize = DEFAULT_PAGE_SIZE,
  sizes = PAGE_SIZES,
  ariaLabel = "목록 페이지",
  className = "",
  param = "page",
}: {
  total: number;
  page: number; // 서버가 실제로 보여 준 페이지(범위 밖이면 마지막)
  size: number;
  defaultSize?: PageSize;
  sizes?: readonly number[];
  ariaLabel?: string;
  className?: string;
  // 페이지 주소 이름 — 한 화면에 목록이 둘 이상 동시에 보이면 두 번째 목록은 다른 이름(예: "dpage").
  param?: string;
}) {
  const pathname = usePathname() ?? "";
  const sp = useSearchParams();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // 0건이거나 20개 이하로 한 페이지에 다 들어가면 숨김(lib/paging pagerHidden).
  if (pagerHidden(total, size)) return null;

  const spString = sp?.toString() ?? "";
  const last = lastPageOf(total, size);
  const cur = Math.min(Math.max(1, page), last);
  const href = (p: number) => pageHref(pathname, spString, { page: p }, defaultSize, param);
  const { first, last: lastRow } = shownRange(total, cur, size);

  const prev =
    cur > 1 ? (
      <Link href={href(cur - 1)} className={idle} aria-label="이전 페이지" rel="prev">
        ‹<span className="ml-1 md:hidden">이전</span>
      </Link>
    ) : (
      <span className={disabled} aria-disabled="true" aria-label="이전 페이지 없음">
        ‹<span className="ml-1 md:hidden">이전</span>
      </span>
    );
  const next =
    cur < last ? (
      <Link href={href(cur + 1)} className={idle} aria-label="다음 페이지" rel="next">
        <span className="mr-1 md:hidden">다음</span>›
      </Link>
    ) : (
      <span className={disabled} aria-disabled="true" aria-label="다음 페이지 없음">
        <span className="mr-1 md:hidden">다음</span>›
      </span>
    );

  return (
    <nav
      aria-label={ariaLabel}
      aria-busy={pending || undefined}
      className={`mt-4 flex flex-wrap items-center justify-between gap-3 ${pending ? "opacity-60" : ""} ${className}`}
    >
      {/* 휴대폰 */}
      <div className="flex w-full items-center justify-center gap-1 text-sm md:hidden">
        {prev}
        <span className="text-ink-hint" aria-hidden="true">·</span>
        <span className="px-2 text-ink-body" aria-current="page">
          {cur} / {last}
        </span>
        <span className="text-ink-hint" aria-hidden="true">·</span>
        {next}
      </div>

      {/* PC */}
      <ul className="hidden items-center gap-1 md:flex">
        <li>{prev}</li>
        {pageItems(cur, last).map((it, i) =>
          it === "…" ? (
            <li key={`gap-${i}`} className="px-1 text-sm text-ink-hint" aria-hidden="true">
              …
            </li>
          ) : (
            <li key={it}>
              {it === cur ? (
                <span className={current} aria-current="page" aria-label={`${it}페이지, 지금 페이지`}>
                  {it}
                </span>
              ) : (
                <Link href={href(it)} className={idle} aria-label={`${it}페이지`}>
                  {it}
                </Link>
              )}
            </li>
          )
        )}
        <li>{next}</li>
      </ul>

      <div className="flex w-full items-center justify-center gap-3 text-xs text-ink-muted md:w-auto md:justify-end">
        <span>
          전체 {total.toLocaleString("ko-KR")}건 중 {first.toLocaleString("ko-KR")}–{lastRow.toLocaleString("ko-KR")}
        </span>
        <label className="inline-flex items-center gap-1">
          <span className="sr-only">한 페이지에 보일 개수</span>
          <select
            value={size}
            disabled={pending}
            onChange={(e) => {
              const s = Number(e.target.value);
              // 개수가 바뀌면 지금 보던 첫 줄이 들어 있는 페이지로.
              const p = Math.floor((first - 1) / s) + 1;
              const url = pageHref(pathname, spString, { page: p, size: s }, defaultSize, param);
              startTransition(() => router.push(url, { scroll: false }));
            }}
            className="h-8 rounded-lg border border-line bg-card px-2 text-xs text-ink-body"
          >
            {sizes.map((s) => (
              <option key={s} value={s}>
                {s}개씩
              </option>
            ))}
          </select>
        </label>
      </div>
    </nav>
  );
}

// 검색어·필터 바꾸기 — 값이 비면 주소에서 빼고, page 는 지워 1페이지로. 다른 쿼리는 그대로.
//   서버가 다시 그리도록 router.replace(기록을 쌓지 않음 — 글자마다 뒤로가기가 쌓이지 않게).
export function useListFilter() {
  const pathname = usePathname() ?? "";
  const sp = useSearchParams();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const set = useCallback(
    (changes: Record<string, string | null | undefined>, mode: "push" | "replace" = "replace") => {
      const cur = typeof window === "undefined" ? (sp?.toString() ?? "") : window.location.search;
      const url = filterHref(pathname, cur, changes);
      startTransition(() => {
        if (mode === "push") router.push(url, { scroll: false });
        else router.replace(url, { scroll: false });
      });
    },
    [pathname, sp, router]
  );
  return { set, pending, params: sp };
}

// 이미 받아 둔 목록을 주소의 ?page·?size 로 나눌 때(2026-12) — 집계·보고서에 어차피 전체가
//   필요해 서버가 한 번에 내려보내는 화면(사업실적 등)이나, DB 조건으로 못 옮기는 화면 필터가
//   있는 목록용. 범위 밖 page 는 마지막 페이지로. 함께 <Pager total page size /> 를 그립니다.
//   offset: 이 페이지 첫 줄의 전체 순번(0부터) — "연번" 표시용.
export function useUrlPageSlice<T>(rows: readonly T[], param: string = "page"): {
  rows: T[];
  total: number;
  page: number;
  size: number;
  offset: number;
} {
  const sp = useSearchParams();
  const { page: asked, size } = parsePageParams(sp, undefined, param);
  const page = Math.min(asked, lastPageOf(rows.length, size));
  const offset = (page - 1) * size;
  return { rows: rows.slice(offset, offset + size), total: rows.length, page, size, offset };
}

// 화면 안 상태(검색 칸·체크 등 주소에 없는 필터)가 바뀌면 주소에서 page 를 지워 1페이지로.
//   key 에 그 필터 값들을 이어 붙여 넘깁니다. 처음 그릴 때는 아무것도 안 함. size 는 그대로.
export function useResetPageOn(key: string) {
  const list = useListFilter();
  const prev = useRef(key);
  const setRef = useRef(list.set);
  useEffect(() => {
    setRef.current = list.set;
  });
  useEffect(() => {
    if (key === prev.current) return;
    prev.current = key;
    if (new URLSearchParams(window.location.search).has("page")) setRef.current({});
  }, [key]);
}
