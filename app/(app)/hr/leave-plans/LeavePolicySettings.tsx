"use client";

// /hr/leave-plans '설정' 탭(?tab=settings) — 첫해 월차 처리 방식. 관장(M0)만 보고 바꿉니다.
//   탭으로 옮기면서 처음부터 펼쳐 둡니다(화면 탭 정리 2단계).
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setActOnlyYears, setEsignCountsAsEvidence, setFirstYearPolicy } from "@/app/(app)/hr/leave-plans/promotionActions";
import { noticeError, noticeSuccess } from "@/lib/ui";

type Policy = "payout" | "carryover";
const OPTIONS: { key: Policy; label: string; desc: string }[] = [
  {
    key: "payout",
    label: "12월 연차수당 정산(기본)",
    desc: "ERP 가 12/31 에 리셋하는 첫해 월차 잔여를 12월 연차수당으로 정산합니다. 연차 사용촉진의 '1년 미만' 줄은 회색으로 표시되고 기한 알림에서 빠집니다.",
  },
  {
    key: "carryover",
    label: "입사 1주년까지 이월 + 1년 미만 사용촉진",
    desc: "첫해 월차를 근속 1년까지 쓰게 하고, 1년 미만 사용촉진(최초 1년 끝나기 3개월·1개월 전) 일정을 관리합니다.",
  },
];

export default function LeavePolicySettings({ policy, canEdit }: { policy: Policy; canEdit: boolean }) {
  const router = useRouter();
  const [pick, setPick] = useState<Policy>(policy);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <details open className="rounded-xl border border-line bg-card px-4 py-3">
      <summary className="cursor-pointer text-sm font-semibold text-ink">
        설정 <span className="ml-1 text-xs font-normal text-ink-muted">첫해 월차 처리 방식: {OPTIONS.find((o) => o.key === policy)?.label}</span>
      </summary>
      <p className="mt-2 text-xs text-ink-hint">
        근거: 근로기준법 제60조 ⑦·취업규칙 제29조 ①(첫해 월차는 근속 1년까지 사용 가능), 취업규칙 제28조 ⑤(회계연도 기준). ERP 는 첫해 월차를 12월까지
        선부여하고 1/1 에 리셋합니다.
      </p>
      <div className="mt-2 space-y-2">
        {OPTIONS.map((o) => (
          <label key={o.key} className={`flex items-start gap-2 rounded-md border p-2 text-sm ${pick === o.key ? "border-navy" : "border-line"}`}>
            <input type="radio" disabled={!canEdit} checked={pick === o.key} onChange={() => setPick(o.key)} className="mt-1" />
            <span>
              <span className="font-medium text-ink">{o.label}</span>
              <span className="block text-xs text-ink-muted">{o.desc}</span>
            </span>
          </label>
        ))}
      </div>
      {canEdit ? (
        <button
          type="button"
          disabled={pending || pick === policy}
          onClick={() =>
            start(async () => {
              setMsg(null);
              const r = await setFirstYearPolicy(pick);
              if (!r.ok) return setMsg({ ok: false, text: r.message });
              setMsg({ ok: true, text: "저장했습니다." });
              router.refresh();
            })
          }
          className="mt-2 rounded-md bg-navy px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          {pending ? "저장 중…" : "저장"}
        </button>
      ) : (
        <p className="mt-2 text-[11px] text-ink-hint">관장·부장만 바꿀 수 있습니다.</p>
      )}
      {msg && <p className={`mt-2 ${msg.ok ? noticeSuccess : noticeError}`}>{msg.text}</p>}
    </details>
  );
}

