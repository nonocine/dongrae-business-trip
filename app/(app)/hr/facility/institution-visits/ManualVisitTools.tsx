"use client";

// 기관방문 › [신청 목록] 위 — [직접 등록] [엑셀 올리기](홈페이지 신청 없이 온 방문·과거 기록). M0·facility 에게만 그려집니다.
//   직접 등록: 방문일·시간·기관명·인원·목적·기관유형·비고 → 같은 날 비슷한 기관이 있으면 한 번 더 확인.
//   엑셀 올리기: 양식 내려받기 → 파일 고르기 → 미리보기(정상·오류·이미 있는 것으로 보임) → 확인 후 등록.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  commitManualInstitutionUpload,
  createManualInstitutionVisit,
  previewManualInstitutionUpload,
} from "@/app/(app)/institution-visits/manualActions";
import type { ManualInput, PreviewRow } from "@/lib/erp/institutionManual";
import { ORG_TYPES, VISIT_STATUS_LABEL } from "@/lib/erp/institutionClassify";
import { btnPrimary, btnSecondary, inputCls, labelCls, noticeError, noticeSuccess, noticeWarning, tableHeadCls, tableRowCls } from "@/lib/ui";

const EMPTY: ManualInput = { visitDate: "", visitTime: "", institutionName: "", persons: "", purpose: "", orgType: "", staffNote: "" };
type Msg = { kind: "ok" | "warn" | "err"; text: string };
const msgCls = (m: Msg) => (m.kind === "ok" ? noticeSuccess : m.kind === "warn" ? noticeWarning : noticeError);

export function ManualVisitForm({
  initial = EMPTY,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: ManualInput;
  submitLabel: string;
  onSubmit: (input: ManualInput) => void;
  onCancel?: () => void;
}) {
  const [f, setF] = useState<ManualInput>(initial);
  const set = (k: keyof ManualInput) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(f);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block">
          <span className={labelCls}>방문일 *</span>
          <input type="date" className={inputCls} value={f.visitDate} onChange={set("visitDate")} required />
        </label>
        <label className="block">
          <span className={labelCls}>시간</span>
          <input className={inputCls} value={f.visitTime} onChange={set("visitTime")} placeholder="14:00~15:30" maxLength={100} />
        </label>
        <label className="block">
          <span className={labelCls}>인원</span>
          <input className={inputCls} value={f.persons} onChange={set("persons")} placeholder="25명" maxLength={100} />
        </label>
        <label className="block sm:col-span-2">
          <span className={labelCls}>기관명 *</span>
          <input className={inputCls} value={f.institutionName} onChange={set("institutionName")} required maxLength={200} />
        </label>
        <label className="block">
          <span className={labelCls}>기관유형</span>
          <select className={inputCls} value={f.orgType} onChange={set("orgType")}>
            <option value="">자동 추정</option>
            {ORG_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block">
        <span className={labelCls}>목적</span>
        <input className={inputCls} value={f.purpose} onChange={set("purpose")} placeholder="예: 진로 체험 견학(목적 분류는 자동 추정)" maxLength={2000} />
      </label>
      <label className="block">
        <span className={labelCls}>비고</span>
        <textarea className={`${inputCls} h-auto min-h-[3.5rem] py-2`} rows={2} value={f.staffNote} onChange={set("staffNote")} maxLength={1000} />
      </label>
      <div className="flex items-center gap-2">
        <button type="submit" className={btnPrimary}>
          {submitLabel}
        </button>
        {onCancel && (
          <button type="button" className={btnSecondary} onClick={onCancel}>
            닫기
          </button>
        )}
      </div>
    </form>
  );
}

