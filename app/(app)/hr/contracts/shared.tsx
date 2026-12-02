"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";
import Pager, { useResetPageOn, useUrlPageSlice } from "@/app/components/Pager";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ContractView from "@/app/components/ContractView";
import ContractScanView from "@/app/components/ContractScanView";
import { SignaturePreview } from "@/app/components/InkSignaturePad";
import {
  bulkPreviewPdf,
  bulkSendContracts,
  deleteDraftContract,
  downloadContractPdf,
  employerSignContract,
  getContractBlocks,
  getContractDateChanges,
  getEmployerSignOptions,
  setContractDate,
  recallContract,
  sendContract,
  voidContract,
} from "@/app/(app)/hr/contracts/workflowActions";
import type { ContractDateChange } from "@/lib/contractServer";
import {
  CONTRACT_KINDS,
  contractDateOptions,
  contractStateLabel,
  fmtDot,
  isFinalized,
  kstYmd,
  kstYmdHm,
  type ContractBlock,
  type ContractKind,
  type ContractSummary,
} from "@/lib/contractCore";
import {
  panelToneCls,
  sectionTitleCls,
  tableHeadCls,
  tableRowCls,
  btnPrimary,
  btnSecondary,
  badgeNavy,
  badgeNeutral,
  badgeSuccess,
  badgeWarning,
  badgeDanger,
  noticeError,
  noticeSuccess,
  noticeWarning,
} from "@/lib/ui";

// =====================================================================
// 계약서 관리자 화면 공용 부품 — 근로계약서·연봉계약서 탭이 함께 씁니다.
//   목록(상태·날짜·작업 버튼) · 일괄 선택(미리보기 PDF·발송) · 내용 미리보기 ·
//   센터장 서명 창. 서버 호출은 kind 를 받는 ./workflowActions 하나로 갑니다.
// =====================================================================

export type Msg = { ok: boolean; text: string } | null;

export function downloadBase64Pdf(b64: string, filename: string) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function SmallBtn({
  children,
  onClick,
  disabled,
  tone = "secondary",
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  tone?: "secondary" | "primary" | "danger";
}) {
  const cls =
    tone === "primary"
      ? "bg-navy text-white hover:bg-navy-strong border-navy"
      : tone === "danger"
        ? "border-stamp text-stamp hover:bg-stamp-soft bg-card"
        : "border-line text-ink-body hover:bg-surface bg-card";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`whitespace-nowrap rounded-md border px-2 py-1 text-xs font-medium disabled:opacity-50 ${cls}`}
    >
      {children}
    </button>
  );
}

export function Modal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center">
      <div className={`max-h-[92vh] w-full ${wide ? "max-w-4xl" : "max-w-2xl"} overflow-y-auto rounded-xl bg-card p-4 shadow-lg sm:p-5`}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <p className="text-base font-bold text-ink">{title}</p>
          <button type="button" onClick={onClose} className={btnSecondary}>
            닫기
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

