// 화면 설정(이 기기에만) — 키·값과 첫 그리기 전 스크립트. 훅이 없어 서버 컴포넌트(app/layout.tsx)도
//   import 할 수 있습니다. 읽고 바꾸는 훅은 lib/uiPrefs.ts.
export type UiPref = "sidebar" | "glass";

// localStorage 키 → <html> data 속성 값.
export const UI_PREF_KEY: Record<UiPref, string> = { sidebar: "ui:sidebar", glass: "ui:glass" };
export const UI_PREF_ON: Record<UiPref, string> = { sidebar: "collapsed", glass: "off" };

// <head> 인라인 — 첫 그리기 전에 실행됩니다(사이드바 접힘·투명 효과 끄기, 깜빡임 방지).
//   localStorage 가 막혀 있으면 조용히 넘어갑니다(try/catch).
export const PREF_INIT_SCRIPT = `try{var d=document.documentElement,s=localStorage;if(s.getItem("${UI_PREF_KEY.sidebar}")==="${UI_PREF_ON.sidebar}")d.dataset.sidebar="${UI_PREF_ON.sidebar}";if(s.getItem("${UI_PREF_KEY.glass}")==="${UI_PREF_ON.glass}")d.dataset.glass="${UI_PREF_ON.glass}"}catch(e){}`;
