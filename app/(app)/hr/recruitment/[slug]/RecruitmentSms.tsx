"use client";

// =====================================================================
// 채용 문자 화면 부품 (2026-12)
//   · BulkSmsButton       심사 화면 [문자 보내기] — 대상·서식 → 미리보기(받는 사람 수·실제 문구) → 발송
//   · JudgeLoginSmsButton 위원 배정 화면 [로그인 안내 문자]
//   · SmsHistoryCard      지원자 상세의 문자 이력
//   발송은 관장·부장(M0)만, 확인창 한 번. 서버가 받는 사람·문구를 다시 계산합니다.
// =====================================================================

import { useState, useTransition } from "react";
import { cardCls, btnPrimary, btnSecondary, noticeError, noticeSuccess, noticeWarning } from "@/lib/ui";
import { fmtKstDateTime } from "@/lib/datetime";
import { BULK_SMS_TEMPLATES, SMS_TARGETS, type SmsTarget, type BulkSmsTemplate } from "@/lib/recruitmentSms";
import {
  previewRecruitmentSms,
  sendRecruitmentSmsBulk,
  previewJudgeLoginSms,
  sendJudgeLoginSms,
  type SmsPreview,
  type SmsSendResult,
  type RecruitmentSmsLogEntry,
} from "./smsActions";

