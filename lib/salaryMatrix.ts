// 호봉표 '표 보기' — 급수(가로) × 호봉(세로) 판. 화면·인쇄·엑셀이 같은 계산을 씁니다(순수 함수, 클라이언트 가능).
//   * 칸 값 = 그 적용일 기준 단가: 같은 급수·호봉 행 중 effective_from <= 적용일 인 것 가운데 가장 늦은 것
//     (명세서 계산 pickEffectiveBase 와 같은 규칙 — 연중 변경분이 일부 칸만 있어도 나머지는 앞 단가가 이어짐).
//   * 변경된 칸 = 바로 앞 적용일(같은 해) 기준 값과 다른 칸. 그 해 첫 적용일이면 전년 마지막 단가와 비교.
//   * 전년 대비 = 전년 마지막 적용일 기준 값과의 차액·비율.
import { gradeSortKey } from "@/lib/salary";

export type GradeCellRow = { id: string; grade: string; step: number; base_salary: number; effective_from: string };

export const DEFAULT_GRADES = ["1급", "2급", "3급", "4급", "5급", "6급", "7급"];

export type MatrixCell = {
  grade: string;
  step: number;
  base: number | null; // 없는 칸 null('—')
  rowId: string | null; // 그 적용일에 딱 맞는 행이면 id(수정), 아니면 null(그 적용일로 새 행)
  changed: boolean;
  prevYearBase: number | null;
};

export type GradeMatrix = {
  grades: string[];
  steps: number[];
  date: string;
  cells: Record<string, MatrixCell>; // key = cellKey(grade, step)
};

export function cellKey(grade: string, step: number): string {
  return `${grade}|${step}`;
}

export function yearDates(rows: { effective_from: string }[]): string[] {
  return [...new Set(rows.map((r) => r.effective_from).filter(Boolean))].sort();
}

// 적용일 기준 단가 한 벌 — key → 행.
export function asOf(rows: GradeCellRow[], date: string): Map<string, GradeCellRow> {
  const out = new Map<string, GradeCellRow>();
  for (const r of rows) {
    if (!r.effective_from || r.effective_from > date) continue;
    const k = cellKey(r.grade, r.step);
    const cur = out.get(k);
    if (!cur || cur.effective_from < r.effective_from) out.set(k, r);
  }
  return out;
}

export function buildGradeMatrix(rows: GradeCellRow[], prevYearRows: GradeCellRow[], date: string): GradeMatrix {
  const dates = yearDates(rows);
  const now = asOf(rows, date);
  const idx = dates.indexOf(date);
  const prevYearLast = yearDates(prevYearRows).pop();
  const prevYear = prevYearLast ? asOf(prevYearRows, prevYearLast) : new Map<string, GradeCellRow>();
  // 바로 앞 적용일(같은 해) — 없으면 전년 마지막.
  const before = idx > 0 ? asOf(rows, dates[idx - 1]) : prevYear;

  const grades = [...new Set([...DEFAULT_GRADES, ...rows.map((r) => r.grade)])].sort(
    (a, b) => gradeSortKey(a) - gradeSortKey(b) || a.localeCompare(b, "ko"),
  );
  const maxStep = Math.max(0, ...rows.map((r) => r.step));
  const minStep = rows.length > 0 ? Math.min(...rows.map((r) => r.step)) : 1;
  const steps: number[] = [];
  for (let s = Math.min(1, minStep); s <= maxStep; s++) steps.push(s);

  const cells: Record<string, MatrixCell> = {};
  for (const g of grades) {
    for (const s of steps) {
      const k = cellKey(g, s);
      const r = now.get(k);
      const b = before.get(k);
      cells[k] = {
        grade: g,
        step: s,
        base: r ? r.base_salary : null,
        rowId: r && r.effective_from === date ? r.id : null,
        changed: !!r && !!b && b.base_salary !== r.base_salary,
        prevYearBase: prevYear.get(k)?.base_salary ?? null,
      };
    }
  }
  return { grades, steps, date, cells };
}

// 전년 대비 — 차액·비율(소수 1자리). 어느 한쪽이 없으면 null.
export function yoyDiff(base: number | null, prev: number | null): { diff: number; pct: number } | null {
  if (base == null || prev == null || prev === 0) return null;
  const diff = base - prev;
  return { diff, pct: Math.round((diff / prev) * 1000) / 10 };
}

export function fmtWon(n: number): string {
  return n.toLocaleString("ko-KR");
}

export function fmtYoy(d: { diff: number; pct: number }): string {
  const sign = d.diff > 0 ? "+" : d.diff < 0 ? "−" : "±";
  return `${sign}${fmtWon(Math.abs(d.diff))} (${sign}${Math.abs(d.pct).toFixed(1)}%)`;
}

// 기본 적용일 — 오늘 기준 적용 중인 것(없으면 첫 적용일).
export function defaultDate(dates: string[], today: string): string | null {
  if (dates.length === 0) return null;
  const valid = dates.filter((d) => d <= today);
  return valid.length > 0 ? valid[valid.length - 1] : dates[0];
}

// 그 칸 직원 수를 셀 기준 달 — 올해 오늘 적용 중인 표를 보면 이번 달, 아니면 그 적용일의 달.
export function headcountMonth(year: number, date: string, today: string, dates: string[]): number {
  const isCurrent = today.slice(0, 4) === String(year) && defaultDate(dates, today) === date;
  return isCurrent ? Number(today.slice(5, 7)) : Number(date.slice(5, 7));
}

export type ProfileCell = { grade: string; step: number; start_month: number; end_month: number | null; name: string | null };

export function headcounts(profiles: ProfileCell[], month: number): Map<string, { count: number; names: string[] }> {
  const out = new Map<string, { count: number; names: string[] }>();
  for (const p of profiles) {
    if (p.start_month > month || (p.end_month ?? 12) < month) continue;
    const k = cellKey(p.grade, p.step);
    const cur = out.get(k) ?? { count: 0, names: [] };
    cur.count += 1;
    if (p.name) cur.names.push(p.name);
    out.set(k, cur);
  }
  return out;
}
