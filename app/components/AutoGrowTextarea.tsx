"use client";

// =====================================================================
// 내용에 맞춰 높이가 늘어나는 여러 줄 입력칸 — 공통 부품 (2026-12)
//
//   · 글이 늘면 칸이 같이 커지고, 안쪽 스크롤바는 생기지 않습니다(최대 높이 제한 없음).
//   · minRows(기본 5줄)보다 작아지지 않습니다.
//   · 값이 바뀔 때(입력·불러오기·초기값)와 칸 폭이 바뀔 때(화면 회전·창 크기) 다시 잽니다.
//   · 나머지 속성은 <textarea> 그대로 — value/onChange(제어) 와 defaultValue(비제어) 둘 다 됩니다.
//   · 글자 크기·줄 간격은 className 으로(예: "text-[15px] leading-7").
//
// 사용법
//   <AutoGrowTextarea value={v} onChange={(e) => setV(e.target.value)} className={inputCls} />
// =====================================================================

import {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type TextareaHTMLAttributes,
} from "react";

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "rows"> & {
  minRows?: number;
};

// 서버 렌더 중 useLayoutEffect 경고를 피하려는 표준 우회.
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

const AutoGrowTextarea = forwardRef<HTMLTextAreaElement, Props>(function AutoGrowTextarea(
  { minRows = 5, className = "", style, onInput, value, ...rest },
  forwardedRef
) {
  const innerRef = useRef<HTMLTextAreaElement | null>(null);

  const setRefs = useCallback(
    (el: HTMLTextAreaElement | null) => {
      innerRef.current = el;
      if (typeof forwardedRef === "function") forwardedRef(el);
      else if (forwardedRef) forwardedRef.current = el;
    },
    [forwardedRef]
  );

  const resize = useCallback(() => {
    const el = innerRef.current;
    if (!el) return;
    // 한 번 접었다가 내용 높이(scrollHeight)로 — 줄어들 때도 맞게.
    el.style.height = "auto";
    const cs = window.getComputedStyle(el);
    const border = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
    el.style.height = `${el.scrollHeight + border}px`;
  }, []);

  // 값이 바뀔 때마다(제어 컴포넌트) 다시 잼.
  useIsoLayoutEffect(() => {
    resize();
  }, [value, resize]);

  // 칸 폭이 바뀌면 줄바꿈이 달라지므로 다시 잼.
  useEffect(() => {
    const el = innerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let lastWidth = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== lastWidth) {
        lastWidth = el.clientWidth;
        resize();
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [resize]);

  return (
    <textarea
      ref={setRefs}
      rows={minRows}
      value={value}
      onInput={(e) => {
        resize(); // 비제어(defaultValue) 입력칸도 늘어나게.
        onInput?.(e);
      }}
      className={`${className} resize-none overflow-hidden`}
      style={style}
      {...rest}
    />
  );
});

export default AutoGrowTextarea;