type ApplicantOption = { id: string; name: string; statusLabel: string };

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-card p-4 shadow-xl sm:max-w-2xl sm:rounded-2xl sm:p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-base font-bold text-ink">{title}</h3>
          <button type="button" onClick={onClose} className={btnSecondary}>
            닫기
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function PreviewList({ preview }: { preview: SmsPreview }) {
  return (
    <div className="mt-3 space-y-2">
      <p className="text-sm text-ink">
        보낼 사람 <b className="text-brand-blue">{preview.sendable}명</b>
        {preview.skipped > 0 && <span className="text-ink-muted"> · 건너뜀 {preview.skipped}명</span>}
        {preview.duplicates > 0 && (
          <span className="text-stamp"> · 이미 같은 문자를 받은 사람 {preview.duplicates}명</span>
        )}
      </p>
      <ul className="max-h-[45vh] space-y-1.5 overflow-y-auto rounded-lg border border-line bg-surface p-2">
        {preview.rows.length === 0 && <li className="p-2 text-xs text-ink-muted">해당하는 사람이 없습니다.</li>}
        {preview.rows.map((r) => (
          <li key={r.key} className="rounded-md bg-card p-2 text-xs">
            <p className="font-semibold text-ink">
              {r.name || "(이름 없음)"}
              {r.skip && <span className="ml-1.5 font-normal text-stamp">건너뜀 — {r.skip}</span>}
              {!r.skip && r.alreadySent && (
                <span className="ml-1.5 font-normal text-stamp">⚠️ 이미 같은 서식을 받음</span>
              )}
            </p>
            {r.text && <p className="mt-1 whitespace-pre-wrap text-ink-body">{r.text}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ResultView({ result }: { result: SmsSendResult }) {
  return (
    <div className="mt-3 space-y-2 text-sm">
      <p className={noticeSuccess}>보냄 {result.sent}명</p>
      {result.failed.length > 0 && (
        <div className={noticeError}>
          실패 {result.failed.length}명 — {result.failed.map((f) => `${f.name}(${f.error})`).join(", ")}
        </div>
      )}
      {result.skipped.length > 0 && (
        <div className={noticeWarning}>
          건너뜀 {result.skipped.length}명 — {result.skipped.map((s) => `${s.name}(${s.reason})`).join(", ")}
        </div>
      )}
    </div>
  );
}

export function BulkSmsButton({
  slug,
  canSend,
  applicants,
}: {
  slug: string;
  canSend: boolean;
  applicants: ApplicantOption[];
}) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<SmsTarget>("screening_passed");
  const [template, setTemplate] = useState<BulkSmsTemplate>("screening_result");
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState<SmsPreview | null>(null);
  const [includeDup, setIncludeDup] = useState(false);
  const [result, setResult] = useState<SmsSendResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const reset = () => {
    setPreview(null);
    setResult(null);
    setError(null);
    setIncludeDup(false);
  };
  const args = () => ({ slug, target, template, selectedIds: selected });

  function runPreview() {
    reset();
    startTransition(async () => {
      const r = await previewRecruitmentSms(args());
      if (r.ok) setPreview(r.preview);
      else setError(r.message);
    });
  }

  function runSend() {
    if (!preview) return;
    const count = preview.sendable - (includeDup ? 0 : preview.duplicates);
    if (count <= 0) {
      setError("보낼 사람이 없습니다.");
      return;
    }
    if (!confirm(`${count}명에게 문자를 보냅니다. 보낸 문자는 취소할 수 없습니다. 보낼까요?`)) return;
    setError(null);
    startTransition(async () => {
      const r = await sendRecruitmentSmsBulk({ ...args(), includeDuplicates: includeDup });
      if (r.ok) {
        setResult(r.result);
        setPreview(null);
      } else setError(r.message);
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          reset();
          setOpen(true);
        }}
        className="inline-flex items-center gap-1 rounded-lg border border-brand-blue bg-card px-3 py-1.5 text-xs font-semibold text-brand-blue hover:bg-brand-blue-soft"
      >
        📱 문자 보내기
      </button>
      {open && (
        <Modal title="지원자 문자 보내기" onClose={() => setOpen(false)}>
          <div className="space-y-3">
            <fieldset>
              <legend className="text-xs font-bold text-navy">대상</legend>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {SMS_TARGETS.map((t) => (
                  <label
                    key={t.key}
                    className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
                      target === t.key ? "border-brand-blue bg-brand-blue text-white" : "border-line bg-card text-ink-body"
                    }`}
                  >
                    <input
                      type="radio"
                      name="sms-target"
                      className="sr-only"
                      checked={target === t.key}
                      onChange={() => {
                        setTarget(t.key);
                        reset();
                      }}
                    />
                    {t.label}
                  </label>
                ))}
              </div>
              {target === "selected" && (
                <ul className="mt-2 grid max-h-48 grid-cols-1 gap-1 overflow-y-auto rounded-lg border border-line bg-surface p-2 sm:grid-cols-2">
                  {applicants.map((a) => (
                    <li key={a.id}>
                      <label className="flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={selected.includes(a.id)}
                          onChange={(e) => {
                            setSelected((s) => (e.target.checked ? [...s, a.id] : s.filter((x) => x !== a.id)));
                            reset();
                          }}
                        />
                        <span className="font-semibold text-ink">{a.name}</span>
                        <span className="text-ink-muted">{a.statusLabel}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </fieldset>

            <fieldset>
              <legend className="text-xs font-bold text-navy">문구 서식</legend>
              <div className="mt-1 space-y-1">
                {BULK_SMS_TEMPLATES.map((t) => (
                  <label key={t.key} className="flex cursor-pointer items-start gap-2 text-sm">
                    <input
                      type="radio"
                      name="sms-template"
                      className="mt-1"
                      checked={template === t.key}
                      onChange={() => {
                        setTemplate(t.key);
                        reset();
                      }}
                    />
                    <span>
                      <b>{t.label}</b> <span className="text-xs text-ink-muted">— {t.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={runPreview} disabled={pending} className={btnSecondary}>
                {pending && !preview ? "확인 중…" : "미리보기"}
              </button>
            </div>

            {preview && <PreviewList preview={preview} />}
            {preview && preview.duplicates > 0 && (
              <label className="flex items-center gap-2 text-xs text-stamp">
                <input type="checkbox" checked={includeDup} onChange={(e) => setIncludeDup(e.target.checked)} />
                이미 같은 문자를 받은 {preview.duplicates}명에게도 다시 보내기
              </label>
            )}
            {preview &&
              (canSend ? (
                <button type="button" onClick={runSend} disabled={pending} className={btnPrimary}>
                  {pending ? "보내는 중…" : "발송"}
                </button>
              ) : (
                <p className="text-xs text-ink-muted">문자 발송은 관장·부장만 할 수 있습니다.</p>
              ))}
            {result && <ResultView result={result} />}
            {error && <p className={noticeError}>{error}</p>}
          </div>
        </Modal>
      )}
    </>
  );
}

export function JudgeLoginSmsButton({ slug, canSend }: { slug: string; canSend: boolean }) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<SmsPreview | null>(null);
  const [result, setResult] = useState<SmsSendResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function openAndPreview() {
    setOpen(true);
    setPreview(null);
    setResult(null);
    setError(null);
    startTransition(async () => {
      const r = await previewJudgeLoginSms(slug);
      if (r.ok) setPreview(r.preview);
      else setError(r.message);
    });
  }

  function runSend() {
    if (!preview || preview.sendable === 0) return;
    if (!confirm(`외부위원 ${preview.sendable}명에게 로그인 안내 문자를 보냅니다. 보낼까요?`)) return;
    startTransition(async () => {
      const r = await sendJudgeLoginSms(slug);
      if (r.ok) {
        setResult(r.result);
        setPreview(null);
      } else setError(r.message);
    });
  }

  return (
    <>
      <button type="button" onClick={openAndPreview} className={btnSecondary}>
        📱 로그인 안내 문자
      </button>
      {open && (
        <Modal title="심사위원 로그인 안내 문자" onClose={() => setOpen(false)}>
          <p className="text-xs text-ink-muted">
            이 공고에 배정된 외부위원의 휴대폰으로 로그인 주소를 보냅니다(내부위원은 직원 로그인으로 들어오므로 제외).
          </p>
          {pending && !preview && !result && <p className="mt-3 text-sm text-ink-muted">확인 중…</p>}
          {preview && <PreviewList preview={preview} />}
          {preview &&
            (canSend ? (
              <button
                type="button"
                onClick={runSend}
                disabled={pending || preview.sendable === 0}
                className={`${btnPrimary} mt-3`}
              >
                {pending ? "보내는 중…" : "발송"}
              </button>
            ) : (
              <p className="mt-3 text-xs text-ink-muted">문자 발송은 관장·부장만 할 수 있습니다.</p>
            ))}
          {result && <ResultView result={result} />}
          {error && <p className={`mt-3 ${noticeError}`}>{error}</p>}
        </Modal>
      )}
    </>
  );
}

export function SmsHistoryCard({ logs }: { logs: RecruitmentSmsLogEntry[] }) {
  return (
    <section className={cardCls}>
      <h3 className="text-sm font-semibold text-ink">문자 이력</h3>
      {logs.length === 0 ? (
        <p className="mt-1 text-xs text-ink-hint">보낸 문자가 없습니다.</p>
      ) : (
        <ol className="mt-2 space-y-1.5 text-xs">
          {logs.map((l) => (
            <li key={l.id} className="border-b border-line pb-1.5 last:border-0">
              <p className="text-ink-body">
                <span className="font-semibold text-ink">{l.template_label}</span>
                {l.ok ? (
                  <span className="ml-1 text-brand-green">보냄</span>
                ) : (
                  <span className="ml-1 text-stamp">실패{l.error ? ` — ${l.error}` : ""}</span>
                )}
              </p>
              <p className="text-[11px] text-ink-hint">
                {fmtKstDateTime(l.created_at)} · {l.sent_by || "—"}
              </p>
              {l.text_body && (
                <details className="mt-0.5">
                  <summary className="cursor-pointer text-[11px] text-ink-muted">문구 보기</summary>
                  <p className="mt-1 whitespace-pre-wrap text-ink-body">{l.text_body}</p>
                </details>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
