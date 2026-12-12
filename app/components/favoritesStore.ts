"use client";

// 내 즐겨찾기 — 화면 안 공용 상태. 사이드바(레이아웃)·폰 드로어(헤더)·첫 화면 줄이 서로 다른
//   컴포넌트라, 한 곳에서 ☆ 를 누르면 나머지도 바로 바뀌도록 모듈 하나에 둡니다.
//   처음 값은 서버가 내려준 목록(initial). ☆ 를 누르면 먼저 화면을 바꾸고(낙관적),
//   서버 답(바뀐 뒤 목록)으로 맞춥니다. 실패하면 되돌리고 알립니다.
import { useSyncExternalStore } from "react";
import { toggleMenuFavorite } from "@/app/(app)/favoritesActions";

let state: string[] | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function useFavoriteKeys(initial: readonly string[]): readonly string[] {
  return useSyncExternalStore(
    subscribe,
    () => state ?? initial,
    () => initial,
  );
}

export async function toggleFavorite(key: string, current: readonly string[]): Promise<void> {
  const before = [...current];
  state = before.includes(key) ? before.filter((k) => k !== key) : [...before, key];
  emit();
  const res = await toggleMenuFavorite(key);
  if (res.ok) {
    state = res.keys;
    emit();
    return;
  }
  state = before;
  emit();
  window.alert(res.message);
}