export default function ManualVisitTools({ disabled }: { disabled: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState<"none" | "form" | "upload">("none");
  const [msg, setMsg] = useState<Msg | null>(null);
  const [pending, start] = useTransition();
  const [formKey, setFormKey] = useState(0);
  // 엑셀 미리보기
  const [preview, setPreview] = useState<{ rows: PreviewRow[]; ok: number; error: number; duplicate: number } | null>(null);
  const [withDup, setWithDup] = useState(false);

  const submitOne = (input: ManualInput, force = false) => {
    setMsg(null);
    start(async () => {
      const r = await createManualInstitutionVisit(input, force);
      if (!r.ok) {
        if ("duplicateOf" in r && r.duplicateOf && !force) {
          if (confirm(`${r.message}\n그래도 따로 등록할까요?`)) submitOne(input, true);
          else setMsg({ kind: "warn", text: `${r.message} 등록하지 않았습니다.` });
          return;
        }
        return setMsg({ kind: "err", text: r.message });
      }
      setMsg({ kind: r.resultNote ? "warn" : "ok", text: `직접 등록했습니다.${r.resultNote ? ` 사업실적: ${r.resultNote}` : ""}` });
      setFormKey((k) => k + 1);
      router.refresh();
    });
  };

  const doPreview = (file: File | null) => {
    setMsg(null);
    setPreview(null);
    if (!file) return;
    const fd = new FormData();
    fd.set("file", file);
    start(async () => {
      const r = await previewManualInstitutionUpload(fd);
      if (!r.ok) return setMsg({ kind: "err", text: r.message });
      setPreview(r.preview);
      setWithDup(false);
    });
  };

  const commit = () => {
    if (!preview) return;
    const n = preview.ok + (withDup ? preview.duplicate : 0);
    if (n === 0) return setMsg({ kind: "err", text: "등록할 정상 기록이 없습니다." });
    if (!confirm(`${n}건을 직접 등록할까요?${preview.error ? `\n오류 ${preview.error}건은 빼고 등록합니다.` : ""}`)) return;
    setMsg(null);
    start(async () => {
      const r = await commitManualInstitutionUpload(
        preview.rows.map((x) => ({ line: x.line, input: x.input })),
        withDup,
      );
      if (!r.ok) return setMsg({ kind: "err", text: r.message });
      const extra = [r.skippedDuplicates ? `중복으로 보여 뺀 ${r.skippedDuplicates}건` : "", r.errors ? `오류 ${r.errors}건 제외` : ""].filter(Boolean).join(" · ");
      setMsg({
        kind: r.resultNote ? "warn" : "ok",
        text: `${r.created}건을 등록했습니다.${extra ? ` (${extra})` : ""}${r.resultNote ? ` 사업실적: ${r.resultNote}` : ""}`,
      });
      setPreview(null);
      router.refresh();
    });
  };

  return (
    <div className="mb-3 rounded-md border border-line bg-surface px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-ink-muted">홈페이지 신청 없이 온 방문·과거 기록</span>
        <button type="button" className={btnSecondary} disabled={!!disabled || pending} onClick={() => setOpen(open === "form" ? "none" : "form")}>
          직접 등록
        </button>
        <button type="button" className={btnSecondary} disabled={!!disabled || pending} onClick={() => setOpen(open === "upload" ? "none" : "upload")}>
          엑셀 올리기
        </button>
        {pending && <span className="text-xs text-ink-muted">처리 중…</span>}
        {disabled && <span className="text-xs text-warning">{disabled}</span>}
      </div>
      {msg && <p className={`mt-2 ${msgCls(msg)}`}>{msg.text}</p>}

      {open === "form" && (
        <div className="mt-3 border-t border-line pt-3">
          <p className="mb-2 text-[11px] text-ink-hint">
            방문일이 오늘이거나 지났으면 &lsquo;방문함&rsquo;(적은 인원 = 실제 인원), 앞으로면 &lsquo;예정&rsquo;으로 등록됩니다. 슬랙·공지 알림은 나가지 않습니다.
          </p>
          <ManualVisitForm key={formKey} submitLabel={pending ? "등록 중…" : "등록"} onSubmit={(i) => submitOne(i)} onCancel={() => setOpen("none")} />
        </div>
      )}

      {open === "upload" && (
        <div className="mt-3 space-y-2 border-t border-line pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <a href="/hr/facility/institution-visits/manual-template" className={btnSecondary}>
              양식 내려받기
            </a>
            <input
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="text-xs"
              disabled={pending}
              onChange={(e) => {
                doPreview(e.target.files?.[0] ?? null);
                e.target.value = "";
              }}
            />
          </div>
          <p className="text-[11px] text-ink-hint">칸: 방문일 · 시간 · 기관명 · 인원 · 목적 · 기관유형 · 비고. 인원은 숫자만 뽑고, 기관유형·목적 분류는 비면 자동 추정합니다.</p>

          {preview && (
            <div className="space-y-2">
              <p className="text-sm font-semibold text-ink">
                미리보기 — 정상 <span className="text-success">{preview.ok}</span> · 오류 <span className="text-stamp">{preview.error}</span> · 이미 있는 것으로 보이는{" "}
                <span className="text-warning">{preview.duplicate}</span>
              </p>
              <div className="max-h-96 overflow-auto rounded border border-line bg-card">
                <table className="w-full min-w-[880px] text-xs">
                  <thead className="sticky top-0 bg-card">
                    <tr className={tableHeadCls}>
                      <th className="px-2 py-1.5">행</th>
                      <th className="px-2 py-1.5">판정</th>
                      <th className="px-2 py-1.5">방문일</th>
                      <th className="px-2 py-1.5">기관명</th>
                      <th className="px-2 py-1.5">인원</th>
                      <th className="px-2 py-1.5">기관유형</th>
                      <th className="px-2 py-1.5">목적 분류</th>
                      <th className="px-2 py-1.5">상태</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((r) => (
                      <tr key={r.line} className={tableRowCls}>
                        <td className="px-2 py-1.5 text-ink-hint">{r.line}</td>
                        <td className="px-2 py-1.5">
                          {!r.record ? (
                            <span className="text-stamp">오류: {r.errors.join(" · ")}</span>
                          ) : r.duplicateOf ? (
                            <span className="text-warning">이미 있는 것으로 보임({r.duplicateOf})</span>
                          ) : (
                            <span className="text-success">정상</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-2 py-1.5">{r.record?.visitDate ?? r.input.visitDate}</td>
                        <td className="px-2 py-1.5">{r.record?.institutionName ?? r.input.institutionName}</td>
                        <td className="whitespace-nowrap px-2 py-1.5">{r.record ? (r.record.persons ?? "미상") : r.input.persons}</td>
                        <td className="whitespace-nowrap px-2 py-1.5">
                          {r.record?.orgType ?? r.input.orgType}
                          {r.record?.orgTypeGuessed && <span className="ml-0.5 text-[10px] text-ink-hint">(추정)</span>}
                        </td>
                        <td className="whitespace-nowrap px-2 py-1.5">{r.record?.purposeCategory ?? ""}</td>
                        <td className="whitespace-nowrap px-2 py-1.5">{r.record ? VISIT_STATUS_LABEL[r.record.visitStatus] : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {preview.duplicate > 0 && (
                  <label className="flex items-center gap-1.5 text-xs text-ink-muted">
                    <input type="checkbox" className="h-4 w-4 accent-navy" checked={withDup} onChange={(e) => setWithDup(e.target.checked)} />
                    이미 있는 것으로 보이는 {preview.duplicate}건도 등록
                  </label>
                )}
                <button type="button" className={btnPrimary} disabled={pending || preview.ok + (withDup ? preview.duplicate : 0) === 0} onClick={commit}>
                  {preview.ok + (withDup ? preview.duplicate : 0)}건 등록
                </button>
                <button type="button" className={btnSecondary} disabled={pending} onClick={() => setPreview(null)}>
                  취소
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
