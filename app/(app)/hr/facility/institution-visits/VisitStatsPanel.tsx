// 기관방문 대장 › 통계 — 연도별(서버에서 그림, 클라이언트 코드 없음).
//   기준: 방문함(visited)만 실적. 방문일이 지났는데 정리 안 된 건 '미확인'으로 따로. 시험·취소 제외.
//   막대는 CSS 폭(월별 건수) — 숫자는 표에 그대로 있습니다.

import type { VisitYearStats } from "@/lib/erp/institutionStats";
import { btnSecondary, cardCls, inputCls, tableHeadCls, tableRowCls } from "@/lib/ui";

const fmt = new Intl.NumberFormat("ko-KR");
const pct = (r: number | null) => (r == null ? "-" : `${Math.round(r * 1000) / 10}%`);

export default function VisitStatsPanel({
  stats,
  years,
  rentalDates,
  ledgerOnlyDates,
}: {
  stats: VisitYearStats;
  years: number[];
  rentalDates: { date: string; rooms: number; persons: number; visits: string[] }[];
  ledgerOnlyDates: string[];
}) {
  const maxVisits = Math.max(1, ...stats.months.map((m) => m.visits + m.unconfirmed));
  const card = (label: string, value: string, hint?: string) => (
    <div className="rounded-lg border border-line bg-card px-3 py-2">
      <p className="text-[11px] text-ink-muted">{label}</p>
      <p className="text-lg font-bold text-ink">{value}</p>
      {hint && <p className="text-[10px] text-ink-hint">{hint}</p>}
    </div>
  );
  const matched = rentalDates.filter((d) => d.visits.length > 0).length;

  return (
    <div className="space-y-3">
      <section className={cardCls}>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <form method="get" className="flex items-end gap-2" aria-label="통계 연도">
            <input type="hidden" name="tab" value="stats" />
            <label className="text-xs text-ink-muted">
              연도
              <select name="year" defaultValue={String(stats.year)} className={`${inputCls} mt-0.5 w-24`}>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className={btnSecondary}>
              보기
            </button>
          </form>
          <a href={`/hr/facility/institution-visits/export?year=${stats.year}`} className={btnSecondary}>
            엑셀 내려받기
          </a>
        </div>
        <p className="mb-2 text-[11px] text-ink-hint">
          실적 기준은 &lsquo;방문함&rsquo;만입니다. 방문일이 지났는데 아직 &lsquo;예정&rsquo;인 신청은 미확인으로 따로 셉니다. 시험 신청·취소는 뺍니다.
          방문률 = 방문함 ÷ (방문일이 지난 신청 중 시험·취소 제외). 청소년 = 기관 유형 학교·대학(사업실적·대관 실적과 같은 기준), 나머지는 기타.
        </p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {card("방문함", `${fmt.format(stats.visited)}건`, `${fmt.format(stats.visitedPersons)}명(청소년 ${fmt.format(stats.youthPersons)} · 기타 ${fmt.format(stats.otherPersons)})`)}
          {card("미확인", `${fmt.format(stats.unconfirmed)}건`, "지난 방문 · 상태 정리 필요")}
          {card("방문률", pct(stats.visitRate), `노쇼 ${stats.noShow} · 미확인 ${stats.unconfirmed} 포함 분모`)}
          {card("신청", `${fmt.format(stats.applications)}건`, `예정 ${stats.upcoming} · 취소 ${stats.cancelled} · 시험 ${stats.test}`)}
        </div>
      </section>

      <section className={cardCls}>
        <h3 className="mb-2 text-sm font-bold text-navy">{stats.year}년 월별</h3>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-sm">
            <thead>
              <tr className={tableHeadCls}>
                <th className="px-2 py-1.5 text-left">월</th>
                <th className="px-2 py-1.5 text-right">방문(건)</th>
                <th className="px-2 py-1.5 text-right">인원(명)</th>
                <th className="px-2 py-1.5 text-right">청소년</th>
                <th className="px-2 py-1.5 text-right">기타</th>
                <th className="px-2 py-1.5 text-right">미확인</th>
                <th className="px-2 py-1.5 text-right">예정</th>
                <th className="w-[40%] px-2 py-1.5 text-left">막대</th>
              </tr>
            </thead>
            <tbody>
              {stats.months.map((m) => (
                <tr key={m.month} className={tableRowCls}>
                  <td className="px-2 py-1.5">{m.month}월</td>
                  <td className="px-2 py-1.5 text-right font-semibold">{m.visits || ""}</td>
                  <td className="px-2 py-1.5 text-right">{m.persons ? fmt.format(m.persons) : ""}</td>
                  <td className="px-2 py-1.5 text-right text-ink-muted">{m.youth ? fmt.format(m.youth) : ""}</td>
                  <td className="px-2 py-1.5 text-right text-ink-muted">{m.other ? fmt.format(m.other) : ""}</td>
                  <td className="px-2 py-1.5 text-right text-warning">{m.unconfirmed || ""}</td>
                  <td className="px-2 py-1.5 text-right text-ink-hint">{m.scheduled || ""}</td>
                  <td className="px-2 py-1.5">
                    <div className="flex h-3 overflow-hidden rounded bg-surface" aria-hidden>
                      <div className="h-full bg-navy" style={{ width: `${(m.visits / maxVisits) * 100}%` }} />
                      <div className="h-full bg-warning/60" style={{ width: `${(m.unconfirmed / maxVisits) * 100}%` }} />
                    </div>
                  </td>
                </tr>
              ))}
              <tr className="font-bold">
                <td className="px-2 py-1.5">합계</td>
                <td className="px-2 py-1.5 text-right">{fmt.format(stats.visited)}</td>
                <td className="px-2 py-1.5 text-right">{fmt.format(stats.visitedPersons)}</td>
                <td className="px-2 py-1.5 text-right">{fmt.format(stats.youthPersons)}</td>
                <td className="px-2 py-1.5 text-right">{fmt.format(stats.otherPersons)}</td>
                <td className="px-2 py-1.5 text-right text-warning">{stats.unconfirmed || ""}</td>
                <td className="px-2 py-1.5 text-right text-ink-hint">{stats.upcoming || ""}</td>
                <td className="px-2 py-1.5 text-[11px] font-normal text-ink-hint">■ 방문함 ■ 미확인</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid gap-3 md:grid-cols-2">
        {[
          { title: "목적별(방문함)", rows: stats.byPurpose.map((x) => ({ k: x.key, c: x.count, p: x.persons })) },
          { title: "기관 유형별(방문함)", rows: stats.byOrgType.map((x) => ({ k: x.key, c: x.count, p: x.persons })) },
        ].map((t) => (
          <section key={t.title} className={cardCls}>
            <h3 className="mb-2 text-sm font-bold text-navy">{t.title}</h3>
            <table className="w-full text-sm">
              <tbody>
                {t.rows.map((r) => (
                  <tr key={r.k} className={tableRowCls}>
                    <td className="px-2 py-1">{r.k}</td>
                    <td className="px-2 py-1 text-right font-semibold">{r.c}건</td>
                    <td className="px-2 py-1 text-right text-ink-muted">{fmt.format(r.p)}명</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>

      <section className={cardCls}>
        <h3 className="mb-2 text-sm font-bold text-navy">자주 온 기관 상위 10(방문함)</h3>
        {stats.topInstitutions.length === 0 ? (
          <p className="py-3 text-center text-sm text-ink-hint">방문함으로 정리된 기관이 없습니다.</p>
        ) : (
          <ol className="space-y-1 text-sm">
            {stats.topInstitutions.map((x, i) => (
              <li key={x.name} className="flex justify-between gap-2 border-b border-line/50 pb-1">
                <span>
                  <span className="mr-1.5 text-ink-hint">{i + 1}.</span>
                  {x.name}
                </span>
                <span className="shrink-0 text-ink-muted">
                  {x.count}회 · {fmt.format(x.persons)}명
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className={cardCls}>
        <h3 className="mb-1 text-sm font-bold text-navy">대관 자료 &lsquo;기관 방문&rsquo; 예약과 대조(읽기만)</h3>
        <p className="mb-2 text-[11px] text-ink-hint">
          홈페이지 대관에 프로그램명 &lsquo;기관 방문 (방문, 회의, 협약 등)&rsquo;으로 잡힌 예약일 {rentalDates.length}일 중 대장에 같은 날 방문이 있는 날 {matched}일.
          대관 예약에는 기관명이 없어 날짜로만 맞춥니다(한 방문이 공간 여러 개를 잡으면 공간 수만큼 예약이 있습니다).
        </p>
        {rentalDates.length === 0 && ledgerOnlyDates.length === 0 ? (
          <p className="py-3 text-center text-sm text-ink-hint">이 해에는 대조할 자료가 없습니다.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-sm">
              <thead>
                <tr className={tableHeadCls}>
                  <th className="px-2 py-1.5 text-left">날짜</th>
                  <th className="px-2 py-1.5 text-right">대관 공간</th>
                  <th className="px-2 py-1.5 text-right">대관 인원</th>
                  <th className="px-2 py-1.5 text-left">기관방문 대장</th>
                </tr>
              </thead>
              <tbody>
                {rentalDates.map((d) => (
                  <tr key={d.date} className={tableRowCls}>
                    <td className="whitespace-nowrap px-2 py-1.5">{d.date}</td>
                    <td className="px-2 py-1.5 text-right">{d.rooms}</td>
                    <td className="px-2 py-1.5 text-right">{d.persons}</td>
                    <td className="px-2 py-1.5">{d.visits.length ? d.visits.join(", ") : <span className="text-ink-hint">대장에 없음</span>}</td>
                  </tr>
                ))}
                {ledgerOnlyDates.map((d) => (
                  <tr key={`l-${d}`} className={`${tableRowCls} text-ink-hint`}>
                    <td className="whitespace-nowrap px-2 py-1.5">{d}</td>
                    <td className="px-2 py-1.5 text-right">-</td>
                    <td className="px-2 py-1.5 text-right">-</td>
                    <td className="px-2 py-1.5">대장에만 있음(대관 &lsquo;기관 방문&rsquo; 예약 없음)</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
