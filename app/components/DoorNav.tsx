"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { MENU_HOME, favoriteItems, type MenuNavDoor, type MenuNavItem, type MenuTree } from "@/lib/menuTree";
import { toggleFavorite, useFavoriteKeys } from "@/app/components/favoritesStore";
import { findActive } from "@/lib/menuActive";
import { goToHash, useLocationHash } from "@/lib/useLocationHash";

// =====================================================================
// 문(door) 메뉴 — PC 좌측 사이드바와 폰 드로어가 같은 컴포넌트를 씁니다(2026-12).
//
//   · 메인(/)과 어느 문에도 속하지 않는 주소에서는 '문 목록'(+모두의 도구)을 보여 줍니다.
//   · 어떤 문의 화면에 있으면 그 문의 메뉴만 + 맨 위 "← 전체 문".
//     지금 어느 문인지는 주소로 자동 판단합니다(lib/menuActive findActive).
//   · 문 목록에서 문을 누르면 이동 없이 그 문의 메뉴를 펼쳐 보여 줍니다.
//     이 선택은 '지금 주소' 에 묶여 있어, 다른 화면으로 가면 다시 주소 기준으로 돌아갑니다.
//   · 내 것(mine)은 이름 칩 아래에 있으므로 문 목록에는 넣지 않습니다
//     (그 화면에 있을 때는 내 것 메뉴를 보여 줍니다).
//   · 맨 위 '즐겨찾기' — 메뉴 줄 옆 ☆ 로 고정/해제(사용자별 DB, app/components/favoritesStore).
//     favorites 를 안 주면(직원 줄 없는 계정) 즐겨찾기 구역과 ☆ 를 그리지 않습니다.
// =====================================================================

type Variant = "sidebar" | "drawer";

