"use client";

// 호봉표 '표 보기' — 실제 급여표(공립청소년수련시설 임금권고안)처럼 급수(가로) × 호봉(세로).
//   * 계산은 lib/salaryMatrix(인쇄·엑셀과 같은 규칙). 칸 = 그 적용일 기준 단가, 없으면 '—'.
//   * 적용일이 여러 개인 해는 위 탭으로 고릅니다(기본 = 오늘 적용 중).
//   * 칸을 누르면 그 칸 금액을 고칩니다 — 저장은 기존 saveGradeRow(같은 권한). 그 적용일에 행이 없던 칸이면
//     그 적용일로 새 행이 생깁니다(앞 적용일 단가는 그대로 이력).
//   * 머리 행·첫 열 고정, 마우스 올린 행·열 옅게, 짝수 행 줄무늬. 칸에 마우스를 올리면 그 칸 직원 수
//     (이름은 인사 파일 열람 권한이 있을 때만 서버가 내려줌).
import { useEffect, useMemo, useState, useTransition } from "react";
import { getGradeMatrixData, saveGradeRow } from "@/app/(app)/hr/salary/actions";
import {
  buildGradeMatrix,
  cellKey,
  defaultDate,
  fmtWon,
  fmtYoy,
  headcountMonth,
  headcounts,
  yearDates,
  yoyDiff,
  type GradeMatrix as Matrix,
} from "@/lib/salaryMatrix";
import { btnSecondary, cardCls, noticeError, noticeSuccess } from "@/lib/ui";

type Data = Awaited<ReturnType<typeof getGradeMatrixData>>;

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

// 인쇄 — A4 가로 한 장. 화면과 같은 모양의 표만 새 창에 그려 인쇄합니다.
function printMatrix(year: number, m: Matrix, opts: { yoy: boolean; changed: boolean }) {
  const w = window.open("", "_blank", "width=1100,height=800");
  if (!w) return;
  const rowsH = m.steps
    .map((s) => {
      const tds = m.grades
        .map((g) => {
          const c = m.cells[cellKey(g, s)];
          if (!c || c.base == null) return `<td class="na">—</td>`;
          const y = opts.yoy ? yoyDiff(c.base, c.prevYearBase) : null;
          return `<td class="${opts.changed && c.changed ? "chg" : ""}">${fmtWon(c.base)}${y ? `<small>${escapeHtml(fmtYoy(y))}</small>` : ""}</td>`;
        })
        .join("");
      return `<tr><th>${s}</th>${tds}</tr>`;
    })
    .join("");
  const fs = opts.yoy ? 7 : 8.5;
  w.document.write(`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>${year}년 호봉표</title><style>
@page { size: A4 landscape; margin: 8mm; }
body { font-family: "Malgun Gothic", "Apple SD Gothic Neo", sans-serif; margin: 0; color: #111; }
h1 { font-size: 13pt; margin: 0 0 1mm; } p { font-size: 8pt; margin: 0 0 2mm; color: #444; }
table { border-collapse: collapse; width: 100%; table-layout: fixed; font-size: ${fs}pt; }
th, td { border: 0.6pt solid #888; padding: 0.4mm 1.2mm; text-align: right; font-variant-numeric: tabular-nums; }
thead th { background: #e8edf3; text-align: center; } tbody th { background: #f3f5f8; text-align: center; width: 9mm; }
tbody tr:nth-child(even) td { background: #fafafa; } td.na { color: #999; text-align: center; }
td.chg { background: #fff3c4 !important; font-weight: 700; } small { display: block; font-size: ${fs - 1.5}pt; color: #555; font-weight: 400; }
</style></head><body><h1>${year}년 호봉표 (기본급 월액, 원)</h1><p>적용일 ${escapeHtml(m.date)}${opts.changed ? " · 노란 칸 = 앞 적용일보다 바뀐 칸" : ""}${opts.yoy ? " · 칸 아래 = 전년 대비 인상액(인상률)" : ""}</p>
<table><thead><tr><th>호봉</th>${m.grades.map((g) => `<th>${escapeHtml(g)}</th>`).join("")}</tr></thead><tbody>${rowsH}</tbody></table>
<script>window.onload = function () { window.print(); };</script></body></html>`);
  w.document.close();
}

