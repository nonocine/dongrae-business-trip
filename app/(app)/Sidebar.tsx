"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { MENU_HOME, doorOf, type MenuNavDoor, type MenuTree } from "@/lib/menuTree";
import { findActive } from "@/lib/menuActive";
import { setUiPref, useUiPref } from "@/lib/uiPrefs";
import { useLocationHash } from "@/lib/useLocationHash";
import DoorNav from "@/app/components/DoorNav";
import DoorIcon from "@/app/components/DoorIcon";
import { useGlide, useGlow } from "@/app/components/useGlide";
import GlassToggle from "@/app/components/GlassToggle";
import { openAppSearch } from "@/app/components/HeaderSearch";
import { logoutCurrent } from "@/app/actions";

// =====================================================================
// PC 좌측 사이드바 — (app) 껍데기의 왼쪽 열(2026-12 사이드바 디자인 3차: 떠 있는 둥근 유리 판).
//   · 1024px 이상에서만 보입니다(그보다 좁으면 헤더 ☰ 드로어 — 같은 DoorNav·같은 디자인).
//   · 펼침 288px / 접힘 84px. 판 오른쪽 가운데 손잡이 또는 Ctrl+B(⌘B)로 접기·펴기.
//   · 색 앱 아이콘(lib/doorColors), 마우스·Tab 을 따라 미끄러지는 알약(useGlide), 커서를 따라가는 옅은 빛(useGlow).
//   ↓ 아래는 2차 설명 중 그대로인 것.
//
//   · 접기·펴기 — 펼치면 지금 메뉴(즐겨찾기 + 문 메뉴, DoorNav), 접으면 폭 84px 아이콘 세로줄
//     (메인 · 문 아이콘 · 모두의 도구 · 맨 아래 내 프로필). 상태는 이 기기 localStorage(lib/uiPrefs).
//     두 모양을 함께 그려 두고 CSS(<html data-sidebar>)로 하나만 보입니다 — 새로 고칠 때 깜빡임 없음.
//   · 문 아이콘에 확인할 일 빨간 숫자(첫 화면 타일과 같은 door.badge), 접힌 상태에서 마우스를
//     올리면 말풍선(문 이름 + 확인할 일 N건).
//   · 맨 위 검색칸(Ctrl K) — 검색 창 자체는 헤더(HeaderSearch)가 하나만 갖고, 여기서는 열기만 합니다.
//   · 맨 아래 사용자 카드 — 사진(없으면 이니셜)·이름·직급, 누르면 '내 것' 메뉴 + 투명 효과 끄기.
//   · 유리 효과(.glass-panel)는 사이드바·상단 바에만. 끄는 길은 globals.css 설명.
//
//   ★ 메뉴를 여기에 다시 적지 않습니다 — 항목은 서버(레이아웃)가 lib/menu.ts → lib/menuTree.ts 로
//     만들어 내려줍니다. 폰(md 미만)은 이 사이드바를 숨기고 헤더 드로어(같은 DoorNav)를 씁니다.
// =====================================================================

export type SidebarUser = { name: string; rank: string | null; photoUrl: string | null; isAdmin: boolean };

type Tip = { label: string; sub?: string; top: number } | null;
const TipCtx = createContext<(t: Tip) => void>(() => {});

// 글 쓰는 칸에서는 Ctrl+B(굵게)를 빼앗지 않습니다.
function isEditable(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName);
}

export default function Sidebar({
  tree,
  favorites,
  user,
}: {
  tree: MenuTree;
  favorites?: readonly string[];
  user: SidebarUser;
}) {
  const collapsed = useUiPref("sidebar");
  const [tip, setTip] = useState<Tip>(null);
  // 말풍선은 접힌 상태에서만(펼치면 글자가 이미 보입니다).
  const showTip = collapsed ? setTip : () => {};
  const glow = useGlow<HTMLDivElement>();

  // 단축키 Ctrl+B(맥 ⌘B) — 접기·펴기.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "b") return;
      if (isEditable(e.target)) return;
      e.preventDefault();
      setTip(null);
      setUiPref("sidebar", !collapsed);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [collapsed]);

  return (
    <TipCtx.Provider value={showTip}>
      <aside aria-label="업무 메뉴" className="app-sidebar relative z-30 hidden shrink-0 lg:block">
        <div ref={glow} className="sb-panel flex flex-col">
          {/* 커서를 따라가는 옅은 빛 — 판 모서리 안으로 잘라 둡니다. */}
          <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-[20px]">
            <div className="sb-glow" />
          </div>

          {/* 맨 위 — 검색 */}
          <div className="relative shrink-0 px-3 pb-2 pt-3.5">
            <div className="sb-full">
              <SearchBox />
            </div>
            <div className="sb-rail flex justify-center">
              <RailButton label="검색" sub="Ctrl K" onClick={openAppSearch}>
                <SearchIcon />
              </RailButton>
            </div>
          </div>

          <div className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden" onScroll={() => setTip(null)}>
            <nav className="sb-full px-3 pb-3" aria-label="전체 메뉴">
              <DoorNav tree={tree} variant="sidebar" favorites={favorites} />
            </nav>
            <Rail tree={tree} />
          </div>

          <UserCard tree={tree} user={user} />
          <CollapseHandle collapsed={collapsed} onToggle={() => setTip(null)} />
        </div>
      </aside>
      {collapsed && tip && typeof document !== "undefined" &&
        createPortal(
          <div
            role="tooltip"
            className="sb-tip pointer-events-none fixed left-[104px] z-[60] -translate-y-1/2 whitespace-nowrap rounded-lg bg-ink px-2.5 py-1.5 text-xs font-semibold text-white shadow-lg"
            style={{ top: tip.top }}
          >
            {tip.label}
            {tip.sub && <span className="block text-[11px] font-medium text-white/90">{tip.sub}</span>}
          </div>,
          document.body,
        )}
    </TipCtx.Provider>
  );
}