export default function DoorNav({
  tree,
  variant,
  onGo,
  favorites,
}: {
  tree: MenuTree;
  variant: Variant;
  // 드로어 — 링크를 누르면 닫습니다.
  onGo?: () => void;
  // 내 즐겨찾기(메뉴 key, 서버가 읽은 처음 값). undefined = 즐겨찾기를 쓰지 않는 계정.
  favorites?: readonly string[];
}) {
  const pathname = usePathname() ?? "/";
  const search = useSearchParams();
  const hash = useLocationHash();
  const active = findActive(tree, pathname, search, hash);
  const here = `${pathname}?${search.toString()}${hash}`;

  // 사용자가 고른 문(null = 전체 문 목록) — 고른 그 주소에서만 유효합니다.
  const [picked, setPicked] = useState<{ door: string | null; at: string } | null>(null);
  const [legacyOpen, setLegacyOpen] = useState<boolean | null>(null);
  // 링크를 누르면(로고로 같은 메인 주소에 다시 와도) 고른 문을 잊고 주소 기준으로 돌아갑니다.
  //   안 그러면 메인에서 문을 펼친 뒤 메인 링크를 눌러도 그 문이 남습니다(주소가 같아서).
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (a) setPicked(null);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
  const currentDoor = picked && picked.at === here ? picked.door : active.door || null;
  const door = currentDoor ? tree.doors.find((d) => d.door === currentDoor) : undefined;

  const rowPad = variant === "drawer" ? "px-3 py-2.5" : "px-2.5 py-1.5";
  const favKeys = useFavoriteKeys(favorites ?? NO_FAVS);
  const fav = favorites
    ? { keys: new Set(favKeys), toggle: (key: string) => void toggleFavorite(key, favKeys), touch: variant === "drawer" }
    : undefined;
  const favItems = favorites ? favoriteItems(tree, favKeys) : [];
  const padX = variant === "drawer" ? "px-3" : "px-2.5";
  const favSection = favorites ? (
    <div className="mb-1.5 border-b border-line/70 pb-1.5">
      <p className={`pb-0.5 pt-0.5 text-[11px] font-bold tracking-wide text-navy ${padX}`}>즐겨찾기</p>
      {favItems.length === 0 ? (
        <p className={`pb-1 text-[11px] leading-relaxed text-ink-muted ${padX}`}>메뉴 옆 ☆ 를 누르면 여기에 고정됩니다.</p>
      ) : (
        favItems.map((it) => (
          <NavLink key={`fav-${it.key}`} item={it} active={it.key === active.key} pathname={pathname} rowPad={rowPad} onGo={onGo} fav={fav} />
        ))
      )}
    </div>
  ) : null;

  if (!door) {
    const work = tree.doors.filter((d) => d.door !== "mine" && d.door !== "tools");
    const tools = tree.doors.find((d) => d.door === "tools");
    return (
      <div className="flex flex-col gap-0.5">
        {favSection}
        <NavLink
          item={{ key: MENU_HOME.key, label: MENU_HOME.label, href: MENU_HOME.href, icon: MENU_HOME.icon, desc: "" }}
          active={pathname === "/"}
          pathname={pathname}
          rowPad={rowPad}
          onGo={onGo}
        />
        <p className={`pt-2 pb-0.5 text-[11px] font-bold tracking-wide text-navy ${variant === "drawer" ? "px-3" : "px-2.5"}`}>
          업무 문
        </p>
        {work.map((d) => (
          <DoorRow key={d.door} door={d} rowPad={rowPad} onOpen={() => setPicked({ door: d.door, at: here })} />
        ))}
        {tools && (
          <div className="mt-2 border-t border-line pt-2">
            <DoorRow door={tools} rowPad={rowPad} onOpen={() => setPicked({ door: tools.door, at: here })} />
          </div>
        )}
      </div>
    );
  }

  const normal = door.items.filter((i) => !i.legacy);
  const legacy = door.items.filter((i) => i.legacy);
  const legacyShown = legacyOpen ?? legacy.some((i) => i.key === active.key);

  return (
    <div className="flex flex-col gap-0.5">
      {favSection}
      <button
        type="button"
        onClick={() => setPicked({ door: null, at: here })}
        className={`flex items-center gap-1.5 rounded-lg text-left text-xs font-semibold text-ink-muted transition hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy ${rowPad}`}
      >
        <span aria-hidden>←</span> 전체 문
      </button>
      <p className={`flex items-center gap-1.5 pt-1.5 pb-1 text-sm font-bold text-navy ${variant === "drawer" ? "px-3" : "px-2.5"}`}>
        <span aria-hidden className="text-base">
          {door.icon}
        </span>
        {door.label}
      </p>
      {normal.map((it, i) => (
        <div key={it.key}>
          {it.section && it.section !== normal[i - 1]?.section && (
            <p className={`pb-0.5 pt-1.5 text-[10px] font-semibold text-ink-hint ${variant === "drawer" ? "px-3" : "px-2.5"}`}>
              {it.section}
            </p>
          )}
          <NavLink item={it} active={it.key === active.key} pathname={pathname} rowPad={rowPad} onGo={onGo} fav={fav} />
        </div>
      ))}
      {legacy.length > 0 && (
        <div className="mt-2 border-t border-line pt-2">
          <button
            type="button"
            aria-expanded={legacyShown}
            onClick={() => setLegacyOpen(!legacyShown)}
            className={`flex w-full items-center justify-between rounded-lg pb-1 text-left text-[11px] font-semibold text-ink-hint hover:bg-surface ${variant === "drawer" ? "px-3" : "px-2.5"}`}
          >
            이전 기능
            <span aria-hidden className={`text-[10px] transition-transform ${legacyShown ? "rotate-90" : ""}`}>
              ▶
            </span>
          </button>
          {legacyShown &&
            legacy.map((it) => (
              <NavLink key={it.key} item={it} active={it.key === active.key} muted pathname={pathname} rowPad={rowPad} onGo={onGo} />
            ))}
        </div>
      )}
    </div>
  );
}

