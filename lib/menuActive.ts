// =====================================================================
// 현재 위치 판정 — 사이드바(PC)와 드로어(폰)가 같은 규칙을 씁니다.
//
//   · 쿼리 — /hr?tab=records 와 /hr?tab=recruitment 는 경로가 같습니다.
//   · 구체성 — /hr 로 시작하는 경로가 많아(/hr/facility/...) 점수를 매겨
//     가장 구체적인 항목 하나만 켭니다.
//   · 문(door) — 켜진 항목이 속한 문이 '지금 있는 문' 입니다(2026-12).
//     바로가기(shortcutOf)는 원래 항목보다 뒤로 밀립니다: 원래 항목을 볼 수 있으면
//     원래 문이 켜지고, 바로가기만 볼 수 있을 때만 바로가기의 문이 켜집니다.
//
//   순수 함수라 클라이언트 컴포넌트가 그대로 가져다 씁니다.
// =====================================================================

import type { MenuTree } from "@/lib/menuTree";
import { HASH_TO_TAB } from "@/lib/profileHrTabs";

// 해시 비교용 — 같은 탭을 가리키는 별칭(#certs·#my-certificates)은 같은 값으로.
function normHash(h: string): string {
  const k = h.replace(/^#/, "").trim().toLowerCase();
  return HASH_TO_TAB[k] ?? k;
}

export function matchScore(
  href: string,
  pathname: string,
  search: URLSearchParams,
  hash = "",
): number {
  // 해시 링크(/profile/hr#my-certificates) — 같은 경로이고 지금 해시가 같은 탭을 가리킬 때만.
  //   맞으면 해시 없는 같은 경로 항목(내 인사기록카드 = /profile/hr)보다 앞섭니다.
  const hashIdx = href.indexOf("#");
  if (hashIdx >= 0) {
    const want = href.slice(hashIdx + 1);
    const p = href.slice(0, hashIdx).split("?")[0] || "/";
    if (pathname !== p) return 0;
    return normHash(want) === normHash(hash) ? p.length + 1500 : 0;
  }
  // 경로 없는 항목(준비 중) — 어느 주소와도 맞지 않습니다. 빈 경로를 "/" 로 읽으면 메인(/)이
  //   준비 중 항목의 문(결재·문서)으로 잡힙니다(2026-12 버그).
  if (!href) return 0;
  const [rawPath, rawQuery] = href.split("?");
  const path = rawPath || "/";
  if (rawQuery) {
    if (pathname !== path) return 0;
    const want = new URLSearchParams(rawQuery);
    for (const [k, v] of want.entries()) {
      // /hr 은 tab 이 없으면 records 로 엽니다(app/(app)/hr/page.tsx).
      const got = search.get(k) ?? (k === "tab" && path === "/hr" ? "records" : null);
      if (got !== v) return 0;
    }
    return path.length + 1000;
  }
  if (pathname === path) return path.length + 500;
  // "/" 는 모든 경로의 접두사라 정확히 일치할 때만 잡습니다.
  if (path !== "/" && pathname.startsWith(path + "/")) return path.length;
  return 0;
}

// 지금 위치에 해당하는 항목 하나(key)와 그 항목의 문. 없으면 빈 문자열(= 메인 등).
export function findActive(
  tree: MenuTree,
  pathname: string,
  search: URLSearchParams,
  hash = "",
): { key: string; door: string } {
  const pick = (shortcuts: boolean) => {
    let key = "";
    let door = "";
    let best = 0;
    for (const d of tree.doors) {
      for (const it of d.items) {
        if (it.pending || !!it.shortcut !== shortcuts) continue;
        const s = matchScore(it.href, pathname, search, hash);
        if (s > best) {
          best = s;
          key = it.key;
          door = d.door;
        }
      }
    }
    return { key, door };
  };
  const main = pick(false);
  return main.key ? main : pick(true);
}
