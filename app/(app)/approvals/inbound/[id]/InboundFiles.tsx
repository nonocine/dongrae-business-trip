"use client";

// 원문(첨부) — PDF는 [보기]로 새 창에서 바로, 나머지는 [받기].
import { useState } from "react";
import { cardCls, noticeError } from "@/lib/ui";
import { fileUrlAction } from "../actions";

type F = { path: string; name: string; size: number };

function sizeLabel(n: number): string {
  if (!n) return "";
  return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`;
}

export default function InboundFiles({ docId, files }: { docId: string; files: F[] }) {
  const [err, setErr] = useState<string | null>(null);
  async function open(f: F, inline: boolean) {
    setErr(null);
    const w = inline ? window.open("", "_blank") : null;
    const r = await fileUrlAction(docId, f.path, inline);
    if (!r.ok) {
      w?.close();
      setErr(r.message);
      return;
    }
    if (w) w.location.href = r.url;
    else window.location.href = r.url;
  }
  return (
    <section className={`${cardCls} space-y-2`}>
      <p className="text-xs font-bold text-ink-muted">원문 · 붙임 {files.length}개</p>
      {files.length === 0 ? (
        <p className="text-sm text-ink-muted">첨부가 없습니다. 메일 본문을 확인하세요.</p>
      ) : (
        <ul className="divide-y divide-line">
          {files.map((f) => {
            const pdf = /\.pdf$/i.test(f.name);
            return (
              <li key={f.path} className="flex items-center gap-2 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                <span className="text-xs text-ink-hint">{sizeLabel(f.size)}</span>
                {pdf && (
                  <button type="button" className="text-navy hover:underline" onClick={() => open(f, true)}>
                    보기
                  </button>
                )}
                <button type="button" className="text-navy hover:underline" onClick={() => open(f, false)}>
                  받기
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {err && <p className={noticeError}>{err}</p>}
    </section>
  );
}
