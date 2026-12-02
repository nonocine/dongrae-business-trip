"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

// =====================================================================
// 지원자 화면 확인 창 · 토스트 (2026-12) — 브라우저 기본 창(confirm/alert) 대신.
//   · 휴대폰·태블릿: 화면 아래에서 올라오는 시트(위 모서리 20px), 뒤 배경 어둡게.
//   · PC(1024px 이상): 가운데 카드, 폭 440px.
//   · 제목 19px 700 · 본문 15px · 버튼 높이 56px(주 버튼 파랑 / 위험한 동작은 빨강 #E5484D, 보조 회색).
//   · 바깥 누르기·Esc = 취소. 열리면 주 버튼에 포커스, 닫히면 연 버튼으로 포커스 복귀.
//   쓰는 법: const [dialog, ask] = useConfirm();  …  if (await ask({...})) {…};  JSX 에 {dialog}.
//   ApplicantUi 에서 다시 내보냅니다(지원자 화면 공용 부품은 ApplicantUi 에서 가져다 씀).
// =====================================================================

export type ConfirmOptions = {
  title: string;
  body?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  // 버리기·지우기처럼 되돌리기 어려운 동작 — 주 버튼 빨강.
  danger?: boolean;
};

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel = "취소",
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmOptions & { open: boolean; onConfirm: () => void; onCancel: () => void }) {
  const titleId = useId();
  const bodyId = useId();
  const primaryRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    primaryRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
        return;
      }
      // 창 안에서만 Tab 이 돌게.
      if (e.key === "Tab" && panelRef.current) {
        const items = [...panelRef.current.querySelectorAll<HTMLElement>("button, a[href], input, [tabindex]:not([tabindex='-1'])")];
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onCancel]);

  if (!open || typeof document === "undefined") return null;
  // body 로 포털 — 상단바(backdrop-blur) 같은 조상이 fixed 의 기준이 되지 않게.
  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 lg:items-center"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={body ? bodyId : undefined}
        className="w-full max-w-[640px] rounded-t-[20px] bg-white px-6 pb-[max(20px,env(safe-area-inset-bottom))] pt-7 shadow-[0_-8px_32px_rgba(0,0,0,0.12)] lg:w-[440px] lg:max-w-[440px] lg:rounded-[20px] lg:pb-6 lg:shadow-[0_16px_48px_rgba(0,0,0,0.18)]"
      >
        <h2 id={titleId} className="break-keep text-[19px] font-bold leading-[1.45] text-[#191F28]">
          {title}
        </h2>
        {body && (
          <div id={bodyId} className="mt-2.5 break-keep text-[15px] leading-[1.6] text-[#4E5968]">
            {body}
          </div>
        )}
        <div className="mt-6 flex gap-2">
          <button
            ref={primaryRef}
            type="button"
            onClick={onConfirm}
            className={`inline-flex h-14 flex-1 items-center justify-center rounded-2xl px-4 text-[17px] font-bold text-white transition active:scale-[0.99] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${
              danger ? "bg-[#E5484D] focus-visible:outline-[#E5484D]" : "bg-[#1B64DA] focus-visible:outline-[#1B64DA]"
            }`}
          >
            {confirmLabel}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex h-14 flex-1 items-center justify-center rounded-2xl bg-[#F2F4F6] px-4 text-base font-bold text-[#333D4B] transition active:scale-[0.99] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8B95A1]"
          >
            {cancelLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// 확인 창을 약속(Promise)으로 — true = 주 버튼, false = 취소·바깥·Esc.
export function useConfirm(): [ReactNode, (o: ConfirmOptions) => Promise<boolean>] {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const resolverRef = useRef<((v: boolean) => void) | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const close = useCallback((v: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setOpts(null);
    const el = returnFocusRef.current;
    returnFocusRef.current = null;
    // 창이 사라진 뒤 원래 버튼으로.
    setTimeout(() => {
      if (el && el.isConnected) el.focus();
    }, 0);
    resolve?.(v);
  }, []);
  const onCancel = useCallback(() => close(false), [close]);
  const onConfirm = useCallback(() => close(true), [close]);

  const ask = useCallback((o: ConfirmOptions) => {
    // 이미 떠 있던 창은 취소로 닫음.
    resolverRef.current?.(false);
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpts(o);
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
    });
  }, []);

  const el = (
    <ConfirmDialog
      open={!!opts}
      title={opts?.title ?? ""}
      body={opts?.body}
      confirmLabel={opts?.confirmLabel ?? "확인"}
      cancelLabel={opts?.cancelLabel}
      danger={opts?.danger}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
  return [el, ask];
}

// ---------------------------------------------------------------------
// 토스트 — 화면 아래 잠깐 뜨는 안내·오류(alert 대신). 4초 뒤 사라짐, 눌러도 닫힘.
//   const [toast, showToast] = useToast();  showToast("…", "error");  JSX 에 {toast}.
// ---------------------------------------------------------------------
export function useToast(): [ReactNode, (text: string, tone?: "info" | "error") => void] {
  const [msg, setMsg] = useState<{ text: string; tone: "info" | "error"; key: number } | null>(null);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 4000);
    return () => clearTimeout(t);
  }, [msg]);
  const show = useCallback((text: string, tone: "info" | "error" = "info") => {
    setMsg({ text, tone, key: Date.now() });
  }, []);
  const el = msg && typeof document !== "undefined" ? createPortal(
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(96px+env(safe-area-inset-bottom))] z-[70] flex justify-center px-5 lg:bottom-10">
      <button
        key={msg.key}
        type="button"
        role={msg.tone === "error" ? "alert" : "status"}
        onClick={() => setMsg(null)}
        className={`pointer-events-auto max-w-[440px] rounded-2xl px-5 py-3.5 text-left text-[15px] font-medium leading-[1.5] text-white shadow-[0_8px_24px_rgba(0,0,0,0.18)] ${
          msg.tone === "error" ? "bg-[#D22030]" : "bg-[#191F28]"
        }`}
      >
        {msg.text}
      </button>
    </div>,
    document.body
  ) : null;
  return [el, show];
}
