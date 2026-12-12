"use client";

// 상단 돋보기 검색 — 메뉴 이름·설명 + '관리 동작' 바로가기(lib/menuSearch).
//   * 검색 대상(entries)은 서버(Header)가 권한으로 걸러 내려줍니다 — 여기서는 맞추기만.
//   * 한글 초성(ㄱㄱㅂㅁ → 기관방문)·여러 낱말 지원. ↑↓ 로 고르고 Enter, Esc 로 닫기.
//   * 단축키: Ctrl+K(⌘K) 또는 '/'(입력 칸 밖에서).

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { searchEntries, type SearchEntry } from "@/lib/menuSearch";

const EXAMPLES = ["기관방문 과거 자료", "ERP 동기화", "급여대장 출력 순서", "ㅇㅊ ㅊㅈ"];

// 다른 곳(사이드바 맨 위 검색칸)에서 이 검색 창을 엽니다 — 창은 헤더에 하나만 둡니다.
const OPEN_EVENT = "app-search:open";
export function openAppSearch() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

export default function HeaderSearch({ entries }: { entries: SearchEntry[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const results = useMemo(() => searchEntries(entries, q, 12), [entries, q]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(true);
      } else if (e.key === "/" && !typing && !open) {
        e.preventDefault();
        setOpen(true);
      }
    }
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, [open]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  function close() {
    setOpen(false);
    setQ("");
    setSel(0);
  }

  function go(e: SearchEntry) {
    close();
    router.push(e.href);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="메뉴·기능 검색"
        title="메뉴·기능 검색 (Ctrl+K)"
        // 2026-12 — 아이콘 버튼 대신 눈에 띄는 넓은 검색칸 모양(누르면 검색 창이 열립니다).
        className="flex h-10 w-full items-center gap-2 rounded-full border border-navy/30 bg-surface px-4 text-left text-sm text-ink-muted shadow-sm transition hover:border-navy hover:bg-navy-soft/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy"
      >
        <svg aria-hidden viewBox="0 0 20 20" className="h-4 w-4 shrink-0 text-navy" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="8.5" cy="8.5" r="5.5" />
          <path d="m13 13 4 4" strokeLinecap="round" />
        </svg>
        <span className="min-w-0 flex-1 truncate">
          기능 찾기<span className="hidden sm:inline"> — 메뉴 이름·하려는 일로 검색</span> (초성도 됩니다)
        </span>
        <kbd className="hidden shrink-0 rounded border border-line bg-card px-1.5 text-[10px] text-ink-hint md:inline">Ctrl K</kbd>
      </button>

      {/* 창은 <body> 로 띄웁니다 — 상단 바의 유리 효과(backdrop-filter)가 fixed 자식을 가두지 않게. */}
      {open && createPortal(
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-4 pt-16 sm:pt-24" onClick={close}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="메뉴·기능 검색"
            className="w-full max-w-lg overflow-hidden rounded-xl border border-line bg-card shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 border-b border-line px-3">
              <svg aria-hidden viewBox="0 0 20 20" className="h-4 w-4 shrink-0 text-ink-hint" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="8.5" cy="8.5" r="5.5" />
                <path d="m13 13 4 4" strokeLinecap="round" />
              </svg>
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setSel(0);
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return; // 한글 조합 중 Enter·화살표는 무시
                  if (e.key === "Escape") close();
                  else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setSel((s) => Math.min(s + 1, Math.max(results.length - 1, 0)));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setSel((s) => Math.max(s - 1, 0));
                  } else if (e.key === "Enter" && results[sel]) {
                    e.preventDefault();
                    go(results[sel]);
                  }
                }}
                placeholder="메뉴·기능 찾기 (초성도 됩니다: ㄱㄱㅂㅁ)"
                aria-label="검색어"
                role="combobox"
                aria-expanded={results.length > 0}
                aria-controls="header-search-results"
                aria-activedescendant={results[sel] ? `hs-${results[sel].key}` : undefined}
                className="h-12 w-full bg-transparent text-sm text-ink placeholder:text-ink-hint focus:outline-none"
              />
              <button type="button" onClick={close} className="shrink-0 rounded px-1.5 text-xs text-ink-hint hover:bg-surface" aria-label="검색 닫기">
                Esc
              </button>
            </div>

            <div className="max-h-[60vh] overflow-y-auto">
              {q.trim() === "" ? (
                <div className="px-4 py-4 text-xs text-ink-muted">
                  <p className="mb-2">메뉴 이름뿐 아니라 화면 안의 관리 동작도 찾습니다. 내 권한으로 쓸 수 있는 것만 나옵니다.</p>
                  <div className="flex flex-wrap gap-1.5">
                    {EXAMPLES.map((ex) => (
                      <button
                        key={ex}
                        type="button"
                        onClick={() => {
                          setQ(ex);
                          setSel(0);
                          inputRef.current?.focus();
                        }}
                        className="rounded-full border border-line px-2.5 py-1 text-ink-body hover:border-navy"
                      >
                        {ex}
                      </button>
                    ))}
                  </div>
                </div>
              ) : results.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-ink-hint">맞는 메뉴·기능이 없습니다.</p>
              ) : (
                <ul id="header-search-results" role="listbox" className="py-1">
                  {results.map((e, i) => (
                    <li key={e.key} id={`hs-${e.key}`} role="option" aria-selected={i === sel}>
                      <button
                        type="button"
                        onMouseEnter={() => setSel(i)}
                        onClick={() => go(e)}
                        className={`flex w-full items-start gap-2.5 px-4 py-2 text-left ${i === sel ? "bg-navy-soft" : ""}`}
                      >
                        <span aria-hidden className="mt-0.5 shrink-0 text-base">
                          {e.icon}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-ink">{e.label}</span>
                          <span className="block truncate text-[11px] text-ink-muted">{e.desc}</span>
                        </span>
                        <span
                          className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10px] ${
                            e.kind === "action" ? "bg-warning/15 text-ink-body" : "bg-surface text-ink-hint"
                          }`}
                        >
                          {e.where}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
