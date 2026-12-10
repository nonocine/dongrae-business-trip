"use client";

// =====================================================================
// 연차 사용촉진 — [종이 수령본 일괄 등록] · [촉구서 보내기](전자 촉구·서명) 창.
//   현황판(LeavePromotionBoard) 머리에서 엽니다. 서버 동작은 promotionActions 의
//   registerPaperReceipts / sendEsignNotices.
// =====================================================================

import { useMemo, useState, useTransition } from "react";
import { registerPaperReceipts, sendEsignNotices } from "@/app/(app)/hr/leave-plans/promotionActions";
import type { NoticeInfo, PromotionBoard, PromotionRow } from "@/lib/leavePromotionServer";
import { ESIGN_PAPER_NEEDED, outsideLegalWindow, type PromotionStage } from "@/lib/leavePromotion";
import { btnPrimary, btnSecondary, noticeError, noticeWarning } from "@/lib/ui";

const fmt = (v: number | null | undefined) => (v == null ? "-" : Number.isInteger(v) ? String(v) : Number(v).toFixed(1));
const md = (ymd: string | null | undefined) => (ymd ? `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}` : "-");
const noticeOf = (r: PromotionRow, stage: PromotionStage) => (stage === 1 ? r.stage1 : r.stage2);

export function esignLabel(n: NoticeInfo | null): string | null {
  if (!n || n.esign === "none") return null;
  if (n.esign === "sent") return `전자서명 대기(${md(n.esignSentAt?.slice(0, 10))} 발송${n.esignReminders.length ? ` · 재알림 ${n.esignReminders.length}회` : ""})`;
  return `전자서명 완료(${md(n.esignSignedAt?.slice(0, 10))})${n.needsPaper ? ` · ${ESIGN_PAPER_NEEDED}` : ""}`;
}

