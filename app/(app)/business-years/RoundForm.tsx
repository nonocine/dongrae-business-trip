"use client";

// 회차 입력 칸 — 새 회차 만들기(회차 탭)와 회차 상세 [개요] 수정이 함께 씁니다.
//   기관은 거래처(business_partners)에서 찾아 고르거나, 목록에 없으면 이름만 직접 적습니다.
import { useEffect, useMemo, useState } from "react";
import { inputCls, labelCls } from "@/lib/ui";
import {
  COUNT_MODES,
  ROUND_STATUSES,
  type PartnerOption,
  type Round,
  type RoundInput,
} from "@/lib/businessRoundOptions";
import { won } from "@/lib/businessYearOptions";
import { getPartnerOptions } from "./roundActions";
import { MoneyInput, digitsOf } from "./shared";

export type RoundForm = {
  title: string;
  start_date: string;
  end_date: string;
  place: string;
  partner_id: string;
  partner_name: string;
  target_text: string;
  count_mode: string;
  planned_participants: string;
  unit_fee: string;
  planned_revenue: string;
  planned_expense: string;
  status: string;
  note: string;
};

export const EMPTY_ROUND_FORM: RoundForm = {
  title: "",
  start_date: "",
  end_date: "",
  place: "",
  partner_id: "",
  partner_name: "",
  target_text: "",
  count_mode: "roster",
  planned_participants: "",
  unit_fee: "",
  planned_revenue: "",
  planned_expense: "",
  status: "planned",
  note: "",
};

export function roundFormOf(r: Round): RoundForm {
  return {
    title: r.title,
    start_date: r.start_date ?? "",
    end_date: r.end_date ?? "",
    place: r.place ?? "",
    partner_id: r.partner_id ?? "",
    partner_name: r.partner_name ?? "",
    target_text: r.target_text ?? "",
    count_mode: r.count_mode,
    planned_participants: digitsOf(r.planned_participants),
    unit_fee: digitsOf(r.unit_fee),
    planned_revenue: digitsOf(r.planned_revenue),
    planned_expense: digitsOf(r.planned_expense),
    status: r.status,
    note: r.note ?? "",
  };
}

export function roundInputOf(f: RoundForm, withStatus: boolean): RoundInput {
  return {
    title: f.title,
    start_date: f.start_date || null,
    end_date: f.end_date || null,
    place: f.place || null,
    partner_id: f.partner_id || null,
    partner_name: f.partner_name || null,
    target_text: f.target_text || null,
    count_mode: f.count_mode,
    planned_participants: f.planned_participants || null,
    unit_fee: f.unit_fee || null,
    planned_revenue: f.planned_revenue || null,
    planned_expense: f.planned_expense || null,
    ...(withStatus ? { status: f.status, note: f.note || null } : {}),
  };
}

