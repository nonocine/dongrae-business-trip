import ExcelJS from "exceljs";
import { getGradeMatrixData } from "@/app/(app)/hr/salary/actions";
import { resolveSalaryAccess } from "@/lib/salaryAccess";
import { buildGradeMatrix, cellKey, defaultDate, fmtYoy, yearDates, yoyDiff } from "@/lib/salaryMatrix";

// 호봉표 엑셀 — 화면 '표 보기'와 같은 모양(가로 급수 · 세로 호봉). 급여 기준 관리와 같은 권한(라우트에서 다시 확인).
//   ?year=2026&date=2026-08-01&yoy=1&changed=1 — yoy 면 호봉마다 아래 줄에 전년 대비, changed 면 바뀐 칸 노랑.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!(await resolveSalaryAccess().catch(() => null))) return new Response("권한이 없습니다.", { status: 403 });
  const url = new URL(request.url);
  const year = Number(url.searchParams.get("year"));
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return new Response("연도가 올바르지 않습니다.", { status: 400 });
  const yoy = url.searchParams.get("yoy") === "1";
  const changed = url.searchParams.get("changed") === "1";

  const d = await getGradeMatrixData(year);
  const dates = yearDates(d.rows);
  const want = url.searchParams.get("date") ?? "";
  const date = dates.includes(want) ? want : defaultDate(dates, d.today);
  if (!date) return new Response(`${year}년 호봉표가 없습니다.`, { status: 404 });
  const m = buildGradeMatrix(d.rows, d.prevYearRows, date);

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(`${year} 호봉표`, {
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 1, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } },
  });
  ws.addRow([`${year}년 호봉표 (기본급 월액, 원)`]).font = { bold: true, size: 14 };
  ws.addRow([`적용일 ${date}${changed ? " · 노란 칸 = 앞 적용일보다 바뀐 칸" : ""}${yoy ? " · 호봉 아래 줄 = 전년 대비 인상액(인상률)" : ""}`]);
  ws.addRow([]);
  const border = { top: { style: "thin" as const }, bottom: { style: "thin" as const }, left: { style: "thin" as const }, right: { style: "thin" as const } };
  const head = ws.addRow(["호봉", ...m.grades]);
  const headRow = head.number;
  head.font = { bold: true };
  head.alignment = { horizontal: "center" };
  head.eachCell((c) => {
    c.border = border;
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EDF3" } };
  });

  m.steps.forEach((s, i) => {
    const row = ws.addRow([s, ...m.grades.map((g) => m.cells[cellKey(g, s)]?.base ?? "—")]);
    row.getCell(1).alignment = { horizontal: "center" };
    row.getCell(1).font = { bold: true };
    row.eachCell((c, col) => {
      c.border = border;
      if (col > 1) {
        c.numFmt = "#,##0";
        c.alignment = { horizontal: typeof c.value === "number" ? "right" : "center" };
        const cell = m.cells[cellKey(m.grades[col - 2], s)];
        if (changed && cell?.changed) {
          c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF3C4" } };
          c.font = { bold: true };
        } else if (i % 2 === 1) {
          c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF7F7F7" } };
        }
      }
    });
    if (yoy) {
      const sub = ws.addRow([
        "전년 대비",
        ...m.grades.map((g) => {
          const c = m.cells[cellKey(g, s)];
          const y = c ? yoyDiff(c.base, c.prevYearBase) : null;
          return y ? fmtYoy(y) : "";
        }),
      ]);
      sub.font = { size: 8, color: { argb: "FF666666" } };
      sub.eachCell((c, col) => {
        c.border = border;
        c.alignment = { horizontal: col === 1 ? "center" : "right" };
      });
    }
  });
  ws.columns.forEach((c, i) => (c.width = i === 0 ? 9 : yoy ? 18 : 13));
  ws.views = [{ state: "frozen", xSplit: 1, ySplit: headRow }];

  const buf = await wb.xlsx.writeBuffer();
  const filename = `호봉표_${year}_${date}.xlsx`;
  return new Response(buf, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store",
    },
  });
}