// 계약서 목록 — 두 종류 공용. 작성 중 [수정]만 종류별 화면이 onEdit 으로 받습니다.
export function ContractList({
  kind,
  items,
  isM0,
  onEdit,
  bulk = false,
  emptyNotice,
}: {
  kind: ContractKind;
  items: ContractSummary[];
  isM0: boolean;
  onEdit?: (item: ContractSummary) => void;
  bulk?: boolean; // 일괄 선택(미리보기·발송) 사용
  emptyNotice?: ReactNode; // 직원별로 걸러 볼 때, 계약서가 없으면 빈 목록 대신 보일 안내
}) {
  const router = useRouter();
  const label = CONTRACT_KINDS[kind].label;
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const [showVoid, setShowVoid] = useState(false);
  // 종이 체결분은 blocks 대신 원본 스캔(scan, base64)을 띄웁니다.
  const [preview, setPreview] = useState<{ c: ContractSummary; blocks: ContractBlock[]; scan?: string } | null>(null);
  const [signTarget, setSignTarget] = useState<ContractSummary | null>(null);
  const [dateTarget, setDateTarget] = useState<ContractSummary | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const visible = items.filter((c) => showVoid || c.status !== "void");
  // 목록 페이지 넘김(2026-12) — 받은 계약서를 ?page 로 나눔. '취소 포함' 을 바꾸면 1페이지.
  //   선택·일괄 처리는 지금 페이지에 보이는 것만(안 보이는 계약서가 함께 발송되지 않게).
  const pg = useUrlPageSlice(visible);
  useResetPageOn(String(showVoid));
  const pickedItems = pg.rows.filter((c) => picked.has(c.id));
  const pickedDrafts = pickedItems.filter((c) => c.status === "draft");

  function run(fn: () => Promise<{ ok: boolean; message?: string; dmFailed?: string | null }>, okText: string) {
    setMsg(null);
    start(async () => {
      const res = await fn();
      if (!res.ok) {
        setMsg({ ok: false, text: res.message ?? "실패했습니다." });
        return;
      }
      const dm = "dmFailed" in res && res.dmFailed ? ` (슬랙 알림 실패 — ${res.dmFailed})` : "";
      setMsg({ ok: true, text: okText + dm });
      router.refresh();
    });
  }

  function openPreview(c: ContractSummary) {
    setMsg(null);
    start(async () => {
      if (c.paper) {
        const res = await downloadContractPdf(kind, c.id);
        if (!res.ok) setMsg({ ok: false, text: res.message });
        else setPreview({ c, blocks: [], scan: res.base64 });
        return;
      }
      const res = await getContractBlocks(kind, c.id);
      if (!res.ok) setMsg({ ok: false, text: res.message });
      else setPreview({ c, blocks: res.blocks });
    });
  }

  function pdf(c: ContractSummary) {
    setMsg(null);
    start(async () => {
      const res = await downloadContractPdf(kind, c.id);
      if (!res.ok) setMsg({ ok: false, text: res.message });
      else downloadBase64Pdf(res.base64, res.filename);
    });
  }

  function bulkPdf() {
    setMsg(null);
    start(async () => {
      const res = await bulkPreviewPdf(kind, pickedItems.map((c) => c.id));
      if (!res.ok) setMsg({ ok: false, text: res.message });
      else downloadBase64Pdf(res.base64, res.filename);
    });
  }

  function bulkSend() {
    if (!confirm(`작성 중 ${pickedDrafts.length}건을 한꺼번에 보낼까요?\n보내면 지금 조항 문구로 고정되고 각 직원에게 슬랙 알림이 갑니다.`)) return;
    setMsg(null);
    start(async () => {
      const res = await bulkSendContracts(kind, pickedDrafts.map((c) => c.id));
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      const fails = res.failed.length ? ` · 실패 ${res.failed.length}건(${res.failed.map((f) => f.message).join(", ")})` : "";
      const dm = res.dmFailed ? ` · 슬랙 알림 실패 ${res.dmFailed}건` : "";
      setMsg({ ok: res.failed.length === 0, text: `${res.sent}건 보냈습니다${fails}${dm}` });
      setPicked(new Set());
      router.refresh();
    });
  }

  const allIds = pg.rows.map((c) => c.id);
  const allPicked = allIds.length > 0 && allIds.every((id) => picked.has(id));

  return (
    <section className={panelToneCls("green")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className={sectionTitleCls("green")}>
          {label} 목록 ({visible.length})
        </h3>
        <label className="flex items-center gap-1.5 text-xs text-ink-muted">
          <input type="checkbox" checked={showVoid} onChange={(e) => setShowVoid(e.target.checked)} />
          무효 포함
        </label>
      </div>
      {bulk && visible.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-rule px-3 py-2 text-xs">
          <span className="text-ink-muted">선택 {pickedItems.length}건</span>
          <SmallBtn onClick={bulkPdf} disabled={pending || pickedItems.length === 0}>
            선택 미리보기 PDF
          </SmallBtn>
          <SmallBtn tone="primary" onClick={bulkSend} disabled={pending || pickedDrafts.length === 0}>
            선택한 작성 중 {pickedDrafts.length}건 보내기
          </SmallBtn>
        </div>
      )}
      {msg && <p className={`mt-3 ${msg.ok ? noticeSuccess : noticeError}`}>{msg.text}</p>}
      {visible.length === 0 ? (
        emptyNotice ?? <p className="py-6 text-center text-sm text-ink-hint">아직 작성한 {label}가 없습니다.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[780px] text-sm">
            <thead>
              <tr className={tableHeadCls}>
                {bulk && (
                  <th className="px-2 py-2">
                    <input
                      type="checkbox"
                      aria-label="전체 선택"
                      checked={allPicked}
                      onChange={(e) => setPicked(e.target.checked ? new Set(allIds) : new Set())}
                    />
                  </th>
                )}
                <th className="px-2 py-2">직원</th>
                <th className="px-2 py-2">기간</th>
                <th className="px-2 py-2">계약일</th>
                <th className="px-2 py-2">상태</th>
                <th className="px-2 py-2" title="실제 시각 — 계약일을 고쳐도 바뀌지 않습니다">보냄(실제)</th>
                <th className="px-2 py-2" title="실제 서명 시각 — 계약일을 고쳐도 바뀌지 않습니다">직원 서명(실제)</th>
                <th className="px-2 py-2" title="실제 서명 시각 — 계약일을 고쳐도 바뀌지 않습니다">센터장 서명(실제)</th>
                <th className="px-2 py-2">교부(내려받음)</th>
                <th className="px-2 py-2 text-right">작업</th>
              </tr>
            </thead>
            <tbody>
              {pg.rows.map((c) => {
                const fin = isFinalized(c);
                const badge =
                  c.status === "void"
                    ? badgeDanger
                    : fin
                      ? badgeSuccess
                      : c.status === "draft"
                        ? badgeNeutral
                        : c.status === "sent"
                          ? badgeWarning
                          : badgeNavy;
                return (
                  <tr key={c.id} className={tableRowCls} data-testid="contract-row">
                    {bulk && (
                      <td className="px-2 py-2">
                        <input
                          type="checkbox"
                          aria-label={`${c.employee_name} 선택`}
                          checked={picked.has(c.id)}
                          onChange={(e) => {
                            const next = new Set(picked);
                            if (e.target.checked) next.add(c.id);
                            else next.delete(c.id);
                            setPicked(next);
                          }}
                        />
                      </td>
                    )}
                    <td className="px-2 py-2 font-medium text-ink">
                      {c.employee_name}
                      {c.note && <span className="block text-[11px] font-normal text-ink-muted">{c.note}</span>}
                    </td>
                    <td className="px-2 py-2 text-xs">{c.period}</td>
                    <td className="px-2 py-2 text-xs" data-testid="contract-date">
                      {c.contract_date ? fmtDot(c.contract_date) : <span className="text-ink-hint">미정</span>}
                      {c.date_change && (
                        <span
                          className="mt-0.5 block text-[10px] text-stamp"
                          title={`원래 ${c.date_change.original ? fmtDot(c.date_change.original) : "미정"} · 사유: ${c.date_change.reason}`}
                        >
                          수정됨{c.date_change.count > 1 ? ` ${c.date_change.count}회` : ""}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2">
                      <span className={badge}>{contractStateLabel(c)}</span>
                      {c.paper && <span className={`ml-1 ${badgeNeutral}`}>종이 체결</span>}
                    </td>
                    <td className="px-2 py-2 text-xs" title={kstYmdHm(c.sent_at) ?? ""}>{kstYmd(c.sent_at) ?? "-"}</td>
                    <td className="px-2 py-2 text-xs" title={kstYmdHm(c.employee_signed_at) ?? ""}>
                      {kstYmd(c.employee_signed_at) ?? "-"}
                    </td>
                    <td className="px-2 py-2 text-xs" title={kstYmdHm(c.employer_signed_at) ?? ""}>
                      {kstYmd(c.employer_signed_at) ?? "-"}
                    </td>
                    <td className="px-2 py-2 text-xs">{kstYmd(c.delivered_at) ?? "-"}</td>
                    <td className="px-2 py-2">
                      <div className="flex flex-wrap justify-end gap-1">
                        <SmallBtn onClick={() => openPreview(c)} disabled={pending}>
                          내용
                        </SmallBtn>
                        <SmallBtn onClick={() => pdf(c)} disabled={pending}>
                          {fin ? "PDF" : "PDF 미리보기"}
                        </SmallBtn>
                        {c.status !== "void" && (
                          <SmallBtn onClick={() => setDateTarget(c)} disabled={pending}>
                            계약일
                          </SmallBtn>
                        )}
                        {c.status === "draft" && (
                          <>
                            {onEdit && (
                              <SmallBtn onClick={() => onEdit(c)} disabled={pending}>
                                수정
                              </SmallBtn>
                            )}
                            <SmallBtn
                              tone="primary"
                              disabled={pending}
                              onClick={() => {
                                if (confirm(`${c.employee_name} 님에게 ${label}를 보낼까요?\n보내면 지금 조항 문구로 고정되고 직원에게 슬랙 알림이 갑니다.`))
                                  run(() => sendContract(kind, c.id), `${c.employee_name} 님에게 보냈습니다.`);
                              }}
                            >
                              보내기
                            </SmallBtn>
                            <SmallBtn
                              tone="danger"
                              disabled={pending}
                              onClick={() => {
                                if (confirm(`작성 중인 ${label}를 삭제할까요?`)) run(() => deleteDraftContract(kind, c.id), "삭제했습니다.");
                              }}
                            >
                              삭제
                            </SmallBtn>
                          </>
                        )}
                        {c.status === "sent" && (
                          <SmallBtn
                            disabled={pending}
                            onClick={() => {
                              if (confirm("발송을 취소하고 작성 중으로 되돌릴까요? (직원 화면에서 사라집니다)"))
                                run(() => recallContract(kind, c.id), "작성 중으로 되돌렸습니다.");
                            }}
                          >
                            발송 취소
                          </SmallBtn>
                        )}
                        {c.status === "signed" && !c.employer_signed_at && isM0 && (
                          <SmallBtn tone="primary" disabled={pending} onClick={() => setSignTarget(c)}>
                            센터장 서명
                          </SmallBtn>
                        )}
                        {(c.status === "sent" || c.status === "signed") && isM0 && (
                          <SmallBtn
                            tone="danger"
                            disabled={pending}
                            onClick={() => {
                              if (confirm(`${c.employee_name} 님 ${label}를 무효로 할까요? 기록은 남고 직원 화면에서는 사라집니다.`))
                                run(() => voidContract(kind, c.id), "무효로 처리했습니다.");
                            }}
                          >
                            무효
                          </SmallBtn>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Pager total={pg.total} page={pg.page} size={pg.size} ariaLabel={`${label} 목록 페이지`} />
      {!isM0 && <p className="mt-3 text-xs text-ink-muted">센터장 서명과 무효 처리는 관장·부장만 할 수 있습니다.</p>}

      {preview && (
        <Modal title={`${preview.c.employee_name} — ${label} 내용`} onClose={() => setPreview(null)}>
          {preview.scan ? (
            <ContractScanView base64={preview.scan} title={`${preview.c.employee_name} ${label} 원본`} />
          ) : (
            <>
              <p className="mb-3 text-xs text-ink-muted">
                {kind === "employment" ? "화면에서는 주민등록번호 뒷자리를 가립니다. PDF 에는 전체 번호가 들어갑니다. " : ""}
                {preview.c.status === "draft" ? "작성 중이라 현행 조항 문구로 보입니다." : "보낸 시점의 조항 문구로 고정되어 있습니다."}
              </p>
              {kind === "salary" && (preview.c.status === "sent" || preview.c.status === "signed") && (
                <p className={`mb-3 ${noticeWarning}`}>
                  보낸 뒤에는 금액을 수정할 수 없습니다.{" "}
                  {preview.c.status === "sent"
                    ? "직원 서명 전이면 [발송 취소]로 작성 중으로 되돌린 뒤 고치세요."
                    : "고치려면 무효 처리 후 다시 작성해야 합니다."}
                </p>
              )}
              <div className="rounded-md border border-rule bg-white px-4 py-4">
                <ContractView
                  blocks={preview.blocks}
                  employeeSigned={!!preview.c.employee_signed_at}
                  employerSigned={!!preview.c.employer_signed_at}
                />
              </div>
            </>
          )}
        </Modal>
      )}

      {dateTarget && (
        <ContractDateDialog
          kind={kind}
          contract={dateTarget}
          onClose={() => setDateTarget(null)}
          onDone={(text) => {
            setDateTarget(null);
            setMsg({ ok: true, text });
            router.refresh();
          }}
        />
      )}

      {signTarget && (
        <EmployerSignDialog
          kind={kind}
          contract={signTarget}
          onClose={() => setSignTarget(null)}
          onDone={(text, warn) => {
            setSignTarget(null);
            setMsg({ ok: !warn, text });
            router.refresh();
          }}
        />
      )}
    </section>
  );
}

// 계약일 — 계약서에 보이는 날짜(contract_date). 실제 서명 시각은 고칠 수 없고 여기서 함께 보여 줍니다.
//   관장 원칙: 계약일은 계약 시작일 또는 그 달 1일 — 두 값 중에서만 고릅니다(서버도 그 외 거부).
//   사유 필수 · 이력 목록.

function ContractDateDialog({
  kind,
  contract: c,
  onClose,
  onDone,
}: {
  kind: ContractKind;
  contract: ContractSummary;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const options = contractDateOptions(c.start_date);
  const [date, setDate] = useState(c.contract_date && options.includes(c.contract_date) ? c.contract_date : options[0] ?? "");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [history, setHistory] = useState<ContractDateChange[] | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    let alive = true;
    getContractDateChanges(kind, c.id).then((res) => {
      if (alive) setHistory(res.ok ? res.changes : []);
    });
    return () => {
      alive = false;
    };
  }, [kind, c.id]);

  function save() {
    setErr(null);
    if (!reason.trim()) {
      setErr("계약일을 바꾸는 사유를 적어주세요.");
      return;
    }
    start(async () => {
      const res = await setContractDate(kind, c.id, date, reason);
      if (!res.ok) {
        setErr(res.message);
        return;
      }
      const pdfText =
        res.pdf === "regenerated"
          ? " 계약서 PDF 를 새 계약일로 다시 만들었습니다."
          : res.pdf === "kept"
            ? ` ${res.note ?? ""}`
            : "";
      const cardText = res.cardFile ? " 인사기록카드 첨부도 바꿨습니다." : "";
      onDone(`${c.employee_name} 님 계약일을 ${fmtDot(date)}로 바꿨습니다.${pdfText}${cardText}`);
    });
  }

  const row = (label: string, iso: string | null) => (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="tabular-nums">{kstYmdHm(iso) ?? "-"}</dd>
    </div>
  );

  return (
    <Modal title={`${c.employee_name} — 계약일`} onClose={onClose}>
      <div className="space-y-3 text-sm">
        <section className="rounded-md border border-rule px-3 py-2">
          <h4 className="mb-1 text-xs font-semibold text-ink">실제 서명 시각 (고칠 수 없음)</h4>
          <dl className="space-y-0.5 text-xs">
            {row("보냄", c.sent_at)}
            {row("직원 서명", c.employee_signed_at)}
            {row("센터장 서명", c.employer_signed_at)}
          </dl>
        </section>
        <p className="text-xs text-ink-muted">
          계약서에 보이는 날짜입니다. 지금: <b>{fmtDot(c.contract_date ?? c.start_date)}</b>
          {c.date_change && (
            <span className="text-stamp">
              {" "}
              · 계약일 수정됨 (원래 {c.date_change.original ? fmtDot(c.date_change.original) : "미정"}, {c.date_change.reason})
            </span>
          )}
        </p>
        {c.paper && <p className="text-xs text-ink-muted">종이 체결 건이라 원본 스캔은 그대로이고, 목록·표시 날짜만 바뀝니다.</p>}
        <fieldset>
          <legend className="text-xs font-semibold text-ink">새 계약일 — 계약 시작일 또는 그 달 1일</legend>
          <div className="mt-1 flex flex-wrap gap-3" data-testid="contract-date-options">
            {options.map((o, i) => (
              <label key={o} className="flex items-center gap-1.5">
                <input type="radio" name="contract-date" checked={date === o} onChange={() => setDate(o)} />
                {i === 0 ? "계약 시작일" : "그 달 1일"} ({fmtDot(o)})
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block">
          <span className="text-xs font-semibold text-ink">사유 (필수 — 이력에 남습니다)</span>
          <input
            className="mt-1 block w-full rounded-md border border-rule px-2 py-1.5"
            value={reason}
            maxLength={200}
            onChange={(e) => setReason(e.target.value)}
            placeholder="예: 계약 시작일에 맞춤"
            data-testid="contract-date-reason"
          />
        </label>
        {err && <p className={noticeError}>{err}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={btnSecondary} onClick={onClose}>
            닫기
          </button>
          <button type="button" className={btnPrimary} onClick={save} disabled={pending}>
            {pending ? "저장 중…" : "계약일 저장"}
          </button>
        </div>
        <section>
          <h4 className="mb-1 text-xs font-semibold text-ink">계약일 수정 이력</h4>
          {history === null ? (
            <p className="text-xs text-ink-hint">불러오는 중…</p>
          ) : history.length === 0 ? (
            <p className="text-xs text-ink-hint">고친 적이 없습니다.</p>
          ) : (
            <ul className="space-y-1 text-xs">
              {history.map((h, i) => (
                <li key={i} className="rounded border border-rule px-2 py-1">
                  {h.old_date ? fmtDot(h.old_date) : "미정"} → {fmtDot(h.new_date)} · {h.reason}
                  <span className="block text-[10px] text-ink-hint">
                    {h.changed_by ?? "-"} · {kstYmdHm(h.changed_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Modal>
  );
}

// 센터장 서명 — 기관 직인 하나로 통일(2026-11 관장 지시). 고용자는 '동래구청소년센터장' 직위라
//   개인 서명(저장 서명·직접 그리기)은 쓰지 않습니다. 서명할 때마다 직인사용대장에 1건 자동 기록되고,
//   기록이 실패하면 빨간 안내로 알립니다(체결·PDF 는 그대로). 서명 권한(관장·부장)은 서버가 확인합니다.
function EmployerSignDialog({
  kind,
  contract,
  onClose,
  onDone,
}: {
  kind: ContractKind;
  contract: ContractSummary;
  onClose: () => void;
  // warn — 체결은 됐지만 직인사용대장 기록이 실패한 경우(화면에 빨간 안내).
  onDone: (text: string, warn?: boolean) => void;
}) {
  const [seal, setSeal] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    let alive = true;
    getEmployerSignOptions().then((res) => {
      if (!alive) return;
      if (!res.ok) {
        setErr(res.message);
        return;
      }
      setSeal(res.seal);
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  function confirmSign() {
    setErr(null);
    start(async () => {
      const res = await employerSignContract(kind, contract.id, { mode: "seal" });
      if (!res.ok) {
        setErr(res.message);
        return;
      }
      const reg = res.sealRegister;
      const head = `${contract.employee_name} 님 ${CONTRACT_KINDS[kind].label} 체결 완료 — PDF 를 확정했습니다.`;
      const dm = res.dmFailed ? ` (슬랙 알림 실패 — ${res.dmFailed})` : "";
      if (reg && reg.ok) onDone(`${head} 직인사용대장 ${reg.issueLabel}.${dm}`);
      else
        onDone(
          `${head} ⚠ 직인사용대장 기록 실패 — ${reg ? reg.message : "결과 없음"}. 직인사용대장에 직접 남기거나 관리자에게 알려 주세요.${dm}`,
          true
        );
    });
  }

  return (
    <Modal title={`센터장 서명 — ${contract.employee_name}`} onClose={onClose}>
      <p className="text-xs text-ink-muted">
        직원 서명이 끝난 {CONTRACT_KINDS[kind].label}입니다({kstYmd(contract.employee_signed_at)}). 기관 직인으로
        서명하면 PDF 가 확정되어 직원 마이페이지에서 내려받을 수 있게 되고, 직인사용대장에 자동으로 기록됩니다.
      </p>
      <div className="mt-3">
        {seal && <SignaturePreview src={seal} alt="기관 직인" />}
        {loaded && !seal && (
          <p className={noticeError}>
            기관 직인을 먼저 등록하세요.{" "}
            <Link href="/hr/seal" className="font-semibold underline">
              기관 직인 등록 →
            </Link>
          </p>
        )}
      </div>
      {err && <p className={`mt-3 ${noticeError}`}>{err}</p>}
      <div className="mt-4 flex gap-2">
        <button type="button" className={`${btnPrimary} flex-1`} disabled={pending || !seal} onClick={confirmSign}>
          {pending ? "처리 중…" : "기관 직인으로 서명"}
        </button>
        <button type="button" className={btnSecondary} onClick={onClose} disabled={pending}>
          취소
        </button>
      </div>
    </Modal>
  );
}