export default function GradeMatrix({ year, onSaved }: { year: number; onSaved: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [showChanged, setShowChanged] = useState(false);
  const [showYoy, setShowYoy] = useState(false);
  const [hover, setHover] = useState<{ g: string; s: number } | null>(null);
  const [editKey, setEditKey] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [loadedYear, setLoadedYear] = useState<number | null>(null);

  function load(keepDate: string | null) {
    start(async () => {
      try {
        const d = await getGradeMatrixData(year);
        setData(d);
        setLoadError(null);
        setLoadedYear(year);
        const dates = yearDates(d.rows);
        setDate(keepDate && dates.includes(keepDate) ? keepDate : defaultDate(dates, d.today));
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : "호봉표를 불러오지 못했습니다.");
      }
    });
  }

  useEffect(() => {
    if (loadedYear !== year) load(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year]);

  const dates = useMemo(() => (data ? yearDates(data.rows) : []), [data]);
  const matrix = useMemo(
    () => (data && date ? buildGradeMatrix(data.rows, data.prevYearRows, date) : null),
    [data, date],
  );
  const heads = useMemo(
    () => (data && date ? headcounts(data.profiles, headcountMonth(year, date, data.today, yearDates(data.rows))) : new Map<string, { count: number; names: string[] }>()),
    [data, date, year],
  );
  const hasPrevYear = (data?.prevYearRows.length ?? 0) > 0;
  const changedCount = matrix ? Object.values(matrix.cells).filter((c) => c.changed).length : 0;

  function beginEdit(g: string, s: number) {
    const c = matrix?.cells[cellKey(g, s)];
    setMsg(null);
    setEditKey(cellKey(g, s));
    setEditValue(c?.base != null ? String(c.base) : "");
  }

  function saveEdit() {
    if (!matrix || !editKey || !date) return;
    const c = matrix.cells[editKey];
    const base = Number(editValue.replace(/[,\s원]/g, ""));
    if (!Number.isFinite(base) || base < 0 || editValue.trim() === "") {
      setMsg({ ok: false, text: "금액을 숫자로 입력해 주세요." });
      return;
    }
    start(async () => {
      const res = await saveGradeRow({ id: c.rowId, year, grade: c.grade, step: c.step, base_salary: base, effective_from: date });
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      setEditKey(null);
      setMsg({ ok: true, text: `${c.grade} ${c.step}호봉을 ${fmtWon(base)}원으로 저장했습니다(적용일 ${date}).` });
      load(date);
      onSaved();
    });
  }

  const hoverInfo = (() => {
    if (!hover || !matrix) return null;
    const k = cellKey(hover.g, hover.s);
    const c = matrix.cells[k];
    const h = heads.get(k);
    const who = h ? `직원 ${h.count}명${h.names.length > 0 ? `: ${h.names.join(", ")}` : ""}` : "직원 없음";
    return `${hover.g} ${hover.s}호봉 — ${c?.base != null ? `${fmtWon(c.base)}원` : "단가 없음"} · ${who}`;
  })();

  return (
    <section className={cardCls}>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h3 className="text-sm font-bold text-ink">{year}년 호봉표</h3>
        {dates.length > 1 ? (
          <div role="tablist" aria-label="적용일" className="flex flex-wrap gap-1">
            {dates.map((d) => (
              <button
                key={d}
                type="button"
                role="tab"
                aria-selected={d === date}
                onClick={() => {
                  setDate(d);
                  setEditKey(null);
                }}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  d === date ? "border-navy bg-navy text-white" : "border-line bg-card text-ink-body hover:border-navy"
                }`}
              >
                {d} 적용{data && d === defaultDate(dates, data.today) ? " (현재)" : ""}
              </button>
            ))}
          </div>
        ) : (
          date && <span className="text-xs text-ink-muted">적용일 {date}</span>
        )}
        <label className="flex items-center gap-1.5 text-xs text-ink-body">
          <input type="checkbox" checked={showChanged} onChange={(e) => setShowChanged(e.target.checked)} />
          변경된 칸만 표시{matrix ? ` (${changedCount})` : ""}
        </label>
        <label className={`flex items-center gap-1.5 text-xs ${hasPrevYear ? "text-ink-body" : "text-ink-hint"}`} title={hasPrevYear ? undefined : `${year - 1}년 호봉표가 없어 비교할 수 없습니다.`}>
          <input type="checkbox" checked={showYoy} disabled={!hasPrevYear} onChange={(e) => setShowYoy(e.target.checked)} />
          전년 대비{hasPrevYear ? "" : " (전년 표 없음)"}
        </label>
        <div className="ml-auto flex gap-2">
          <button type="button" className={btnSecondary} disabled={!matrix} onClick={() => matrix && printMatrix(year, matrix, { yoy: showYoy, changed: showChanged })}>
            🖨 인쇄
          </button>
          {date && (
            <a
              className={btnSecondary}
              href={`/hr/salary/grade-excel?${new URLSearchParams({ year: String(year), date, yoy: showYoy ? "1" : "0", changed: showChanged ? "1" : "0" }).toString()}`}
            >
              ⬇ 엑셀
            </a>
          )}
        </div>
      </div>

      {msg && <p className={`mb-3 ${msg.ok ? noticeSuccess : noticeError}`}>{msg.text}</p>}
      {loadError && <p className={`mb-3 ${noticeError}`}>{loadError}</p>}

      {!matrix ? (
        <p className="py-8 text-center text-sm text-ink-hint">{pending ? "불러오는 중…" : `${year}년 호봉표가 비어 있습니다. '목록 보기'에서 추가하세요.`}</p>
      ) : (
        <>
          <p className="mb-1.5 min-h-5 text-xs text-ink-muted" aria-live="polite">
            {hoverInfo ?? "칸을 누르면 금액을 고칩니다. 칸 왼쪽 위 점 = 그 급수·호봉 직원이 있는 칸."}
          </p>
          <div className="max-h-[72vh] overflow-auto rounded-lg border border-line" onMouseLeave={() => setHover(null)}>
            <table className="w-full min-w-[760px] table-fixed border-separate border-spacing-0 text-[13px]">
              <thead>
                <tr>
                  <th className="sticky left-0 top-0 z-30 w-16 border-b border-r border-line bg-navy-soft px-2 py-2 text-center text-xs font-bold text-navy">
                    호봉
                  </th>
                  {matrix.grades.map((g) => (
                    <th
                      key={g}
                      scope="col"
                      className={`sticky top-0 z-20 border-b border-line px-2 py-2 text-center text-sm font-bold ${
                        hover?.g === g ? "bg-brand-blue-soft text-brand-blue" : "bg-navy-soft text-navy"
                      }`}
                    >
                      {g}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrix.steps.map((s, i) => {
                  const zebra = i % 2 === 1;
                  const rowHover = hover?.s === s;
                  return (
                    <tr key={s}>
                      <th
                        scope="row"
                        className={`sticky left-0 z-10 border-b border-r border-line px-2 py-1.5 text-center text-xs font-bold ${
                          rowHover ? "bg-brand-blue-soft text-brand-blue" : zebra ? "bg-surface text-ink-body" : "bg-card text-ink-body"
                        }`}
                      >
                        {s}
                      </th>
                      {matrix.grades.map((g) => {
                        const k = cellKey(g, s);
                        const c = matrix.cells[k];
                        const h = heads.get(k);
                        const colHover = hover?.g === g;
                        const isHover = rowHover && colHover;
                        const y = showYoy && c ? yoyDiff(c.base, c.prevYearBase) : null;
                        const bg = isHover
                          ? "bg-brand-blue-soft"
                          : showChanged && c?.changed
                            ? "bg-warning-soft"
                            : rowHover || colHover
                              ? "bg-navy-soft/60"
                              : zebra
                                ? "bg-surface"
                                : "bg-card";
                        const dim = showChanged && !c?.changed;
                        if (editKey === k) {
                          return (
                            <td key={g} className="border-b border-line bg-card p-1">
                              <input
                                autoFocus
                                inputMode="numeric"
                                aria-label={`${g} ${s}호봉 기본급`}
                                value={editValue}
                                onChange={(e) => setEditValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") saveEdit();
                                  if (e.key === "Escape") setEditKey(null);
                                }}
                                className="w-full rounded border border-navy px-1 py-0.5 text-right font-mono text-[13px] focus:outline-none focus:ring-1 focus:ring-navy"
                              />
                              <div className="mt-1 flex justify-end gap-1">
                                <button type="button" disabled={pending} onClick={saveEdit} className="rounded bg-navy px-1.5 py-0.5 text-[11px] font-semibold text-white">
                                  저장
                                </button>
                                <button type="button" onClick={() => setEditKey(null)} className="rounded border border-line px-1.5 py-0.5 text-[11px] text-ink-muted">
                                  취소
                                </button>
                              </div>
                            </td>
                          );
                        }
                        return (
                          <td key={g} className={`relative border-b border-line p-0 ${bg}`} onMouseEnter={() => setHover({ g, s })}>
                            <button
                              type="button"
                              onClick={() => beginEdit(g, s)}
                              onFocus={() => setHover({ g, s })}
                              title={`${g} ${s}호봉${h ? ` · 직원 ${h.count}명${h.names.length > 0 ? `(${h.names.join(", ")})` : ""}` : ""}${
                                c && c.base != null && !c.rowId ? " · 이 적용일엔 앞 단가가 이어짐(고치면 이 적용일로 새 단가)" : ""
                              }`}
                              className={`block w-full px-2 py-1.5 text-right font-mono tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-navy ${
                                c?.base == null ? "text-center text-ink-hint" : dim ? "text-ink-hint" : c.changed && showChanged ? "font-bold text-ink" : "text-ink"
                              }`}
                            >
                              {h && <span aria-hidden className="absolute left-1 top-1 h-1.5 w-1.5 rounded-full bg-brand-blue" />}
                              {c?.base != null ? fmtWon(c.base) : "—"}
                              {y && <span className={`block text-[10px] font-normal ${y.diff > 0 ? "text-stamp" : "text-ink-muted"}`}>{fmtYoy(y)}</span>}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-ink-hint">
            단위 원(월 기본급). 직원 수는 {data && date ? `${headcountMonth(year, date, data.today, dates)}월` : ""} 기준 직원별 급여 설정에서 셉니다
            {data?.canSeeNames ? "" : "(이름은 인사 파일 열람 권한이 있어야 보입니다)"}.
          </p>
        </>
      )}
    </section>
  );
}
