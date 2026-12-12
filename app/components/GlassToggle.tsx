"use client";

// '투명 효과 끄기' 스위치 — 내 것 메뉴(사이드바 사용자 카드·상단 이름 칩·폰 드로어).
//   이 기기에만 기억(localStorage, lib/uiPrefs). 운영체제가 '투명도 줄이기'·'동작 줄이기'면
//   CSS 가 이미 끄고 있으므로 스위치는 켜진 채로 잠그고 이유를 적습니다.
import { setUiPref, useSystemReducesGlass, useUiPref } from "@/lib/uiPrefs";

export default function GlassToggle() {
  const off = useUiPref("glass");
  const system = useSystemReducesGlass();
  const checked = off || system;
  return (
    <label className={`flex items-center justify-between gap-3 text-sm text-ink-body ${system ? "cursor-default" : "cursor-pointer"}`}>
      <span className="min-w-0">
        투명 효과 끄기
        {system && <span className="block text-[11px] leading-snug text-ink-muted">기기 설정(투명도·동작 줄이기)으로 꺼져 있습니다.</span>}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={system}
        onChange={(e) => setUiPref("glass", e.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full bg-line transition-colors duration-150 peer-checked:bg-navy peer-focus-visible:ring-2 peer-focus-visible:ring-navy peer-focus-visible:ring-offset-1 peer-disabled:opacity-60 after:absolute after:left-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:shadow after:transition-transform after:duration-150 peer-checked:after:translate-x-4"
      />
    </label>
  );
}
