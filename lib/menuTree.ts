// =====================================================================
// 메뉴 → 화면에 그릴 모양 (순수 변환) — 2026-12 "문" 구조.
//
//   같은 메뉴를 PC 좌측 사이드바·폰 드로어·첫 화면 문 카드·이름 칩이 그립니다.
//   각자 lib/menu.ts 를 읽어 거르면 규칙이 여러 벌이 되므로 여기 한 곳에서 만듭니다.
//
//   ★ 순수 함수만 둡니다(DB·세션 접근 없음). 서버가 이 결과를 만들어 클라이언트
//     컴포넌트에 props 로 내려줍니다 — MenuItem.badgeDesc 는 함수라 직렬화가
//     안 되므로, 여기서 숫자만 뽑아 badge 로 바꿉니다.
//   ★ 볼 메뉴가 하나도 없는 문(준비 중만 있는 문 포함)은 빠집니다.
// =====================================================================

import {
  MENU_DOOR_INFO,
  MENU_HOME,
  canSeeMenuItem,
  doorOrderFor,
  doorHasContent,
  menuItemByKey,
  menuItemDesc,
  menuItemsForDoor,
  type MenuContext,
  type MenuDoor,
} from "@/lib/menu";
import { TASK_COVERED_HREFS, doorTaskCounts, type DoorTaskInput } from "@/lib/pendingTaskDoors";

export { MENU_HOME };

export type MenuNavItem = {
  key: string;
  label: string;
  href: string;
  icon: string;
  desc: string;
  // 0 이거나 없으면 배지를 그리지 않습니다.
  badge?: number;
  pending?: boolean;
  // 이전 기능(관리 문 맨 아래, 접힘).
  legacy?: boolean;
  // 문 안 소제목 — 값이 바뀌는 자리에 작은 회색 제목을 그립니다.
  section?: string;
  // 다른 문의 바로가기 — 원래 문 이름(이 사람이 원래 항목을 볼 수 있을 때만).
  homeDoor?: string;
  shortcut?: boolean;
};

export type MenuNavDoor = {
  door: MenuDoor;
  label: string;
  icon: string;
  desc: string;
  items: MenuNavItem[];
  // 문 배지 — 문 안 메뉴 배지 합 + 이 문의 확인할 일(lib/pendingTaskDoors). 사이드바 문 목록·첫 화면 타일.
  badge: number;
  // 문 타일을 눌렀을 때 갈 곳 — 이 문의 첫 메뉴(준비 중·이전 기능 제외).
  firstHref: string;
};

export type MenuTree = {
  // 문 순서(doorOrderFor — bangka 직무면 방과후아카데미가 업무 문 맨 앞). 볼 메뉴가 있는 문만.
  doors: MenuNavDoor[];
};

// tasks — 확인할 일(lib/pendingTasks). 주면 종류별 숫자를 문 배지에 더하고, 확인할 일이 이미 세는
//   메뉴 배지(증명서 승인·직인 결재 — TASK_COVERED_HREFS)는 문 합계에서 뺍니다(두 번 세지 않게).
export function buildMenuTree(
  ctx: MenuContext,
  badges: Record<string, number | undefined>,
  tasks?: DoorTaskInput,
): MenuTree {
  const doors: MenuNavDoor[] = [];
  const taskByDoor = tasks ? doorTaskCounts(tasks) : {};
  for (const door of doorOrderFor(ctx)) {
    const visible = menuItemsForDoor(door, ctx);
    if (!doorHasContent(visible)) continue;
    const items: MenuNavItem[] = visible.map((i) => {
      const orig = i.shortcutOf ? menuItemByKey(i.shortcutOf) : undefined;
      const origVisible = !!orig && canSeeMenuItem(orig, ctx);
      return {
        key: i.key,
        label: i.label,
        href: i.href,
        icon: i.icon,
        desc: menuItemDesc(i, badges),
        // 배지를 쓰겠다고 선언한 항목(badgeDesc 보유)만 숫자를 답니다.
        ...(i.badgeDesc && badges[i.href] ? { badge: badges[i.href] } : {}),
        ...(i.pending ? { pending: true } : {}),
        ...(i.legacy ? { legacy: true } : {}),
        ...(i.section ? { section: i.section } : {}),
        ...(i.shortcutOf ? { shortcut: true } : {}),
        ...(orig && origVisible && orig.door !== door ? { homeDoor: MENU_DOOR_INFO[orig.door].label } : {}),
      };
    });
    const info = MENU_DOOR_INFO[door];
    const first = items.find((i) => !i.pending && !i.legacy);
    doors.push({
      door,
      label: info.label,
      icon: info.icon,
      desc: info.desc,
      items,
      // 바로가기 배지는 원래 문에서 이미 셉니다 — 두 번 더하지 않습니다.
      badge:
        items.reduce(
          (s, it) => s + (it.shortcut || (tasks && TASK_COVERED_HREFS.has(it.href)) ? 0 : it.badge ?? 0),
          0,
        ) + (taskByDoor[door] ?? 0),
      firstHref: first?.href ?? "",
    });
  }
  return { doors };
}

export function doorOf(tree: MenuTree, door: string): MenuNavDoor | undefined {
  return tree.doors.find((d) => d.door === door);
}

// 즐겨찾기 key → 그릴 메뉴 줄(고정한 차례). 트리에 없는 것(권한 밖)·준비 중·이전 기능은 뺍니다.
//   같은 메뉴가 바로가기로 두 문에 있으면 원래 항목 줄을 씁니다(key 가 다르므로 key 그대로 찾음).
export function favoriteItems(tree: MenuTree, keys: readonly string[]): MenuNavItem[] {
  const byKey = new Map<string, MenuNavItem>();
  for (const d of tree.doors) for (const it of d.items) if (!byKey.has(it.key)) byKey.set(it.key, it);
  const out: MenuNavItem[] = [];
  const seen = new Set<string>();
  for (const k of keys) {
    const it = byKey.get(k);
    if (!it || it.pending || it.legacy || !it.href || seen.has(k)) continue;
    seen.add(k);
    out.push(it);
  }
  return out;
}