// 접기 손잡이 — 판 오른쪽 가장자리 가운데의 세로 손잡이(마우스를 올리면 커지고 화살표).
function CollapseHandle({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const label = `${collapsed ? "메뉴 펼치기" : "메뉴 접기"} (Ctrl+B · ⌘B)`;
  return (
    <button
      type="button"
      onClick={() => {
        onToggle();
        setUiPref("sidebar", !collapsed);
      }}
      aria-expanded={!collapsed}
      aria-label={label}
      title={label}
      className="sb-handle inline-flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy"
    >
      <svg aria-hidden viewBox="0 0 12 20" className="sb-handle-arrow h-4 w-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {collapsed ? <path d="m4 5 5 5-5 5" /> : <path d="m8 5-5 5 5 5" />}
      </svg>
      <span aria-hidden className="absolute h-6 w-1 rounded-full bg-current opacity-40 [.sb-handle:hover_&]:opacity-0 [.sb-handle:focus-visible_&]:opacity-0" />
    </button>
  );
}

function SearchIcon() {
  return (
    <svg aria-hidden viewBox="0 0 20 20" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="8.5" cy="8.5" r="5.5" />
      <path d="m13 13 4 4" strokeLinecap="round" />
    </svg>
  );
}

function SearchBox() {
  return (
    <button
      type="button"
      onClick={openAppSearch}
      aria-label="메뉴·기능 검색 (Ctrl+K)"
      className="flex h-11 w-full min-w-0 items-center gap-2 rounded-xl border border-white/80 bg-white/70 px-3 text-left text-[15px] text-ink-muted shadow-sm transition-colors duration-150 hover:bg-white hover:text-ink-body focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy"
    >
      <span className="text-navy">
        <SearchIcon />
      </span>
      <span className="min-w-0 flex-1 truncate">기능 찾기</span>
      <kbd className="shrink-0 rounded border border-line bg-surface px-1 text-[11px] text-ink-muted">Ctrl K</kbd>
    </button>
  );
}

// ---------------------------------------------------------------------
// 접힌 상태 — 색 아이콘 세로줄(아이콘 40px). 하이라이트 알약·말풍선·빨간 배지는 펼친 상태와 같습니다.
// ---------------------------------------------------------------------
function Rail({ tree }: { tree: MenuTree }) {
  const pathname = usePathname() ?? "/";
  const search = useSearchParams();
  const hash = useLocationHash();
  const active = findActive(tree, pathname, search, hash);
  const work = tree.doors.filter((d) => d.door !== "mine" && d.door !== "tools" && d.firstHref);
  const tools = tree.doors.find((d) => d.door === "tools" && d.firstHref);
  const [railRef, railPillRef] = useGlide<HTMLElement>();

  return (
    <nav ref={railRef} className="sb-rail relative flex flex-col items-center gap-1 px-3 pb-3" aria-label="문(접힌 메뉴)">
      <div ref={railPillRef} aria-hidden className="sb-pill" />
      <RailLink href={MENU_HOME.href} label={MENU_HOME.label} icon={MENU_HOME.icon} active={pathname === "/"} />
      <span aria-hidden className="my-1 h-px w-10 bg-line" />
      {work.map((d) => (
        <RailDoor key={d.door} door={d} active={pathname !== "/" && active.door === d.door} />
      ))}
      {tools && (
        <>
          <span aria-hidden className="my-1 h-px w-10 bg-line" />
          <RailDoor door={tools} active={pathname !== "/" && active.door === "tools"} />
        </>
      )}
    </nav>
  );
}

// 말풍선을 띄우는 마우스·키보드 이벤트(문 아이콘·메인·검색·프로필 공용).
function useTip(label: string, sub?: string) {
  const setTip = useContext(TipCtx);
  const show = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setTip({ label, sub, top: r.top + r.height / 2 });
  };
  return {
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => show(e.currentTarget),
    onFocus: (e: React.FocusEvent<HTMLElement>) => show(e.currentTarget),
    onMouseLeave: () => setTip(null),
    onBlur: () => setTip(null),
  };
}

const railItemCls = (active: boolean) =>
  `relative inline-flex h-[52px] w-[52px] items-center justify-center rounded-2xl transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy ${
    active ? "sb-current" : ""
  }`;

