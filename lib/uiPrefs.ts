// =====================================================================
// 화면 설정(이 기기에만) — 사이드바 접힘 · 투명(유리) 효과 끄기. localStorage 에 기억합니다.
//
//   ★ 첫 화면이 그려지기 '전에' <html data-sidebar="collapsed" data-glass="off"> 를 붙여야
//     새로 고칠 때 펼쳤다 접히는 깜빡임이 없습니다 — app/layout.tsx 가 PREF_INIT_SCRIPT(lib/uiPrefsInit — 훅 없는 파일)를
//     <head> 에 넣고, 폭·유리 효과는 CSS(globals.css)가 이 속성만 보고 정합니다.
//   ★ localStorage 는 막혀 있을 수 있어(사생활 보호 모드 등) 모두 try/catch.
//   훅을 쓰므로 클라이언트 컴포넌트에서만 import 합니다.
// =====================================================================

import { useSyncExternalStore } from "react";

import { UI_PREF_KEY as KEY, UI_PREF_ON as ON_VALUE, type UiPref } from "@/lib/uiPrefsInit";

export type { UiPref };
const EVENT = "ui-prefs:change";

function readPref(p: UiPref): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.dataset[p] === ON_VALUE[p];
}

export function setUiPref(p: UiPref, on: boolean) {
  const d = document.documentElement;
  if (on) d.dataset[p] = ON_VALUE[p];
  else delete d.dataset[p];
  try {
    if (on) localStorage.setItem(KEY[p], ON_VALUE[p]);
    else localStorage.removeItem(KEY[p]);
  } catch {
    /* 저장소를 못 쓰면 이번 화면에서만 적용 */
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb); // 다른 탭에서 바꿨을 때
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

// 켜져 있는가(사이드바 = 접힘, glass = 끔). 서버에서는 false.
export function useUiPref(p: UiPref): boolean {
  return useSyncExternalStore(subscribe, () => readPref(p), () => false);
}

// 운영체제 설정 — 투명도 줄이기·동작 줄이기면 유리 효과를 자동으로 끕니다(CSS @media 가 실제로 끔).
//   스위치 옆 안내 문구용.
function subscribeMedia(cb: () => void) {
  const qs = ["(prefers-reduced-transparency: reduce)", "(prefers-reduced-motion: reduce)"].map((q) => window.matchMedia(q));
  qs.forEach((m) => m.addEventListener("change", cb));
  return () => qs.forEach((m) => m.removeEventListener("change", cb));
}
export function useSystemReducesGlass(): boolean {
  return useSyncExternalStore(
    subscribeMedia,
    () =>
      window.matchMedia("(prefers-reduced-transparency: reduce)").matches ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );
}