function Shell({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-line bg-card p-5 shadow-lg">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-base font-bold text-ink">{title}</h3>
          <button type="button" className="text-sm text-ink-muted hover:underline" onClick={onClose}>
            닫기
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function StagePick({ stage, onChange }: { stage: PromotionStage; onChange: (s: PromotionStage) => void }) {
  return (
    <div className="flex gap-1">
      {([1, 2] as const).map((s) => (
        <button
          key={s}
          type="button"
          aria-pressed={stage === s}
          onClick={() => onChange(s)}
          className={`rounded-full px-3 py-1 text-xs font-semibold ${stage === s ? "bg-navy text-white" : "border border-line bg-card text-ink-muted"}`}
        >
          {s === 1 ? "1차 사용 촉구" : "2차 사용시기 지정 통보"}
        </button>
      ))}
    </div>
  );
}

// --- 종이 수령본 일괄 등록 -----------------------------------------------------------
export function PaperBulkDialog({
  board,
  onClose,
  onDone,
}: {
  board: PromotionBoard;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const rows = useMemo(() => board.rows.filter((r) => !r.payoutPolicy), [board.rows]);
  const [stage, setStage] = useState<PromotionStage>(1);
  const eligible = (r: PromotionRow, s: PromotionStage) => {
    const n = noticeOf(r, s);
    return !(n && ((n.method === "paper" && n.hasReceipt) || (n.method === "erp" && n.completed)));
  };
  const [picked, setPicked] = useState<Set<string>>(() => new Set(rows.filter((r) => eligible(r, 1) && r.stage1State !== "na").map((r) => r.key)));
  const [sentDate, setSentDate] = useState(`${board.year}-07-01`);
  const [memo, setMemo] = useState("");
  const [mode, setMode] = useState<"bundle" | "each">("bundle");
  const [bundle, setBundle] = useState<File | null>(null);
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const [unused, setUnused] = useState<Record<string, string>>(() =>
    Object.fromEntries(rows.map((r) => [r.key, r.unusedErp == null ? "" : String(r.unusedErp)]))
  );
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const chosen = rows.filter((r) => picked.has(r.key));
  const warnings = chosen
    .map((r) => {
      // 행위만 확인 연도에는 법정 기간 밖 경고·사유 필수를 띄우지 않습니다.
      const w = !board.actOnly && /^\d{4}-\d{2}-\d{2}$/.test(sentDate) ? outsideLegalWindow(sentDate, r.schedule, stage) : null;
      return w ? `${r.name}: ${w}` : null;
    })
    .filter((v): v is string => !!v);

  function changeStage(s: PromotionStage) {
    setStage(s);
    setPicked(new Set(rows.filter((r) => eligible(r, s) && (s === 1 ? r.stage1State : r.stage2State) !== "na").map((r) => r.key)));
    if (s === 2) setSentDate(board.today < `${board.year}-10-31` ? board.today : `${board.year}-10-31`);
  }
  function toggle(key: string) {
    setPicked((cur) => {
      const n = new Set(cur);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  }
  function submit() {
    setErr(null);
    if (!chosen.length) return setErr("대상 직원을 고르세요.");
    if (warnings.length && !memo.trim()) return setErr("촉구일이 법정 기간 밖입니다. 사유 메모를 적어 주세요.");
    if (mode === "bundle" && !bundle) return setErr("스캔 PDF(또는 이미지)를 올리세요.");
    if (mode === "each") {
      const missing = chosen.filter((r) => !files[r.key]).map((r) => r.name);
      if (missing.length) return setErr(`파일이 없는 직원: ${missing.join(", ")}`);
    }
    const fd = new FormData();
    fd.set("year", String(board.year));
    fd.set("stage", String(stage));
    fd.set("sent_date", sentDate);
    fd.set("memo", memo);
    fd.set("mode", mode);
    fd.set(
      "targets",
      JSON.stringify(
        chosen.map((r) => ({ key: r.key, unusedDays: noticeOf(r, stage) ? null : unused[r.key] === "" ? null : Number(unused[r.key]) }))
      )
    );
    if (mode === "bundle" && bundle) fd.set("file", bundle);
    if (mode === "each") for (const r of chosen) if (files[r.key]) fd.set(`file:${r.key}`, files[r.key]!);
    start(async () => {
      const r = await registerPaperReceipts(fd);
      if (!r.ok) return setErr(r.message);
      const parts = [`종이 수령본 ${r.registered.length}명 등록${r.registered.length ? `(${r.registered.join(", ")})` : ""}`];
      if (r.skipped.length) parts.push(`건너뜀: ${r.skipped.map((s) => `${s.name}(${s.reason})`).join(", ")}`);
      if (r.warnings.length) parts.push(`법정 기간 밖 ${r.warnings.length}명 — 사유 메모를 함께 남겼습니다.`);
      onDone(parts.join(" · "));
    });
  }

  return (
    <Shell title="종이 수령본 일괄 등록" onClose={onClose}>
      <p className="mt-1 text-xs text-ink-muted">
        종이로 교부하고 서명받은 촉구서·통보서의 스캔본을 한 번에 올립니다. 통보서가 없는 직원은 새로 만들어 기록하고, 등록하면 &lsquo;확인할 일&rsquo;의 기한 경과에서 빠집니다.
      </p>
      <div className="mt-3 space-y-3">
        <StagePick stage={stage} onChange={changeStage} />
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs text-ink-muted">
            {stage === 1 ? "촉구일(실제 교부일)" : "통보일(실제 교부일)"}
            <input
              type="date"
              value={sentDate}
              max={board.today}
              onChange={(e) => setSentDate(e.target.value)}
              className="mt-0.5 block rounded-md border border-line bg-card px-2 py-1 text-sm text-ink"
            />
          </label>
          <span className="text-[11px] text-ink-hint">
            {board.actOnly ? `${board.year}년은 법정 기한 판정 생략 — 기간 경고 없음 · ` : ""}
            {stage === 1 ? `회계연도 법정 기간 ${board.year}-07-01 ~ ${board.year}-07-10` : `회계연도 2차 기한 ${board.year}-10-31`}
          </span>
        </div>
        {warnings.length > 0 && (
          <div className={noticeWarning}>
            <p className="font-semibold">법정 기간 밖입니다 — 등록은 할 수 있지만 사유를 남겨 주세요.</p>
            <ul className="mt-1 list-disc pl-4 text-xs">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </div>
        )}
        <label className="block text-xs text-ink-muted">
          메모{warnings.length > 0 && <b className="text-stamp"> (사유 필수)</b>}
          <input
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            maxLength={300}
            placeholder={warnings.length ? "예: 7/1 일괄 교부 예정이었으나 7/14 교부" : "선택"}
            className="mt-0.5 block w-full rounded-md border border-line bg-card px-2 py-1 text-sm text-ink"
          />
        </label>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-1">
            <input type="radio" checked={mode === "bundle"} onChange={() => setMode("bundle")} />
            스캔 파일 1개(여러 명 묶음)
          </label>
          <label className="flex items-center gap-1">
            <input type="radio" checked={mode === "each"} onChange={() => setMode("each")} />
            직원별 파일
          </label>
        </div>
        {mode === "bundle" && (
          <input
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            onChange={(e) => setBundle(e.target.files?.[0] ?? null)}
            className="block w-full text-xs"
          />
        )}
        <div className="flex items-center gap-2 text-xs">
          <button type="button" className="text-navy hover:underline" onClick={() => setPicked(new Set(rows.filter((r) => eligible(r, stage)).map((r) => r.key)))}>
            모두 선택
          </button>
          <button type="button" className="text-navy hover:underline" onClick={() => setPicked(new Set())}>
            선택 해제
          </button>
          <span className="ml-auto text-ink-muted">{chosen.length}명 선택</span>
        </div>
        <ul className="divide-y divide-line rounded-md border border-line">
          {rows.map((r) => {
            const n = noticeOf(r, stage);
            const ok = eligible(r, stage);
            return (
              <li key={r.key} className={`flex flex-wrap items-center gap-2 px-2 py-1.5 text-sm ${ok ? "" : "opacity-50"}`}>
                <label className="flex min-w-0 flex-1 items-center gap-2">
                  <input type="checkbox" disabled={!ok} checked={picked.has(r.key)} onChange={() => toggle(r.key)} />
                  <span className="font-medium text-ink">{r.name}</span>
                  {r.track === "first_year" && <span className="text-[10px] text-sky-900">첫해</span>}
                  <span className="truncate text-[11px] text-ink-hint">
                    {!ok ? "이미 완료" : n ? `통보서 있음 · ${fmt(n.unusedDays)}일 박제` : "통보서 없음 → 새로 기록"}
                    {esignLabel(n) ? ` · ${esignLabel(n)}` : ""}
                  </span>
                </label>
                {ok && !n && picked.has(r.key) && (
                  <label className="flex items-center gap-1 text-[11px] text-ink-muted">
                    미사용
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={unused[r.key] ?? ""}
                      onChange={(e) => setUnused((cur) => ({ ...cur, [r.key]: e.target.value }))}
                      className="w-16 rounded border border-line px-1 py-0.5 text-right text-xs"
                      title="종이 촉구서에 적힌 미사용 일수(기본: 현재 ERP 잔여)"
                    />
                    일
                  </label>
                )}
                {ok && mode === "each" && picked.has(r.key) && (
                  <input
                    type="file"
                    accept="application/pdf,image/jpeg,image/png,image/webp"
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      setFiles((cur) => ({ ...cur, [r.key]: f }));
                    }}
                    className="w-full text-[11px] sm:w-56"
                  />
                )}
              </li>
            );
          })}
        </ul>
        {err && <p className={`${noticeError} whitespace-pre-line`}>{err}</p>}
        <div className="flex gap-2">
          <button type="button" className={btnPrimary} disabled={pending || !chosen.length} onClick={submit}>
            {pending ? "등록 중…" : `${chosen.length}명 등록`}
          </button>
          <button type="button" className={btnSecondary} onClick={onClose} disabled={pending}>
            취소
          </button>
        </div>
      </div>
    </Shell>
  );
}

// --- 촉구서 보내기(전자 촉구·서명) ---------------------------------------------------
export function EsignSendDialog({
  board,
  onClose,
  onDone,
}: {
  board: PromotionBoard;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const rows = useMemo(() => board.rows.filter((r) => !r.payoutPolicy), [board.rows]);
  const [stage, setStage] = useState<PromotionStage>(1);
  const blocked = (r: PromotionRow, s: PromotionStage): string | null => {
    const n = noticeOf(r, s);
    if (n?.completed) return "완료";
    if (n?.esign === "signed") return "서명 완료";
    if (s === 2 && !n) return "2차 통보서 먼저 만들기";
    if (s === 1 && !n && r.unusedErp == null) return "ERP 잔여 없음 — 1차 촉구서 먼저 만들기";
    return null;
  };
  const defaults = (s: PromotionStage) =>
    new Set(rows.filter((r) => !blocked(r, s) && (s === 1 ? r.stage1State : r.stage2State) !== "na" && noticeOf(r, s)?.esign !== "sent").map((r) => r.key));
  const [picked, setPicked] = useState<Set<string>>(() => defaults(1));
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const chosen = rows.filter((r) => picked.has(r.key));

  function submit() {
    setErr(null);
    if (!chosen.length) return setErr("보낼 직원을 고르세요.");
    if (!confirm(`${chosen.length}명에게 ${stage === 1 ? "1차 사용 촉구서" : "2차 사용시기 지정 통보서"} 전자서명 요청을 메일·문자로 실제 발송합니다. 보낼까요?`)) return;
    start(async () => {
      const r = await sendEsignNotices({ year: board.year, stage, keys: chosen.map((c) => c.key) });
      if (!r.ok) return setErr(r.message);
      const ch = (v: string) => (v === "ok" ? "성공" : v === "none" ? "없음" : "실패");
      const parts = [`${r.sent.length}명 발송${r.sent.length ? ` (${r.sent.map((s) => `${s.name}: 메일 ${ch(s.mail)}·문자 ${ch(s.sms)}`).join(", ")})` : ""}`];
      if (r.skipped.length) parts.push(`건너뜀: ${r.skipped.map((s) => `${s.name}(${s.reason})`).join(", ")}`);
      onDone(parts.join(" · "));
    });
  }

  return (
    <Shell title="촉구서 보내기 — 전자서명 요청" onClose={onClose}>
      <p className="mt-1 text-xs text-ink-muted">
        직원 메일(mail@onnainna.kr 발신)과 문자로 개인별 링크를 보냅니다. 직원은 본인 구글 계정으로 로그인해 휴대폰에서 확인·손서명하고, 1차는 이어서 사용계획서를 제출합니다.
        미서명자는 3일·7일 뒤 자동 재알림되고 그날 관장에게 미서명 명단이 DM 으로 갑니다.
      </p>
      {!board.esignCountsAsEvidence && (
        <p className={`${noticeWarning} mt-2`}>
          지금 설정에서는 전자서명본을 완료 근거로 인정하지 않습니다 — 서명이 끝나도 &quot;{ESIGN_PAPER_NEEDED}&quot;로 표시됩니다(설정 탭에서 관장이 변경).
        </p>
      )}
      <div className="mt-3 space-y-3">
        <StagePick
          stage={stage}
          onChange={(s) => {
            setStage(s);
            setPicked(defaults(s));
          }}
        />
        <div className="flex items-center gap-2 text-xs">
          <button type="button" className="text-navy hover:underline" onClick={() => setPicked(new Set(rows.filter((r) => !blocked(r, stage)).map((r) => r.key)))}>
            보낼 수 있는 직원 모두
          </button>
          <button type="button" className="text-navy hover:underline" onClick={() => setPicked(new Set())}>
            선택 해제
          </button>
          <span className="ml-auto text-ink-muted">{chosen.length}명 선택</span>
        </div>
        <ul className="divide-y divide-line rounded-md border border-line">
          {rows.map((r) => {
            const b = blocked(r, stage);
            const n = noticeOf(r, stage);
            return (
              <li key={r.key} className={`px-2 py-1.5 text-sm ${b ? "opacity-50" : ""}`}>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    disabled={!!b}
                    checked={picked.has(r.key)}
                    onChange={() =>
                      setPicked((cur) => {
                        const x = new Set(cur);
                        if (x.has(r.key)) x.delete(r.key);
                        else x.add(r.key);
                        return x;
                      })
                    }
                  />
                  <span className="font-medium text-ink">{r.name}</span>
                  <span className="truncate text-[11px] text-ink-hint">
                    {b ?? (n ? `${fmt(n.unusedDays)}일 박제` : `ERP 잔여 ${fmt(r.unusedErp)}일로 촉구서 생성`)}
                    {esignLabel(n) ? ` · ${esignLabel(n)}${n?.esign === "sent" ? " — 다시 보내기" : ""}` : ""}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        {err && <p className={noticeError}>{err}</p>}
        <div className="flex gap-2">
          <button type="button" className={btnPrimary} disabled={pending || !chosen.length} onClick={submit}>
            {pending ? "보내는 중…" : `${chosen.length}명에게 보내기`}
          </button>
          <button type="button" className={btnSecondary} onClick={onClose} disabled={pending}>
            취소
          </button>
        </div>
      </div>
    </Shell>
  );
}