// 문 목록의 한 줄 — 누르면 그 문의 메뉴를 펼칩니다(이동 없음).
function DoorRow({ door, rowPad, onOpen }: { door: MenuNavDoor; rowPad: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      title={door.desc}
      className={`flex w-full items-center gap-2 rounded-lg text-left text-sm font-semibold text-ink-body transition hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy ${rowPad}`}
    >
      <span aria-hidden className="shrink-0 text-base">
        {door.icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{door.label}</span>
      {door.badge > 0 && (
        <span className="shrink-0 rounded-full bg-stamp-soft px-1.5 py-0.5 text-[10px] font-bold text-stamp">
          {door.badge > 999 ? "999+" : door.badge}
        </span>
      )}
      <span aria-hidden className="shrink-0 text-[10px] text-ink-hint">
        ▶
      </span>
    </button>
  );
}

// 메뉴 한 줄 — 일반/이전 기능/준비 중을 같은 모양으로 그립니다.
type FavCtl = { keys: ReadonlySet<string>; toggle: (key: string) => void; touch: boolean };
const NO_FAVS: readonly string[] = [];

function NavLink({
  item,
  active,
  muted,
  pathname,
  rowPad,
  onGo,
  fav,
}: {
  item: MenuNavItem;
  active: boolean;
  muted?: boolean;
  pathname: string;
  rowPad: string;
  onGo?: () => void;
  // 즐겨찾기 ☆ — 준비 중·이전 기능 줄에는 그리지 않습니다.
  fav?: FavCtl;
}) {
  const body = (
    <>
      <span aria-hidden className="shrink-0 text-base">
        {item.icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {item.homeDoor && <span className="shrink-0 text-[10px] text-ink-hint">↗ {item.homeDoor}</span>}
      {!!item.badge && item.badge > 0 && (
        <span
          className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
            active ? "bg-navy text-white" : "bg-stamp-soft text-stamp"
          }`}
        >
          {item.badge > 999 ? "999+" : item.badge}
        </span>
      )}
      {item.pending && (
        <span className="shrink-0 rounded-full bg-line px-1.5 py-0.5 text-[10px] font-semibold text-ink-hint">준비 중</span>
      )}
    </>
  );

  if (item.pending) {
    return (
      <span className={`flex cursor-not-allowed items-center gap-2 rounded-lg text-sm text-ink-hint ${rowPad}`}>{body}</span>
    );
  }
  const link = (
    <Link
      href={item.href}
      title={item.desc || undefined}
      // 같은 페이지 해시 이동(/profile/hr#contracts ↔ #my-trainings)은 직접 옮겨 탭이 바뀌게.
      onClick={(e) => {
        if (goToHash(item.href, pathname)) e.preventDefault();
        onGo?.();
      }}
      aria-current={active ? "page" : undefined}
      className={`flex items-center gap-2 rounded-lg text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy ${rowPad} ${
        active
          ? "bg-navy-soft font-bold text-navy"
          : muted
            ? "text-ink-muted hover:bg-surface"
            : "font-medium text-ink-body hover:bg-surface"
      }`}
    >
      {body}
    </Link>
  );
  if (!fav || item.legacy) return link;
  const on = fav.keys.has(item.key);
  return (
    <div className="group/fav relative flex items-center">
      <div className="min-w-0 flex-1">{link}</div>
      <button
        type="button"
        onClick={() => fav.toggle(item.key)}
        aria-pressed={on}
        aria-label={on ? `${item.label} 즐겨찾기 해제` : `${item.label} 즐겨찾기에 고정`}
        title={on ? "즐겨찾기 해제" : "즐겨찾기에 고정"}
        className={`ml-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-sm transition-opacity duration-150 hover:bg-surface focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy ${
          on
            ? "text-warning"
            : `text-ink-muted ${fav.touch ? "opacity-60" : "opacity-0 group-hover/fav:opacity-100"}`
        }`}
      >
        <span aria-hidden>{on ? "★" : "☆"}</span>
      </button>
    </div>
  );
}