// 완료 인정 기준 — 전자서명본을 완료 근거로 인정할지(settings.leave_esign_counts_as_evidence, 기본 끔).
//   끄면(기본) 완료 = 종이 수령본 또는 ERP 문서번호. 전자서명이 끝나도 "종이 수령본 필요"로 표시됩니다.
export function EsignEvidenceSetting({ value, canEdit }: { value: boolean; canEdit: boolean }) {
  const router = useRouter();
  const [pick, setPick] = useState(value);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <details open className="rounded-xl border border-line bg-card px-4 py-3">
      <summary className="cursor-pointer text-sm font-semibold text-ink">
        완료 인정 기준{" "}
        <span className="ml-1 text-xs font-normal text-ink-muted">
          {value ? "종이 수령본 · ERP 문서번호 · 전자서명본" : "종이 수령본 또는 ERP 문서번호"}
        </span>
      </summary>
      <p className="mt-2 text-xs text-ink-hint">
        서면 통보는 종이가 원칙이고, 전자문서는 전자결재체계가 갖춰지고 도달이 확인될 때만 인정됩니다(고용노동부 근로기준정책과-3801). 전자서명본을 완료로
        인정하려면 노무 검토 후 켜세요. 꺼져 있으면 전자서명을 마쳐도 &quot;종이 수령본 필요&quot;로 표시되고 기한 알림에 남습니다.
      </p>
      <label className="mt-2 flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!canEdit} checked={pick} onChange={(e) => setPick(e.target.checked)} />
        전자서명본(본인 로그인 + 손서명 + 서명 시각·IP·기기 기록)도 완료 근거로 인정
      </label>
      {canEdit && (
        <button
          type="button"
          disabled={pending || pick === value}
          onClick={() =>
            start(async () => {
              setMsg(null);
              const r = await setEsignCountsAsEvidence(pick);
              if (!r.ok) return setMsg({ ok: false, text: r.message });
              setMsg({ ok: true, text: "저장했습니다." });
              router.refresh();
            })
          }
          className="mt-2 rounded-md bg-navy px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          {pending ? "저장 중…" : "저장"}
        </button>
      )}
      {msg && <p className={`mt-2 ${msg.ok ? noticeSuccess : noticeError}`}>{msg.text}</p>}
    </details>
  );
}

// '행위만 확인' 연도 — settings.leave_promotion_act_only_years(쉼표 구분). 그 해는 법정 기한을 판정하지 않고
//   사용계획서 제출 여부만 봅니다. 관장(M0)만 바꿉니다.
export function ActOnlyYearsSetting({ years, canEdit }: { years: number[]; canEdit: boolean }) {
  const router = useRouter();
  const current = years.join(", ");
  const [text, setText] = useState(current);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <details open className="rounded-xl border border-line bg-card px-4 py-3">
      <summary className="cursor-pointer text-sm font-semibold text-ink">
        행위만 확인 연도{" "}
        <span className="ml-1 text-xs font-normal text-ink-muted">{current || "없음(모든 연도 법정 기한 판정)"}</span>
      </summary>
      <p className="mt-2 text-xs text-ink-hint">
        제도를 처음 만드는 해처럼 법정 기한을 판정하지 않을 연도입니다. 그 해는 사용계획서를 제출했으면 절차 완료로 보고, 2차 지정 통보는 생략하며, 기한
        임박·경과 알림 대신 계획서 미제출자만 알립니다. 연차수당 산정에서는 사용촉진 면제(수당 제외)를 적용하지 않습니다.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          value={text}
          disabled={!canEdit}
          onChange={(e) => setText(e.target.value)}
          placeholder="예: 2026"
          aria-label="행위만 확인 연도"
          className="w-48 rounded-md border border-line bg-card px-2 py-1 text-sm"
        />
        {canEdit && (
          <button
            type="button"
            disabled={pending || text.trim() === current}
            onClick={() =>
              start(async () => {
                setMsg(null);
                const r = await setActOnlyYears(text);
                if (!r.ok) return setMsg({ ok: false, text: r.message });
                setMsg({ ok: true, text: `저장했습니다(${r.years.join(", ") || "없음"}).` });
                router.refresh();
              })
            }
            className="rounded-md bg-navy px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
          >
            {pending ? "저장 중…" : "저장"}
          </button>
        )}
      </div>
      {!canEdit && <p className="mt-2 text-[11px] text-ink-hint">관장·부장만 바꿀 수 있습니다.</p>}
      {msg && <p className={`mt-2 ${msg.ok ? noticeSuccess : noticeError}`}>{msg.text}</p>}
    </details>
  );
}
