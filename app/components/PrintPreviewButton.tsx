"use client";

// 시스템 안 인쇄 미리보기 — 누르면 A4 양식이 화면 안 창으로 열리고, 거기서 바로 인쇄·PDF 저장.
import { useRef, useState } from "react";

export default function PrintPreviewButton({ href, label = "🖨 미리보기·인쇄", className }: { href: string; label?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  return (
    <>
      <button type="button" className={className ?? "rounded-lg border border-line bg-card px-3 py-2 text-sm text-ink-body hover:bg-surface"} onClick={() => setOpen(true)}>
        {label}
      </button>
      {open && (
        <div className="fixed inset-0 z-[80] flex flex-col bg-black/50 p-3 md:p-6" role="dialog" aria-modal="true" onClick={() => setOpen(false)}>
          <div className="mx-auto flex h-full w-full max-w-[920px] flex-col overflow-hidden rounded-xl bg-[#e5e7eb] shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 border-b border-line bg-card px-4 py-2">
              <span className="text-sm font-semibold text-ink">인쇄 미리보기 · A4 한 장에 1건</span>
              <div className="flex gap-2">
                <button type="button" className="rounded-lg bg-navy px-3 py-1.5 text-sm font-semibold text-white" onClick={() => frame.current?.contentWindow?.print()}>
                  인쇄 · PDF 저장
                </button>
                <a href={href} target="_blank" rel="noreferrer" className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink-body hover:bg-surface">
                  새 창
                </a>
                <button type="button" className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink-body hover:bg-surface" onClick={() => setOpen(false)}>
                  닫기
                </button>
              </div>
            </div>
            <iframe ref={frame} src={`${href}${href.includes("?") ? "&" : "?"}embed=1`} title="인쇄 미리보기" className="h-full w-full flex-1 border-0" />
          </div>
        </div>
      )}
    </>
  );
}
