"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { MENU_HOME, favoriteItems, type MenuNavDoor, type MenuNavItem, type MenuTree } from "@/lib/menuTree";
import { toggleFavorite, useFavoriteKeys } from "@/app/components/favoritesStore";
import { findActive } from "@/lib/menuActive";
import { goToHash, useLocationHash } from "@/lib/useLocationHash";
import DoorIcon from "@/app/components/DoorIcon";
import { useGlide } from "@/app/components/useGlide";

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
//   · 사이드바 3차(2026-12) — 문은 색 앱 아이콘(lib/doorColors), 문 안 메뉴는 같은 색 옅은 아이콘.
//     줄 높이: 사이드바 44px · 드로어 48px. 사이드바는 마우스·Tab 을 따라 미끄러지는 알약(useGlide),
//     지금 페이지 줄은 진한 알약(.sb-current) 고정. 드로어는 누른 줄만 잠깐 밝아집니다.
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

  const rowPad = variant === "drawer" ? "h-12 px-3 active:bg-white" : "h-11 px-2.5";
  const [navRef, pillRef] = useGlide<HTMLDivElement>();
  // 메뉴 key → 문(즐겨찾기 줄도 원래 문 색으로).
  const doorByKey = new Map<string, string>();
  for (const d of tree.doors) for (const it of d.items) if (!doorByKey.has(it.key)) doorByKey.set(it.key, d.door);
  // 알약은 사이드바에서만. 문 목록·문 안 메뉴가 바뀌어도 같은 바깥 상자(navRef)에 붙어 있습니다.
  const wrap = (content: React.ReactNode) => (
    <div ref={navRef} className="relative">
      {variant === "sidebar" && <div ref={pillRef} aria-hidden className="sb-pill" />}
      {content}
    </div>
  );
  const favKeys = useFavoriteKeys(favorites ?? NO_FAVS);
  const fav = favorites
    ? { keys: new Set(favKeys), toggle: (key: string) => void toggleFavorite(key, favKeys), touch: variant === "drawer" }
    : undefined;
  const favItems = favorites ? favoriteItems(tree, favKeys) : [];
  const padX = variant === "drawer" ? "px-3" : "px-2.5";
  const favSection = favorites ? (
    <div className="mb-1.5 border-b border-line/70 pb-1.5">
      <p className={`pb-0.5 pt-0.5 text-xs font-bold tracking-wide text-navy ${padX}`}>즐겨찾기</p>
      {favItems.length === 0 ? (
        <p className={`pb-1 text-[11px] leading-relaxed text-ink-muted ${padX}`}>메뉴 옆 ☆ 를 누르면 여기에 고정됩니다.</p>
      ) : (
        favItems.map((it) => (
          <NavLink key={`fav-${it.key}`} item={it} door={doorByKey.get(it.key)} active={it.key === active.key} pathname={pathname} rowPad={rowPad} onGo={onGo} fav={fav} />
        ))
      )}
    </div>
  ) : null;

  if (!door) {
    const work = tree.doors.filter((d) => d.door !== "mine" && d.door !== "tools");
    const tools = tree.doors.find((d) => d.door === "tools");
    return wrap(
      <div className="relative flex flex-col gap-0.5">
        {favSection}
        <NavLink
          door="home"
          solid
          item={{ key: MENU_HOME.key, label: MENU_HOME.label, href: MENU_HOME.href, icon: MENU_HOME.icon, desc: "" }}
          active={pathname === "/"}
          pathname={pathname}
          rowPad={rowPad}
          onGo={onGo}
        />
        <p className={`pt-2 pb-0.5 text-xs font-bold tracking-wide text-ink-muted ${variant === "drawer" ? "px-3" : "px-2.5"}`}>
          업무 문
        </p>
        {work.map((d) => (
          <DoorRow
            key={d.door}
            door={d}
            rowPad={rowPad}
            // 결재·문서는 펼치면서 바로 결재함으로(2026-12 관장 요청 — 결재함을 한 번 더 누르지 않게).
            landing={d.door === "docs" ? d.items.find((i) => i.href && !i.pending)?.href : undefined}
            onGo={onGo}
            onOpen={() => setPicked({ door: d.door, at: here })}
          />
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

  return wrap(
    <div className="relative flex flex-col gap-0.5">
      {favSection}
      <button
        type="button"
        data-glide
        onClick={() => setPicked({ door: null, at: here })}
        className={`relative flex items-center gap-1.5 rounded-xl text-left text-[13px] font-semibold text-ink-muted transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy ${rowPad}`}
      >
        <span aria-hidden className="grid h-5 w-5 place-items-center rounded-md bg-surface text-[11px]">☰</span>
        전체 메뉴 보기
      </button>
      <p className={`flex items-center gap-2.5 pt-1.5 pb-1 text-base font-bold text-ink ${variant === "drawer" ? "px-3" : "px-2.5"}`}>
        <DoorIcon door={door.door} icon={door.icon} size={28} />
        {door.label}
      </p>
      {normal.map((it, i) => (
        <div key={it.key}>
          {it.section && it.section !== normal[i - 1]?.section && (
            <p className={`pb-0.5 pt-1.5 text-[11px] font-semibold text-ink-muted ${variant === "drawer" ? "px-3" : "px-2.5"}`}>
              {it.section}
            </p>
          )}
          <NavLink item={it} door={door.door} active={it.key === active.key} pathname={pathname} rowPad={rowPad} onGo={onGo} fav={fav} />
        </div>
      ))}
      {legacy.length > 0 && (
        <div className="mt-2 border-t border-line pt-2">
          <button
            type="button"
            aria-expanded={legacyShown}
            onClick={() => setLegacyOpen(!legacyShown)}
            className={`flex w-full items-center justify-between rounded-lg pb-1 text-left text-[11px] font-semibold text-ink-muted hover:bg-surface ${variant === "drawer" ? "px-3" : "px-2.5"}`}
          >
            이전 기능
            <span aria-hidden className={`text-[10px] transition-transform ${legacyShown ? "rotate-90" : ""}`}>
              ▶
            </span>
          </button>
          {legacyShown &&
            legacy.map((it) => (
              <NavLink key={it.key} item={it} door={door.door} active={it.key === active.key} muted pathname={pathname} rowPad={rowPad} onGo={onGo} />
            ))}
        </div>
      )}
    </div>
  );
}

// 문 목록의 한 줄 — 누르면 그 문의 메뉴를 펼칩니다(이동 없음).
function DoorRow({
  door,
  rowPad,
  onOpen,
  landing,
  onGo,
}: {
  door: MenuNavDoor;
  rowPad: string;
  onOpen: () => void;
  landing?: string;
  onGo?: () => void;
}) {
  const router = useRouter();
  return (
    <button
      type="button"
      data-glide
      onClick={() => {
        if (landing) {
          router.push(landing);
          onGo?.();
        } else onOpen();
      }}
      title={door.desc}
      className={`relative flex w-full items-center gap-2.5 rounded-xl text-left text-[15px] font-semibold text-ink transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy ${rowPad}`}
    >
      <DoorIcon door={door.door} icon={door.icon} size={28} />
      <span className="min-w-0 flex-1 truncate">{door.label}</span>
      {door.badge > 0 && (
        <span className="shrink-0 rounded-full bg-stamp px-1.5 py-0.5 text-[11px] font-bold leading-none text-white">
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
  door,
  solid,
  active,
  muted,
  pathname,
  rowPad,
  onGo,
  fav,
}: {
  item: MenuNavItem;
  // 색 아이콘 — 그 메뉴의 문(즐겨찾기도 원래 문 색). solid = 문처럼 진한 아이콘(메인).
  door?: string;
  solid?: boolean;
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
      <DoorIcon door={door} icon={item.icon} size={solid ? 28 : 26} tone={solid ? "solid" : "soft"} />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {item.homeDoor && <span className="shrink-0 text-[10px] text-ink-hint">↗ {item.homeDoor}</span>}
      {!!item.badge && item.badge > 0 && (
        <span
          className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-bold leading-none ${
            active ? "bg-navy text-white" : "bg-stamp text-white"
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
      <span className={`relative flex cursor-not-allowed items-center gap-2.5 rounded-xl text-[15px] text-ink-muted opacity-70 ${rowPad}`}>{body}</span>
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
      data-glide={fav && !item.legacy ? undefined : ""}
      className={`relative flex items-center gap-2.5 rounded-xl text-[15px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy ${rowPad} ${
        active ? "sb-current font-bold text-navy" : muted ? "text-ink-muted" : "font-medium text-ink"
      }`}
    >
      {body}
    </Link>
  );
  if (!fav || item.legacy) return link;
  const on = fav.keys.has(item.key);
  return (
    <div data-glide className="group/fav relative flex items-center rounded-xl">
      <div className="min-w-0 flex-1">{link}</div>
      <button
        type="button"
        onClick={() => fav.toggle(item.key)}
        aria-pressed={on}
        aria-label={on ? `${item.label} 즐겨찾기 해제` : `${item.label} 즐겨찾기에 고정`}
        title={on ? "즐겨찾기 해제" : "즐겨찾기에 고정"}
        className={`relative ml-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm transition-opacity duration-150 hover:bg-white focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy ${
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
