"use client";

// A4 한 장 원칙 — 어떤 양식이든 1건 = A4 1장. 내용이 적어도 다음 건은 반드시 새 장, 내용이 많으면 글씨를 줄여 한 장에 맞춥니다.
//   화면: 회색 바탕 위 실제 A4 크기 흰 종이. 인쇄: 장마다 page-break, 여백은 종이 안쪽에서.
import { useLayoutEffect, useRef, useState } from "react";

export const A4_PRINT_CSS = `
@page { size: A4; margin: 0; }
html, body { background: #e5e7eb; margin: 0; }
.a4-sheet { width: 210mm; height: 297mm; background: #fff; margin: 0 auto 10mm; box-shadow: 0 2px 10px rgba(0,0,0,.15); overflow: hidden; position: relative; }
.a4-sheet-inner { position: absolute; left: 14mm; top: 12mm; width: calc(210mm - 28mm); }
@media print {
  html, body, main { background: #fff !important; margin: 0 !important; padding: 0 !important; }
  .a4-sheet { margin: 0; box-shadow: none; height: 296mm; break-inside: avoid; break-after: page; page-break-after: always; }
  .a4-sheet:last-child { break-after: auto; page-break-after: auto; }
  .no-print { display: none !important; }
}`;

export default function A4Page({ children }: { children: React.ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    // 줄인 만큼 너비를 넓혀 다시 배치한 높이로 확인 — 맞는 가장 큰 배율을 찾습니다(화면 깜빡임 없이 한 번에).
    const fit = () => {
      const pxPerMm = el.parentElement!.parentElement!.clientHeight / 297;
      const avail = (297 - 24) * pxPerMm;
      const base = (210 - 28) * pxPerMm;
      const heightAt = (sc: number) => {
        el.style.zoom = "";
        el.style.transform = "none";
        el.style.height = "auto";
        el.style.width = `${base / sc}px`;
        return el.scrollHeight * sc;
      };
      let best = 1;
      if (heightAt(1) > avail) {
        let lo = 0.45, hi = 1;
        for (let i = 0; i < 12; i++) {
          const mid = (lo + hi) / 2;
          if (heightAt(mid) <= avail) lo = mid;
          else hi = mid;
        }
        best = lo;
      }
      // 재다 바꾼 스타일을 결과 배율로 되돌려 둡니다(React 가 같은 값이면 다시 그리지 않으므로).
      el.style.transform = "";
      el.style.zoom = best < 1 ? String(best) : "";
      el.style.width = best < 1 ? `calc((210mm - 28mm) / ${best})` : "";
      el.style.height = `calc((297mm - 24mm) / ${best})`;
      setScale(best);
    };
    fit();
    document.fonts?.ready.then(fit).catch(() => undefined);
  }, []);
  return (
    <div className="a4-sheet">
      <div className="a4-sheet-inner">
        {/* 높이를 종이 안쪽 전체로 — 양식이 h-full 로 A4 틀을 채웁니다(칸이 늘어나고 끝줄은 바닥에). */}
        <div ref={inner} style={{ zoom: scale < 1 ? scale : undefined, width: scale < 1 ? `calc((210mm - 28mm) / ${scale})` : undefined, height: `calc((297mm - 24mm) / ${scale})` }}>
          {children}
        </div>
      </div>
      {scale < 1 && <span className="no-print absolute right-2 bottom-1 text-[10px] text-stamp">내용이 많아 {Math.round(scale * 100)}%로 줄였습니다</span>}
    </div>
  );
}
