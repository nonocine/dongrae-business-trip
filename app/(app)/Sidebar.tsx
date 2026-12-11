"use client";

import type { MenuTree } from "@/lib/menuTree";
import DoorNav from "@/app/components/DoorNav";

// =====================================================================
// PC 좌측 고정 사이드바 — (app) 껍데기의 왼쪽 열.
//
//   ★ 메뉴를 여기에 다시 적지 않습니다.
//     항목은 서버(레이아웃)가 lib/menu.ts → lib/menuTree.ts 를 거쳐 내려주고,
//     그리기는 폰 드로어와 같은 DoorNav 가 합니다(2026-12 "문" 구조) —
//     권한별로 보이는 항목이 PC 와 폰에서 어긋날 수 없습니다.
//
//   ★ md(768px) 미만에서는 통째로 숨깁니다 — 기기 판별이 아니라 화면 폭
//     기준이라 PC 에서 창을 좁혀도 폰 배치가 됩니다.
// =====================================================================

export default function Sidebar({ tree }: { tree: MenuTree }) {
  return (
    <aside aria-label="업무 메뉴" className="hidden w-60 shrink-0 border-r border-line bg-card md:block">
      {/* 헤더가 스크롤로 올라가면 화면 위에 붙습니다. */}
      <nav className="sticky top-0 flex max-h-[100dvh] flex-col overflow-y-auto px-2 py-3">
        <DoorNav tree={tree} variant="sidebar" />
      </nav>
    </aside>
  );
}