export default function RoundFields({
  form,
  set,
  withStatus,
  hasData,
}: {
  form: RoundForm;
  set: <K extends keyof RoundForm>(k: K, v: RoundForm[K]) => void;
  withStatus: boolean;
  // 이미 명단·인원 자료가 있으면 방식 바꾸기 전에 안내합니다.
  hasData?: boolean;
}) {
  const fee = Number(form.unit_fee || 0);
  const people = Number(form.planned_participants || 0);
  const suggested = fee > 0 && people > 0 ? fee * people : 0;

  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      <label className={`${labelCls} md:col-span-2`}>
        회차 제목 (필수)
        <input className={inputCls} value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="예: ○○중 1학년 진로체험" />
      </label>
      <label className={labelCls}>
        시작 날짜
        <input
          type="date"
          className={inputCls}
          value={form.start_date}
          onChange={(e) => {
            set("start_date", e.target.value);
            if (!form.end_date || form.end_date < e.target.value) set("end_date", e.target.value);
          }}
        />
      </label>
      <label className={labelCls}>
        끝 날짜 (하루면 같은 날)
        <input type="date" className={inputCls} value={form.end_date} min={form.start_date || undefined} onChange={(e) => set("end_date", e.target.value)} />
      </label>
      <label className={labelCls}>
        장소
        <input className={inputCls} value={form.place} onChange={(e) => set("place", e.target.value)} placeholder="예: 센터 3층 강당" />
      </label>
      <PartnerPicker
        partnerId={form.partner_id}
        partnerName={form.partner_name}
        onChange={(id, name) => {
          set("partner_id", id);
          set("partner_name", name);
        }}
      />
      <label className={labelCls}>
        대상
        <input className={inputCls} value={form.target_text} onChange={(e) => set("target_text", e.target.value)} placeholder="예: 중학교 1학년 4개 반" />
      </label>
      <fieldset className="text-xs font-medium text-ink-muted">
        <legend>인원 세는 방식</legend>
        <div className="mt-1 flex flex-wrap gap-3 text-sm text-ink-body">
          {COUNT_MODES.map((m) => (
            <label key={m.value} className="flex items-center gap-1.5">
              <input type="radio" name="count_mode" value={m.value} checked={form.count_mode === m.value} onChange={() => set("count_mode", m.value)} />
              {m.label}
            </label>
          ))}
        </div>
        <span className="mt-1 block text-[11px] font-normal text-ink-hint">
          명단형 = 참여자 이름을 올리고 출석 체크 · 인원수형 = 일정마다 청소년·성인 남녀 숫자만
          {hasData ? " (바꿔도 이미 넣은 명단·숫자는 지워지지 않습니다)" : ""}
        </span>
      </fieldset>
      <label className={labelCls}>
        예정 인원(명)
        <MoneyInput value={form.planned_participants} onChange={(v) => set("planned_participants", v)} />
      </label>
      <label className={labelCls}>
        1인 참가비(원)
        <MoneyInput value={form.unit_fee} onChange={(v) => set("unit_fee", v)} />
      </label>
      <label className={labelCls}>
        예정 수입(원)
        <MoneyInput value={form.planned_revenue} onChange={(v) => set("planned_revenue", v)} />
        {suggested > 0 && String(suggested) !== form.planned_revenue && (
          <button type="button" className="mt-1 text-[11px] text-navy hover:underline" onClick={() => set("planned_revenue", String(suggested))}>
            참가비 × 인원 = {won(suggested)}원 넣기
          </button>
        )}
      </label>
      <label className={labelCls}>
        예정 지출(원)
        <MoneyInput value={form.planned_expense} onChange={(v) => set("planned_expense", v)} />
      </label>
      {withStatus && (
        <>
          <label className={labelCls}>
            상태
            <select className={inputCls} value={form.status} onChange={(e) => set("status", e.target.value)}>
              {ROUND_STATUSES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className={`${labelCls} md:col-span-2`}>
            메모
            <textarea className={inputCls} rows={3} value={form.note} onChange={(e) => set("note", e.target.value)} />
          </label>
        </>
      )}
    </div>
  );
}

// 기관 — 이름을 치면 거래처 목록에서 찾아 보여 줍니다. 고르지 않고 그대로 두면 '직접 입력'.
function PartnerPicker({
  partnerId,
  partnerName,
  onChange,
}: {
  partnerId: string;
  partnerName: string;
  onChange: (id: string, name: string) => void;
}) {
  const [partners, setPartners] = useState<PartnerOption[] | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    getPartnerOptions().then((res) => {
      if (alive) setPartners(res.ok ? res.partners : []);
    });
    return () => {
      alive = false;
    };
  }, []);
  const key = partnerName.trim().toLowerCase().replace(/\s+/g, "");
  const hits = useMemo(() => {
    if (!partners || !key) return [];
    return partners.filter((p) => p.name.toLowerCase().replace(/\s+/g, "").includes(key)).slice(0, 8);
  }, [partners, key]);

  return (
    <div className="relative">
      <label className={labelCls}>
        기관 (거래처에서 찾기 또는 직접 입력)
        <input
          className={inputCls}
          value={partnerName}
          onChange={(e) => {
            onChange("", e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          placeholder="예: ○○중학교"
          autoComplete="off"
        />
      </label>
      <span className="mt-1 block text-[11px] text-ink-hint">
        {partnerId ? "거래처에 등록된 기관입니다." : partnerName.trim() ? "직접 입력 — 거래처와 연결되지 않습니다." : ""}
      </span>
      {open && !partnerId && hits.length > 0 && (
        <ul className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-lg border border-line bg-card shadow-lg">
          {hits.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-surface"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange(p.id, p.name);
                  setOpen(false);
                }}
              >
                <span>{p.name}</span>
                <span className="text-[11px] text-ink-hint">{p.category}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
