"use client";

// 기관방문 신청자 연락처 — 기본은 가림값, [보기]를 누르면 서버가 권한 확인·열람 기록 뒤 전체 값.
//   30초 뒤 다시 가립니다.
import { useEffect, useState, useTransition } from "react";
import { revealInstitutionApplicantTel } from "@/app/(app)/institution-visits/actions";

export default function ApplicantTelReveal({ visitId, mask }: { visitId: number; mask: string | null }) {
  const [tel, setTel] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (!tel) return;
    const t = setTimeout(() => setTel(null), 30000);
    return () => clearTimeout(t);
  }, [tel]);

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="font-mono">{tel ?? mask ?? "-"}</span>
      {tel ? (
        <button type="button" onClick={() => setTel(null)} className="rounded-md border border-line px-2 py-0.5 text-xs text-ink-muted hover:bg-surface">
          가리기
        </button>
      ) : (
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            setErr(null);
            start(async () => {
              const r = await revealInstitutionApplicantTel(visitId);
              if (r.ok) setTel(r.tel);
              else setErr(r.message);
            });
          }}
          className="rounded-md border border-navy px-2 py-0.5 text-xs font-semibold text-navy hover:bg-navy-soft disabled:opacity-50"
        >
          {pending ? "확인 중…" : "보기"}
        </button>
      )}
      {tel && <span className="text-[11px] text-ink-hint">열람이 기록되었습니다 · 30초 뒤 가려집니다</span>}
      {err && <span className="text-xs text-stamp">{err}</span>}
    </span>
  );
}
