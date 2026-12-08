"use client";

// 기관방문 대장 정리 칸 — 방문 상태·실제 인원·목적 분류·기관 유형·메모(관장·부장·시설관리 담당).
//   저장하면 사업실적 '회의 및 기관방문' 자동 행이 다시 계산됩니다(방문함만).

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveInstitutionVisitLedger } from "@/app/(app)/institution-visits/actions";
import {
  ORG_TYPES,
  PURPOSE_CATEGORIES,
  VISIT_STATUSES,
  VISIT_STATUS_LABEL,
  type OrgType,
  type PurposeCategory,
  type VisitStatus,
} from "@/lib/erp/institutionClassify";
import { btnPrimary, inputCls, labelCls, noticeError, noticeSuccess, noticeWarning } from "@/lib/ui";

export default function VisitLedgerForm({
  visitId,
  initial,
  personsAuto,
  personsText,
  testCandidate,
  past,
  disabledReason,
  lockedReason = null,
}: {
  visitId: number;
  initial: {
    visitStatus: VisitStatus;
    personsActual: number | null;
    purposeCategory: PurposeCategory;
    orgType: OrgType;
    staffNote: string | null;
  };
  personsAuto: number | null;
  personsText: string | null;
  testCandidate: boolean;
  past: boolean;
  disabledReason: string | null;
  // 대장 마감된 해 — 방문 상태·실제 인원만 잠급니다(분류·메모는 고칠 수 있음).
  lockedReason?: string | null;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<VisitStatus>(initial.visitStatus);
  const [persons, setPersons] = useState(initial.personsActual == null ? "" : String(initial.personsActual));
  const [purpose, setPurpose] = useState<PurposeCategory>(initial.purposeCategory);
  const [org, setOrg] = useState<OrgType>(initial.orgType);
  const [note, setNote] = useState(initial.staffNote ?? "");
  const [msg, setMsg] = useState<{ kind: "ok" | "warn" | "err"; text: string } | null>(null);
  const [pending, start] = useTransition();

  function save() {
    setMsg(null);
    start(async () => {
      const r = await saveInstitutionVisitLedger(visitId, {
        visitStatus: status,
        personsActual: persons,
        purposeCategory: purpose,
        orgType: org,
        staffNote: note,
      });
      if (!r.ok) return setMsg({ kind: "err", text: r.message });
      setMsg(
        r.resultNote
          ? { kind: "warn", text: `저장했습니다. 사업실적: ${r.resultNote}` }
          : { kind: "ok", text: "저장했습니다." },
      );
      router.refresh();
    });
  }

  const disabled = pending || !!disabledReason;
  return (
    <div className="space-y-3">
      {disabledReason && <p className={noticeWarning}>{disabledReason}</p>}
      {lockedReason && <p className={noticeWarning}>{lockedReason}</p>}
      {testCandidate && status !== "test" && (
        <p className={noticeWarning}>기관명이나 목적이 한두 글자뿐이라 시험 신청으로 보입니다. 맞으면 방문 상태를 &lsquo;시험 신청&rsquo;으로 바꿔 주세요.</p>
      )}
      {past && status === "scheduled" && (
        <p className={noticeWarning}>방문일이 지났습니다 — 실제로 방문했는지 상태를 정리해 주세요.</p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className={labelCls}>방문 상태</span>
          <select className={inputCls} value={status} disabled={disabled || !!lockedReason} onChange={(e) => setStatus(e.target.value as VisitStatus)}>
            {VISIT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {VISIT_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={labelCls}>실제 인원(명)</span>
          <input
            className={inputCls}
            inputMode="numeric"
            placeholder={personsAuto != null ? `비우면 ${personsAuto}명(신청 글자 “${personsText ?? ""}”)` : "신청 인원을 읽지 못함"}
            value={persons}
            disabled={disabled || !!lockedReason}
            onChange={(e) => setPersons(e.target.value.replace(/[^\d]/g, "").slice(0, 4))}
          />
        </label>
        <label className="block">
          <span className={labelCls}>목적 분류</span>
          <select className={inputCls} value={purpose} disabled={disabled} onChange={(e) => setPurpose(e.target.value as PurposeCategory)}>
            {PURPOSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={labelCls}>기관 유형</span>
          <select className={inputCls} value={org} disabled={disabled} onChange={(e) => setOrg(e.target.value as OrgType)}>
            {ORG_TYPES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block">
        <span className={labelCls}>메모</span>
        <textarea
          className={`${inputCls} h-auto min-h-[4.5rem] py-2`}
          rows={3}
          maxLength={1000}
          value={note}
          disabled={disabled}
          onChange={(e) => setNote(e.target.value)}
          placeholder="예: 담당 OOO 안내, 협약 체결, 일정 변경 등"
        />
      </label>
      <div className="flex items-center gap-2">
        <button type="button" className={btnPrimary} disabled={disabled} onClick={save}>
          {pending ? "저장 중…" : "저장"}
        </button>
        <span className="text-[11px] text-ink-hint">방문함만 사업실적 &lsquo;회의 및 기관방문&rsquo;에 자동 반영됩니다.</span>
      </div>
      {msg && <p className={msg.kind === "ok" ? noticeSuccess : msg.kind === "warn" ? noticeWarning : noticeError}>{msg.text}</p>}
    </div>
  );
}
