"use client";

import { useEffect, useRef } from "react";

// 미끄러지는 하이라이트 알약 — 사이드바 3차(2026-12).
//   box 안에서 [data-glide] 줄에 마우스가 올라가거나 키보드 포커스(Tab)가 가면, 알약(.sb-pill)을
//   그 줄 위치·크기로 옮깁니다(transform·200ms — CSS). 위치는 CSS 변수만 바꾸므로 다시 그리기(렌더)가 없습니다.
//   box 를 벗어나면 숨깁니다. 터치(손가락)는 따라가지 않습니다(드로어는 누른 줄만 :active 로).
export function useGlide<T extends HTMLElement>() {
  const box = useRef<T>(null);
  const pill = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const b = box.current;
    const p = pill.current;
    if (!b || !p) return;
    let frame = 0;
    const place = (row: HTMLElement | null) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!row || !b.contains(row) || row.offsetParent === null) {
          p.removeAttribute("data-on");
          return;
        }
        const br = b.getBoundingClientRect();
        const r = row.getBoundingClientRect();
        p.style.setProperty("--px", `${r.left - br.left}px`);
        p.style.setProperty("--py", `${r.top - br.top}px`);
        p.style.setProperty("--pw", `${r.width}px`);
        p.style.setProperty("--ph", `${r.height}px`);
        p.setAttribute("data-on", "");
      });
    };
    const rowOf = (t: EventTarget | null) => (t instanceof Element ? (t.closest("[data-glide]") as HTMLElement | null) : null);
    const onOver = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const row = rowOf(e.target);
      if (row) place(row);
    };
    const onLeave = () => place(null);
    const onFocusIn = (e: FocusEvent) => {
      const row = rowOf(e.target);
      if (row) place(row);
    };
    const onFocusOut = (e: FocusEvent) => {
      if (!(e.relatedTarget instanceof Node) || !b.contains(e.relatedTarget)) place(null);
    };
    b.addEventListener("pointerover", onOver);
    b.addEventListener("pointerleave", onLeave);
    b.addEventListener("focusin", onFocusIn);
    b.addEventListener("focusout", onFocusOut);
    return () => {
      cancelAnimationFrame(frame);
      b.removeEventListener("pointerover", onOver);
      b.removeEventListener("pointerleave", onLeave);
      b.removeEventListener("focusin", onFocusIn);
      b.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  return [box, pill] as const;
}

// 판 안 커서를 따라가는 옅은 빛 — --mx·--my 만 갱신(requestAnimationFrame). 동작 줄이기면 CSS 가 숨깁니다.
export function useGlow<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    let x = 0;
    let y = 0;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const r = el.getBoundingClientRect();
      x = e.clientX - r.left;
      y = e.clientY - r.top;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        el.style.setProperty("--mx", `${x}px`);
        el.style.setProperty("--my", `${y}px`);
      });
    };
    const onLeave = () => {
      el.style.setProperty("--mx", "-999px");
      el.style.setProperty("--my", "-999px");
    };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", onLeave);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
    };
  }, []);
  return ref;
}
