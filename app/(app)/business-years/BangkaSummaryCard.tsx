"use client";

// 방과후아카데미(방카) 연도 요약 — '방과후아카데미 이음Z음' 연도별 사업 상세에만 나오는 읽기 전용 카드.
//   숫자만(이름·명단 없음). 출석률은 결석 신고 기준(lib/bangkaYearSummary 설명).
import { useEffect, useState } from "react";
import Link from "next/link";
import { cardCls } from "@/lib/ui";
import type { BangkaYearSummary } from "@/lib/bangkaYearSummary";
import { getBangkaYearSummary } from "./linkActions";

export default function BangkaSummaryCard({ year }: { year: number }) {
  const [state, setState] = useState<{ year: number; summary: BangkaYearSummary | null; error: string | null } | null>(null);

  useEffect(() => {
    let alive = true;
    getBangkaYearSummary(year).then((r) => {
      if (!alive) return;
      setState(r.ok ? { year, summary: r.summary, error: null } : { year, summary: null, error: r.message });
    });
    return () => {
      alive = false;
    };
  }, [year]);

  const s = state?.year === year ? state.summary : null;
  const error = state?.year === year ? state.error : null;
  return (
    <section className={cardCls} aria-label="방과후아카데미 요약">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-bold text-ink">방카(방과후아카데미) {year}년 요약</h3>
        <Link href="/bangka/members" className="text-xs text-navy hover:underline">
          방카 화면 열기 →
        </Link>
      </div>
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
      {!s && !error && <p className="mt-2 text-sm text-ink-hint">불러오는 중…</p>}
      {s && (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="그해 학생" value={`${s.students}명`} sub={`이음 ${s.byClass.ieum} · 지음 ${s.byClass.jieum}${s.byClass.other ? ` · 기타 ${s.byClass.other}` : ""}`} />
            <Stat label="지금 재원" value={`${s.activeNow}명`} />
            <Stat label="수업일" value={`${s.classDays}일`} sub={`학생 수업일 합 ${s.studentDays.toLocaleString()}`} />
            <Stat
              label="출석률(결석 신고 기준)"
              value={s.attendanceRate == null ? "—" : `${s.attendanceRate}%`}
              sub={`승인된 결석 ${s.approvedAbsences}건 · ${s.absentDays}일`}
            />
          </dl>
          <p className="mt-2 text-[11px] leading-relaxed text-ink-hint">
            방카는 학생별 출석부가 없어 승인된 결석 신고만 빼고 계산합니다(신고 안 한 결석은 반영 안 됨). 읽기 전용 · 사업실적에 더해지지 않습니다.
          </p>
        </>
      )}
    </section>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-line px-3 py-2">
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="mt-0.5 text-lg font-bold tabular-nums text-ink">{value}</dd>
      {sub && <dd className="text-[11px] text-ink-hint">{sub}</dd>}
    </div>
  );
}
