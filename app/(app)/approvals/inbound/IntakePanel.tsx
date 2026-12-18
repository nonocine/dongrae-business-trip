"use client";

// 메일에서 접수 실행(관장, 시험 단계) — 기간을 정해 공용 메일함의 공문을 수신공문으로 올린다.
import { useState, useTransition } from "react";
import { btnPrimary, inputCls, labelCls, noticeError, noticeSuccess } from "@/lib/ui";
import { runIntakeAction } from "./actions";
import type { IntakeResult } from "@/lib/inboundMail";

export default function IntakePanel({ defaultFrom, defaultTo }: { defaultFrom: string; defaultTo: string }) {
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(defaultTo);
  const [notify, setNotify] = useState(false);
  const [res, setRes] = useState<IntakeResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <section className="rounded-lg border border-navy/30 bg-navy-soft/40 p-4">
      <p className="text-sm font-bold text-navy">메일에서 접수 실행 (관장 · 시험 단계)</p>
      <p className="mt-0.5 text-xs text-ink-muted">
        기간 안의 공용 메일 중 공문(AI 분류 &apos;공문&apos;, 문서24 접수 문서, 관공서 첨부 메일)을 AI가 한 번 더 확인해 수신공문으로 올립니다. 이미 올린 메일은 다시 올리지 않습니다. 한 번에 최대 30건 — 남은 메일이 있으면 한 번 더 누르세요.
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label>
          <span className={labelCls}>시작</span>
          <input type="date" className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          <span className={labelCls}>끝</span>
          <input type="date" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="flex items-center gap-1.5 pb-2 text-sm">
          <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
          담당자에게 슬랙 알림 보내기
        </label>
        <button
          type="button"
          className={btnPrimary}
          disabled={pending}
          onClick={() => {
            setErr(null);
            setRes(null);
            start(async () => {
              const r = await runIntakeAction({ from, to, notify });
              if (r.ok) setRes(r);
              else setErr(r.message);
            });
          }}
        >
          {pending ? "접수하는 중… (1~3분)" : "접수 실행"}
        </button>
      </div>
      {err && <p className={`${noticeError} mt-3`}>{err}</p>}
      {res && (
        <div className={`${noticeSuccess} mt-3 space-y-1`}>
          <p>
            확인 {res.scanned}건 → 접수 <b>{res.registered.length}</b>건 · 공문 아님 {res.skipped.length}건
            {res.errors.length ? ` · 실패 ${res.errors.length}건` : ""}
          </p>
          {res.skipped.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer">공문 아님으로 본 메일</summary>
              <ul className="mt-1 list-disc pl-4">
                {res.skipped.map((s) => (
                  <li key={s.mailId}>
                    {s.subject} — {s.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {res.errors.length > 0 && (
            <ul className="list-disc pl-4 text-xs">
              {res.errors.map((s) => (
                <li key={s.mailId}>
                  {s.subject} — {s.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