function RailBadge({ n }: { n: number }) {
  if (!(n > 0)) return null;
  return (
    <span aria-hidden className="absolute -right-0.5 -top-0.5 min-w-[18px] rounded-full bg-stamp px-1 text-center text-[10px] font-bold leading-[18px] text-white shadow-sm ring-2 ring-white">
      {n > 99 ? "99+" : n}
    </span>
  );
}

function RailDoor({ door, active }: { door: MenuNavDoor; active: boolean }) {
  const sub = door.badge > 0 ? `확인할 일 ${door.badge}건` : undefined;
  const tip = useTip(door.label, sub);
  return (
    <Link
      href={door.firstHref}
      data-glide
      aria-label={`${door.label}${sub ? ` — ${sub}` : ""}`}
      aria-current={active ? "true" : undefined}
      className={railItemCls(active)}
      {...tip}
    >
      <DoorIcon door={door.door} icon={door.icon} size={40} />
      <RailBadge n={door.badge} />
    </Link>
  );
}

function RailLink({ href, label, icon, active }: { href: string; label: string; icon: string; active: boolean }) {
  const tip = useTip(label);
  return (
    <Link href={href} data-glide aria-label={label} aria-current={active ? "page" : undefined} className={railItemCls(active)} {...tip}>
      <DoorIcon door="home" icon={icon} size={40} />
    </Link>
  );
}

function RailButton({ label, sub, onClick, children }: { label: string; sub?: string; onClick: () => void; children: React.ReactNode }) {
  const tip = useTip(label, sub);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="inline-flex h-11 w-[52px] items-center justify-center rounded-xl border border-white/80 bg-white/70 text-navy shadow-sm hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy"
      {...tip}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------
// 맨 아래 사용자 카드 — 누르면 '내 것' 메뉴
// ---------------------------------------------------------------------
function initialsOf(name: string): string {
  const n = name.trim();
  if (!n) return "?";
  // 한글 세·네 글자 이름은 성을 뺀 두 글자(길동), 그 밖에는 첫 글자.
  return /^[가-힣]{3,4}$/.test(n) ? n.slice(1, 3) : n.slice(0, 1).toUpperCase();
}

function Avatar({ user, size }: { user: SidebarUser; size: number }) {
  const [broken, setBroken] = useState(false);
  if (user.photoUrl && !broken) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={user.photoUrl}
        alt=""
        onError={() => setBroken(true)}
        className="shrink-0 rounded-full object-cover ring-1 ring-line"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-navy text-xs font-bold text-white"
      style={{ width: size, height: size }}
    >
      {initialsOf(user.name)}
    </span>
  );
}

function UserCard({ tree, user }: { tree: MenuTree; user: SidebarUser }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const mine = doorOf(tree, "mine")?.items.filter((i) => !i.pending) ?? [];
  const rankText = user.rank ?? (user.isAdmin ? "관리자" : "");
  const tip = useTip("내 프로필", user.name);

  // 바깥을 누르거나 Esc 면 닫습니다.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={box} className="relative shrink-0 border-t border-white/70 p-2.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`내 프로필 — ${user.name}${rankText ? ` ${rankText}` : ""}`}
        className="flex w-full items-center justify-center gap-2.5 rounded-xl p-1.5 text-left transition-colors duration-150 hover:bg-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy"
        {...tip}
      >
        <Avatar user={user} size={36} />
        <span className="sb-full min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold text-ink">{user.name}</span>
          {rankText && <span className="block truncate text-xs text-ink-muted">{rankText}</span>}
        </span>
        <span aria-hidden className="sb-full shrink-0 text-[10px] text-ink-muted">
          ▴
        </span>
      </button>

      {open && (
        <div role="menu" aria-label="내 것" className="absolute bottom-full left-2 z-50 mb-1 w-60 overflow-hidden rounded-xl border border-line bg-card py-1 shadow-xl">
          <p className="px-3 pb-1 pt-1.5 text-[11px] font-bold text-navy">👤 내 것</p>
          {mine.map((it) => (
            <Link
              key={it.key}
              href={it.href}
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 px-3 py-2 text-sm text-ink-body hover:bg-surface"
            >
              <span aria-hidden>{it.icon}</span>
              {it.label}
            </Link>
          ))}
          <div className="my-1 border-t border-line" />
          <div className="px-3 py-1.5">
            <GlassToggle />
          </div>
          {user.isAdmin && (
            <>
              <div className="my-1 border-t border-line" />
              <Link href="/admin" role="menuitem" onClick={() => setOpen(false)} className="flex items-center gap-2 px-3 py-2 text-sm text-ink-body hover:bg-surface">
                <span aria-hidden>🛠</span>
                관리자 대시보드
              </Link>
            </>
          )}
          <div className="my-1 border-t border-line" />
          <form action={logoutCurrent}>
            <button type="submit" role="menuitem" className="block w-full px-3 py-2 text-left text-sm text-stamp hover:bg-stamp-soft">
              로그아웃
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
