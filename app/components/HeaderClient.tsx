"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { logoutCurrent } from "@/app/actions";
import { doorOf, type MenuTree } from "@/lib/menuTree";
import AppBackButton from "@/app/components/AppBackButton";
import HeaderSearch from "@/app/components/HeaderSearch";
import DoorNav from "@/app/components/DoorNav";
import DoorIcon from "@/app/components/DoorIcon";
import GlassToggle from "@/app/components/GlassToggle";
import type { SearchEntry } from "@/lib/menuSearch";

type SessionKind = "employee" | null;

export default function HeaderClient({
  kind,
  name,
  canAccessAdmin,
  tree,
  pendingCount = 0,
  searchEntries = [],
  favorites,
}: {
  // 내 즐겨찾기(메뉴 key) — 폰 드로어 맨 위. undefined = 즐겨찾기를 쓰지 않는 계정.
  favorites?: readonly string[];
  // 상단 검색 대상(lib/menuSearch) — 서버가 권한으로 거른 목록.
  searchEntries?: SearchEntry[];
  // 확인할 일 건수(lib/pendingTasks) — 0 이면 배지 없음. 누르면 메인(맨 위 카드)으로.
  pendingCount?: number;
  kind: SessionKind;
  name: string | null;
  canAccessAdmin: boolean;
  // 사이드바와 같은 문 트리(서버가 만들어 내려줍니다). 비로그인이면 null.
  tree: MenuTree | null;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  // 드로어 — Esc 로 닫기.
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  const loggedIn = kind !== null;
  // 관리자 표기/진입은 관장 권한(canAccessAdmin) 기준 — 구글 master/관장 포함.
  const isAdmin = canAccessAdmin;
  const displayName = isAdmin ? "관리자" : name ?? "";
  // 이름 칩 아래 '내 것' — lib/menu.ts 의 mine 문(2026-12). 관장에게도 똑같이 보입니다.
  const mine = tree ? doorOf(tree, "mine")?.items.filter((i) => !i.pending) ?? [] : [];

  // ★ 데스크톱 가로 네비는 2026-09 에 걷어냈습니다 — 좌측 사이드바(문 메뉴)가 그 역할을 합니다.
  //   1024px 미만(폰·태블릿)은 ☰ 드로어가 같은 문 메뉴를 같은 디자인(둥근 판·색 아이콘)으로 그립니다.

  return (
    // 상단 바 — 사이드바와 같은 은은한 유리 판(globals.css .glass-panel). 본문은 불투명 그대로.
    <header className="app-backdrop relative z-40">
      <div className="glass-panel border-b">
      {/* 로고를 화면 왼쪽 끝에 붙입니다. 폰에서는 검색칸이 둘째 줄로 내려갑니다(flex-wrap). */}
      <div className="flex w-full flex-wrap items-center gap-2 px-4 py-3 sm:gap-3 sm:py-4 md:flex-nowrap md:pl-5">
        {/* 앱(PWA) 모드 뒤로가기 — 설치형 앱에서만 보입니다(홈 제외). */}
        <AppBackButton />

        {/* 모바일 햄버거 */}
        {loggedIn && (
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="메뉴 열기"
            aria-expanded={mobileOpen}
            className="-ml-1 inline-flex h-11 w-11 items-center justify-center rounded-xl text-2xl leading-none text-ink-body hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy lg:hidden"
          >
            ☰
          </button>
        )}

        {/* 로고 + 브랜딩 */}
        <Link href="/" className="flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/dongrae-logo.png"
            alt="동래구청소년센터 로고"
            className="h-9 w-auto rounded-md bg-card object-contain sm:h-10"
          />
          <span className="flex flex-col leading-tight">
            <span className="text-base font-bold tracking-tight text-ink sm:text-lg">
              동업자씨
            </span>
            {/* 앱 이름의 유래를 부제목에서 바로 보이게 — 앞글자를 모으면
                "동업자씨"가 됩니다. 로고 4색으로 그 글자만 강조합니다.
                ⚠️ "씨스템"은 오타가 아니라 의도한 표기입니다 — 앱 이름이
                '동업자씨'라서 넷째 글자를 '씨'로 맞춥니다. 메타태그·PDF 등
                공식 문서 쪽은 '시스템'을 그대로 씁니다(여기 헤더만 예외).
                줄바꿈이 끼면 유래가 안 읽히므로 span 과 뒤 글자를 같은 줄에
                붙여 둡니다 — JSX 가 줄 사이에 공백을 넣지 않게. */}
            <span className="hidden text-xs text-ink-hint sm:block">
              <span className="font-semibold text-logo-red">동</span>래구청소년센터{" "}
              <span className="font-semibold text-logo-blue">업</span>무{" "}
              <span className="font-semibold text-logo-green">자</span>동화{" "}
              <span className="font-semibold text-logo-yellow">씨</span>스템
            </span>
          </span>
        </Link>

        {/* 기능 찾기 — 넓은 검색칸(2026-12). PC 는 로고 옆 가운데, 폰은 둘째 줄 전체 폭. */}
        {loggedIn && (
          <div className="order-last w-full md:order-none md:mx-4 md:w-auto md:max-w-xl md:flex-1">
            <HeaderSearch entries={searchEntries} />
          </div>
        )}

        {/* 우측 사용자 영역 */}
        <div className="ml-auto flex items-center gap-2">
          {loggedIn && (
            <>
              {pendingCount > 0 && (
                <Link
                  href="/"
                  aria-label={`확인할 일 ${pendingCount}건`}
                  title={`확인할 일 ${pendingCount}건`}
                  className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-stamp px-1.5 text-[11px] font-bold text-white"
                >
                  {pendingCount > 99 ? "99+" : pendingCount}
                </Link>
              )}

              {/* 이름 칩 — 누르면 '내 것'(PC·폰 공통) */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setUserMenuOpen((v) => !v)}
                  aria-expanded={userMenuOpen}
                  className="inline-flex items-center gap-1 rounded-full bg-surface px-3 py-1.5 text-xs font-medium text-ink-body transition hover:bg-navy-soft"
                >
                  {isAdmin ? "👑 관리자" : `👤 ${displayName}`}
                  <span aria-hidden className="text-[10px]">
                    ▾
                  </span>
                </button>
                {userMenuOpen && (
                  <>
                    {/* 바깥 누르면 닫기 — <body> 로 띄웁니다(유리 효과가 fixed 를 상단 바 안에 가두므로). */}
                    {createPortal(<div className="fixed inset-0 z-30" onClick={() => setUserMenuOpen(false)} />, document.body)}
                    <div className="absolute right-0 z-40 mt-1 w-52 overflow-hidden rounded-lg border border-line bg-card py-1 shadow-lg">
                      <p className="px-3 pb-1 pt-1.5 text-[11px] font-bold text-navy">👤 내 것</p>
                      {mine.map((it) => (
                        <Link
                          key={it.key}
                          href={it.href}
                          onClick={() => setUserMenuOpen(false)}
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
                      {isAdmin && (
                        <>
                          <div className="my-1 border-t border-line" />
                          <Link
                            href="/admin"
                            onClick={() => setUserMenuOpen(false)}
                            className="flex items-center gap-2 px-3 py-2 text-sm text-ink-body hover:bg-surface"
                          >
                            <span aria-hidden>🛠</span>
                            관리자 대시보드
                          </Link>
                        </>
                      )}
                      <div className="my-1 border-t border-line" />
                      <form action={logoutCurrent}>
                        <button
                          type="submit"
                          className="block w-full px-3 py-2 text-left text-sm text-stamp hover:bg-stamp-soft"
                        >
                          로그아웃
                        </button>
                      </form>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      </div>

      {/* 폰·태블릿 드로어 — PC 사이드바와 같은 문 메뉴(DoorNav)·같은 디자인(왼쪽에서 밀려 나오는 둥근 판, 폭 86%·최대 320px). */}
      {loggedIn && mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" onClick={() => setMobileOpen(false)}>
          <div className="absolute inset-0 bg-slate-900/35" />
          <div
            data-drawer="menu"
            role="dialog"
            aria-modal="true"
            aria-label="전체 메뉴"
            className="sb-drawer absolute inset-y-0 left-0 flex flex-col border border-white/70"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 pb-2 pt-4">
              <span className="text-lg font-bold tracking-tight text-ink">동업자씨</span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="메뉴 닫기"
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-lg leading-none text-ink-muted hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy"
              >
                ✕
              </button>
            </div>

            <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-3">
              {tree && <DoorNav tree={tree} variant="drawer" onGo={() => setMobileOpen(false)} favorites={favorites} />}

              {/* 내 것 — 이름 칩과 같은 목록 */}
              <div className="mt-2 border-t border-line pt-2">
                <p className="px-3 pb-0.5 text-[11px] font-bold tracking-wide text-navy">
                  {isAdmin ? "👑 관리자" : `👤 ${displayName}`} · 내 것
                </p>
                {mine.map((it) => (
                  <Link
                    key={it.key}
                    href={it.href}
                    onClick={() => setMobileOpen(false)}
                    className="flex h-12 items-center gap-2.5 rounded-xl px-3 text-[15px] font-medium text-ink active:bg-white"
                  >
                    <DoorIcon door="mine" icon={it.icon} size={26} tone="soft" />
                    {it.label}
                  </Link>
                ))}
              </div>

              <div className="px-3 py-2">
                <GlassToggle />
              </div>

              <form action={logoutCurrent}>
                <button
                  type="submit"
                  className="h-12 w-full rounded-xl px-3 text-left text-[15px] font-medium text-stamp active:bg-stamp-soft"
                >
                  로그아웃
                </button>
              </form>
            </nav>
          </div>
        </div>
      )}
    </header>
  );
}
