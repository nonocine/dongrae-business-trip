"use client";

import { useEffect, useRef, useState } from "react";
import {
  logoutApplicant,
  signMyApplicationFile,
  type MyApplicationFile,
} from "./apply/actions";
import { Icon, useConfirm, useToast } from "./ApplicantUi";

// =====================================================================
// 지원자 화면 — 로그인 표시·로그아웃, 내가 올린 파일 [보기]/[내려받기] (2026-12)
// =====================================================================

// ---------------------------------------------------------------------
// "홍길동님으로 로그인됨 · [로그아웃]"
//   · PC(1024px 이상): 상단바 오른쪽에 그대로 한 줄.
//   · 휴대폰·태블릿: 상단바 오른쪽 사람 아이콘 → 누르면 작은 메뉴 안에.
//   beforeLogout 이 있으면(지원서 작성) 먼저 저장하고, 저장에 실패하면 로그아웃하지 않습니다.
// ---------------------------------------------------------------------
export function AccountMenu({
  slug,
  name,
  beforeLogout,
}: {
  slug: string;
  name: string;
  beforeLogout?: () => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDialog, ask] = useConfirm();
  const [toast, showToast] = useToast();
  const boxRef = useRef<HTMLDivElement>(null);
  const who = `${name.trim() || "지원자"}님으로 로그인됨`;

  useEffect(() => {
    if (!open) return;
    function onDown(e: PointerEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function logout() {
    if (busy) return;
    setOpen(false);
    const go = await ask({
      title: "로그아웃할까요?",
      body: beforeLogout
        ? "쓰던 내용을 저장한 뒤 로그아웃해요. 같은 카카오 계정으로 다시 들어오면 이어서 쓸 수 있어요."
        : "같은 카카오 계정으로 다시 들어오면 지원서를 다시 볼 수 있어요.",
      confirmLabel: "로그아웃",
      cancelLabel: "취소",
    });
    if (!go) return;
    setBusy(true);
    try {
      if (beforeLogout && !(await beforeLogout())) {
        showToast("저장하지 못해 로그아웃을 멈췄어요. 저장 안내를 확인해 주세요.", "error");
        setBusy(false);
        return;
      }
      const r = await logoutApplicant(slug);
      window.location.href = r.href;
    } catch {
      showToast("로그아웃하지 못했어요. 다시 눌러 주세요.", "error");
      setBusy(false);
    }
  }

  const logoutBtn = (cls: string) => (
    <button type="button" onClick={() => void logout()} disabled={busy} className={cls}>
      {busy ? "로그아웃 중…" : "로그아웃"}
    </button>
  );

  return (
    <div ref={boxRef} className="relative flex items-center">
      {/* PC — 오른쪽 위 한 줄 */}
      <span className="hidden items-center gap-1.5 whitespace-nowrap text-[13px] text-[#6B7684] lg:flex">
        <span>{who}</span>
        <span aria-hidden="true">·</span>
        {logoutBtn("font-bold text-[#4E5968] underline underline-offset-4 disabled:opacity-60")}
      </span>
      {/* 휴대폰·태블릿 — 메뉴 */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="로그인 정보"
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex h-11 w-11 items-center justify-center rounded-full text-[#4E5968] active:bg-[#F2F4F6] lg:hidden"
      >
        <Icon name="user" size={22} />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-12 z-40 w-[220px] rounded-2xl bg-white p-4 shadow-[0_8px_32px_rgba(0,0,0,0.14)] lg:hidden"
        >
          <p className="break-keep text-sm font-medium text-[#191F28]">{who}</p>
          <p className="mt-1 text-xs leading-[1.5] text-[#6B7684]">공용 컴퓨터라면 다 쓴 뒤 로그아웃해 주세요.</p>
          {logoutBtn(
            "mt-3 inline-flex h-10 w-full items-center justify-center rounded-xl bg-[#F2F4F6] text-sm font-bold text-[#333D4B] disabled:opacity-60"
          )}
        </div>
      )}
      {confirmDialog}
      {toast}
    </div>
  );
}

// ---------------------------------------------------------------------
// 파일 하나의 [보기] / [내려받기] — 서버가 본인·이 공고 지원서인지 확인하고 10분 링크를 줍니다.
//   보기는 새 창(창을 먼저 열어 두고 주소를 넣어 팝업 차단을 피함), 내려받기는 이 창에서 받기.
// ---------------------------------------------------------------------
export function FileActions({
  slug,
  slot,
  version,
  label,
  size = "md",
}: {
  slug: string;
  slot: string;
  version: "submitted" | "current";
  label: string;
  size?: "sm" | "md";
}) {
  const [busy, setBusy] = useState<"view" | "download" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function go(mode: "view" | "download") {
    if (busy) return;
    setBusy(mode);
    setError(null);
    const win = mode === "view" ? window.open("", "_blank") : null;
    try {
      const r = await signMyApplicationFile(slug, slot, version, mode);
      if (!r.ok) {
        win?.close();
        setError(r.message);
        return;
      }
      if (mode === "view") {
        if (win) {
          win.opener = null;
          win.location.href = r.url;
        } else {
          window.location.href = r.url;
        }
      } else {
        window.location.href = r.url;
      }
    } catch {
      win?.close();
      setError("파일을 열지 못했어요. 다시 눌러 주세요.");
    } finally {
      setBusy(null);
    }
  }

  const btn =
    size === "sm"
      ? "inline-flex h-8 items-center gap-1 rounded-lg bg-white px-2.5 text-[13px] font-bold text-[#4E5968] disabled:opacity-60"
      : "inline-flex h-10 items-center gap-1 rounded-xl bg-white px-3 text-sm font-bold text-[#4E5968] disabled:opacity-60";
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <span className="inline-flex gap-1.5">
        <button type="button" onClick={() => void go("view")} disabled={!!busy} className={btn} aria-label={`${label} 보기`}>
          {busy === "view" ? "여는 중…" : "보기"}
        </button>
        <button
          type="button"
          onClick={() => void go("download")}
          disabled={!!busy}
          className={btn}
          aria-label={`${label} 내려받기`}
        >
          <Icon name="download" size={size === "sm" ? 14 : 16} />
          {busy === "download" ? "받는 중…" : "내려받기"}
        </button>
      </span>
      {error && (
        <span role="alert" className="text-xs font-medium text-[#D22030]">
          {error}
        </span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------
// 내 지원서 화면 — "내가 올린 파일" 카드.
//   수정 중이면 칸마다 '마지막 제출본'과 '수정 중'을 나눠 보여 줍니다(같은 파일이면 한 줄).
// ---------------------------------------------------------------------
export function MyFilesCard({
  slug,
  files,
  editing,
}: {
  slug: string;
  files: MyApplicationFile[];
  editing: boolean;
}) {
  if (files.length === 0) return null;
  return (
    <section aria-label="내가 올린 파일" className="flex flex-col gap-3">
      <div>
        <h2 className="text-lg font-bold">내가 올린 파일</h2>
        <p className="mt-1 text-[13px] text-[#6B7684]">
          {editing
            ? "수정 중에는 마지막으로 낸 파일과 지금 고치는 파일을 나눠 보여 드려요."
            : "낸 사진·서류를 다시 보거나 내려받을 수 있어요."}
        </p>
      </div>
      <ul className="flex flex-col gap-2">
        {files.map((f) => (
          <li key={f.slot} className="rounded-[20px] bg-[#F9FAFB] px-5 py-4">
            <p className="text-[15px] font-bold">{f.label}</p>
            <div className="mt-2 flex flex-col gap-2">
              {f.hasSubmitted && (
                <FileLine
                  tag={editing ? (f.same ? "제출본 · 수정 중에도 그대로" : "마지막 제출본") : "제출본"}
                  tone="green"
                >
                  <FileActions slug={slug} slot={f.slot} version="submitted" label={`${f.label}(제출본)`} size="sm" />
                </FileLine>
              )}
              {editing && f.hasCurrent && !f.same && (
                <FileLine tag="수정 중 (아직 안 냄)" tone="orange">
                  <FileActions slug={slug} slot={f.slot} version="current" label={`${f.label}(수정 중)`} size="sm" />
                </FileLine>
              )}
              {editing && f.hasSubmitted && !f.hasCurrent && (
                <p className="text-[13px] text-[#8A4B00]">수정 중 지원서에서는 지웠어요.</p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function FileLine({ tag, tone, children }: { tag: string; tone: "green" | "orange"; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span
        className={`rounded-md px-2 py-0.5 text-xs font-bold ${
          tone === "green" ? "bg-[#E7F7EE] text-[#12A150]" : "bg-[#FFF3E0] text-[#C25E00]"
        }`}
      >
        {tag}
      </span>
      {children}
    </div>
  );
}
