// 사업결과보고서(종합보고서) Word — 센터 양식(김혜지 팀장 6월 결과보고서, #08 12/10).
//   원본 docx 는 한글에서 바꾼 파일이라 틀로 쓰지 않고, 양식 사양서의 값으로 새로 그립니다.
//   자료를 모으고 합산하는 부분(exportData.ts · calculateBusinessReportTotals)은 그대로 두고,
//   이 파일은 문서 모양과 '보고서 안에서 서로 맞아야 하는 숫자'의 계산만 맡습니다.
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeightRule,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlignTable,
  WidthType,
} from "docx";
import {
  calculateBusinessReportTotals,
  type BusinessDetailExportRow,
  type BusinessReportInput,
  type BusinessResultExportRow,
  type CoinPayExportRow,
  type PromotionExportRow,
} from "@/lib/businessResultsExport";
import { SECTION_BANNERS_BASE64 } from "@/lib/businessReportBanners";
import { programNameKey } from "@/lib/businessProgramNames";

// --- 용지·글꼴 ---------------------------------------------------------------
const PAGE = { width: 11906, height: 16838 };
const MARGIN = { top: 1701, bottom: 1134, left: 567, right: 567 };
const BODY_WIDTH = PAGE.width - MARGIN.left - MARGIN.right; // 10772
const BODY_FONT = "KoPubWorld바탕체 Light";
const TITLE_FONT = "HY견고딕";
const fontOf = (name: string) => ({
  ascii: name,
  hAnsi: name,
  eastAsia: name,
  cs: name,
});
const HEADER_FILL = "DFE6F7";
const RULE_COLORS = ["DF483F", "4269A1", "4DBB79", "FCD75C"];
const THIN = { style: BorderStyle.SINGLE, size: 3, color: "000000" };
const THICK = { style: BorderStyle.SINGLE, size: 9, color: "000000" };
const NONE = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };

// mm 열 너비 → dxa. 사양서의 mm 값 비율은 그대로 두고 합계를 본문 폭에 맞춥니다.
function fitWidths(mm: number[]): number[] {
  const sum = mm.reduce((a, b) => a + b, 0);
  const out = mm.map((w) => Math.round((w / sum) * BODY_WIDTH));
  out[out.length - 1] += BODY_WIDTH - out.reduce((a, b) => a + b, 0);
  return out;
}
const repeat = (w: number, n: number) => Array.from({ length: n }, () => w);

// --- 숫자 -------------------------------------------------------------------
const fmt = (n: number | null | undefined) =>
  n == null || Number.isNaN(n) ? "-" : n.toLocaleString("ko-KR");
const times = (n: number) => `${fmt(n)}회`;

// 청/기/계 한 묶음. youth·other 가 null 이면 청/기 구분이 없는 과거 행("-" 표기).
type Trio = { youth: number | null; other: number | null; total: number };
function trio(
  youth: number | undefined,
  other: number | undefined,
  total: number,
): Trio {
  const y = youth ?? 0;
  const o = other ?? 0;
  if (y + o === 0 && total > 0) return { youth: null, other: null, total };
  return { youth: y, other: o, total: y + o };
}
const trioText = (t: Trio) => [fmt(t.youth), fmt(t.other), fmt(t.total)];
function addTrio(a: Trio, b: Trio): Trio {
  return {
    youth: (a.youth ?? 0) + (b.youth ?? 0),
    other: (a.other ?? 0) + (b.other ?? 0),
    total: a.total + b.total,
  };
}
const ZERO: Trio = { youth: 0, other: 0, total: 0 };

// --- 보고서 안에서 서로 맞아야 하는 숫자(사양서 8번) — 모두 여기서만 계산 ----------
// 사업 한 줄의 수치. Ⅰ 요약표의 그 사업 행과 Ⅱ 사업별 표의 합계행이 둘 다 이 값을 씁니다.
export type ProgramFigures = {
  sessions: number;
  participants: Trio;
  attendance: Trio;
  uses: Trio;
};
export function programFigures(r: BusinessResultExportRow): ProgramFigures {
  return {
    sessions: r.sessions,
    participants: trio(r.participants_youth, r.participants_other, r.participants),
    attendance: trio(r.attendance_youth, r.attendance_other, r.attendance),
    uses: {
      youth: r.youth_uses,
      other: r.other_uses,
      total: r.youth_uses + r.other_uses,
    },
  };
}

// 요약표 합계행에서 인원을 빼는 사업(원본 방식): 동전 Pay·홈페이지 회원가입·홍보활동.
//   횟수는 홍보활동만 뺍니다. 사업을 표시하는 별도 칸이 없어 사업명으로 가립니다.
export function isCoinPayProgram(name: string) {
  const key = programNameKey(name);
  return key.includes("동전") && (key.includes("pay") || key.includes("페이"));
}
export function isSignupProgram(name: string) {
  return programNameKey(name).includes("회원가입");
}
export function isPromotionProgram(name: string) {
  return programNameKey(name).includes("홍보활동");
}

// 요약표 합계행 = 개요의 총 이용인원·청소년 이용률. 한 함수에서만 셉니다.
export function reportSummaryTotals(results: BusinessResultExportRow[]) {
  let sessions = 0;
  let participants = ZERO;
  let attendance = ZERO;
  let uses = ZERO;
  for (const r of results) {
    const f = programFigures(r);
    if (!isPromotionProgram(r.program_name)) sessions += f.sessions;
    if (
      isCoinPayProgram(r.program_name) ||
      isSignupProgram(r.program_name) ||
      isPromotionProgram(r.program_name)
    )
      continue;
    participants = addTrio(participants, f.participants);
    attendance = addTrio(attendance, f.attendance);
    uses = addTrio(uses, f.uses);
  }
  return {
    programCount: results.length,
    categoryCount: new Set(results.map((r) => r.category)).size,
    sessions,
    participants,
    attendance,
    uses,
    youthRate: uses.total ? (uses.youth ?? 0) / uses.total : 0,
  };
}

// 홍보·대외협력 묶음. Ⅲ-1 집계표·Ⅲ-5 집계표·매체별 목록의 '계'가 모두 이 묶음에서 나옵니다.
//   동업자씨 홍보 구분 → 양식 칸: 지역기관 → 지역사회연계, 학교연계 → 학교자원연계,
//   기관방문 → 기관방문, 나머지 → 홈페이지 등 홍보(매체별).
export const MEDIA_ORDER = [
  "홈페이지",
  "SNS",
  "언론보도",
  "블로그",
  "밴드",
  "카카오",
  "기타",
] as const;
type Media = (typeof MEDIA_ORDER)[number];
const countOf = (rows: { count: number }[]) =>
  rows.reduce((sum, r) => sum + r.count, 0);
export function groupPromotions(rows: PromotionExportRow[]) {
  const community: PromotionExportRow[] = [];
  const school: PromotionExportRow[] = [];
  const visit: PromotionExportRow[] = [];
  const media = new Map<Media, PromotionExportRow[]>(
    MEDIA_ORDER.map((m) => [m, []]),
  );
  for (const r of rows) {
    if (r.category === "지역기관") community.push(r);
    else if (r.category === "학교연계") school.push(r);
    else if (r.category === "기관방문") visit.push(r);
    else {
      const key = (MEDIA_ORDER as readonly string[]).includes(r.category)
        ? (r.category as Media)
        : "기타";
      media.get(key)!.push(r);
    }
  }
  const mediaCounts = MEDIA_ORDER.map((m) => countOf(media.get(m)!));
  return {
    community,
    school,
    visit,
    media,
    mediaCounts,
    mediaTotal: mediaCounts.reduce((a, b) => a + b, 0),
  };
}

// 동전 Pay 표(적립/차감 나란히). 사용금액 합계는 calculateBusinessReportTotals 와 같은 규칙.
export function splitCoinPay(rows: CoinPayExportRow[]) {
  const earn = rows.filter((r) => r.entry_type !== "차감");
  const spend = rows.filter((r) => r.entry_type === "차감");
  const sum = (list: CoinPayExportRow[], k: "headcount" | "amount") =>
    list.reduce((a, r) => a + r[k], 0);
  return {
    earn,
    spend,
    earnHeadcount: sum(earn, "headcount"),
    earnAmount: sum(earn, "amount"),
    spendHeadcount: sum(spend, "headcount"),
    spendAmount: sum(spend, "amount"),
  };
}

// 수료시간 합계 — "1시간", "2", "1.5시간" 처럼 숫자로 읽히면 더하고, 하나라도 못 읽으면 건수.
export function trainingHoursTotal(hours: string[]): string {
  let sum = 0;
  for (const h of hours) {
    const m = /^\s*(\d+(?:\.\d+)?)\s*(시간)?\s*$/.exec(h ?? "");
    if (!m) return `${fmt(hours.length)}건`;
    sum += Number(m[1]);
  }
  return `${Math.round(sum * 10) / 10}시간`;
}

// --- 문단 ---------------------------------------------------------------------
function run(text: string, opts?: { bold?: boolean; size?: number }) {
  return new TextRun({
    text,
    bold: opts?.bold,
    size: opts?.size,
    font: fontOf(BODY_FONT),
  });
}
// 제목 문단 — 사양서 5번: 앞에 공백 1칸, 뒤 간격 3pt.
function heading(
  text: string,
  size: 24 | 22,
  opts?: { line?: number; keepNext?: boolean },
) {
  return new Paragraph({
    keepNext: opts?.keepNext ?? true,
    spacing: { before: 0, after: 60, ...(opts?.line ? { line: opts.line } : {}) },
    children: [run(` ${text}`, { bold: true, size })],
  });
}
const outlineItem = (text: string) =>
  heading(text, 24, { line: 360, keepNext: false });
const blankLine = () => new Paragraph({ spacing: { before: 0, after: 0 }, children: [] });
function note(text: string) {
  return new Paragraph({
    spacing: { before: 40, after: 120 },
    children: [
      new TextRun({ text, size: 20, color: "666666", font: fontOf(BODY_FONT) }),
    ],
  });
}

// 구획 제목 그림 — 폭 190mm·높이 10mm, 줄 안(inline), 왼쪽. Ⅱ~Ⅳ 는 새 쪽에서 시작.
function sectionBanner(index: 0 | 1 | 2 | 3) {
  const mmToPx = (mm: number) => Math.round((mm / 25.4) * 96);
  return new Paragraph({
    pageBreakBefore: index > 0,
    alignment: AlignmentType.LEFT,
    spacing: { before: 0, after: 120, line: 240 },
    children: [
      new ImageRun({
        type: "png",
        data: Buffer.from(SECTION_BANNERS_BASE64[index], "base64"),
        transformation: { width: mmToPx(190), height: mmToPx(10) },
      }),
    ],
  });
}

// 맨 위 제목 블록 — 테두리 없는 4열 표: 4색 띠 / 제목 두 줄 / 4색 띠.
function titleBlock(year: number, orgName: string, periodLabel: string, mainTitle?: string) {
  const colWidth = 2679;
  const noBorders = { top: NONE, bottom: NONE, left: NONE, right: NONE };
  const ruleRow = () =>
    new TableRow({
      cantSplit: true,
      height: { value: 76, rule: HeightRule.EXACT },
      children: RULE_COLORS.map(
        (fill) =>
          new TableCell({
            width: { size: colWidth, type: WidthType.DXA },
            shading: { fill, type: ShadingType.CLEAR, color: "auto" },
            margins: { top: 0, bottom: 0, left: 0, right: 0 },
            borders: noBorders,
            children: [
              new Paragraph({
                spacing: { before: 0, after: 0, line: 20, lineRule: "exact" },
                children: [new TextRun({ text: "", size: 2 })],
              }),
            ],
          }),
      ),
    });
  const titleRun = (
    text: string,
    size: number,
    spacing: number,
    bold?: boolean,
  ) =>
    new TextRun({
      text,
      size,
      bold,
      characterSpacing: spacing,
      font: fontOf(TITLE_FONT),
    });
  return new Table({
    width: { size: colWidth * 4, type: WidthType.DXA },
    columnWidths: repeat(colWidth, 4),
    layout: "fixed",
    alignment: AlignmentType.CENTER,
    borders: {
      top: NONE,
      bottom: NONE,
      left: NONE,
      right: NONE,
      insideHorizontal: NONE,
      insideVertical: NONE,
    },
    rows: [
      ruleRow(),
      new TableRow({
        cantSplit: true,
        height: { value: 993, rule: HeightRule.ATLEAST },
        children: [
          new TableCell({
            columnSpan: 4,
            width: { size: colWidth * 4, type: WidthType.DXA },
            verticalAlign: VerticalAlignTable.CENTER,
            borders: noBorders,
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 0, line: 240 },
                children: [titleRun(`${year}년 ${orgName}`, 30, -10)],
              }),
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 0, line: 240 },
                children: [
                  titleRun(mainTitle ?? `${periodLabel} 청소년 사업 운영 결과보고서`, 40, -14, true),
                ],
              }),
            ],
          }),
        ],
      }),
      ruleRow(),
    ],
  });
}

// --- 표 -----------------------------------------------------------------------
// kind: text=가운데, num=오른쪽, content=왼쪽(줄마다 문단, 둘째 줄부터 내어쓰기),
//   blank=빈칸(값이 없다는 "-" 가 아니라 자리만 채우는 칸).
type CellKind = "text" | "num" | "content" | "blank";
type CellSpec = {
  text: string;
  kind?: CellKind;
  colSpan?: number;
  rowSpan?: number;
};
type RowSpec = { cells: CellSpec[]; role: "header" | "body" | "total" };

const c = (text: string, kind: CellKind = "text", colSpan?: number): CellSpec => ({
  text,
  kind,
  colSpan,
});
const nums = (values: string[]) => values.map((v) => c(v, "num"));
const sub3 = () => [c("청소년"), c("기타"), c("계")];

function cellParagraphs(
  spec: CellSpec,
  bold: boolean,
  characterSpacing?: number,
): Paragraph[] {
  const lines = (spec.text ?? "").replace(/\r\n?/g, "\n").split("\n");
  const empty = !lines.some((l) => l.trim());
  const base = { before: 0, after: 0, line: 324 };
  if (spec.kind === "blank")
    return [new Paragraph({ spacing: base, children: [] })];
  if (spec.kind === "content" && !empty)
    return lines.map(
      (line) =>
        new Paragraph({
          alignment: AlignmentType.LEFT,
          spacing: base,
          indent: { left: 200, hanging: 200 },
          children: [run(line, { bold, size: 20 })],
        }),
    );
  const shown = empty ? ["-"] : lines;
  return [
    new Paragraph({
      alignment:
        spec.kind === "num" && !empty ? AlignmentType.RIGHT : AlignmentType.CENTER,
      spacing: base,
      children: shown.map(
        (line, i) =>
          new TextRun({
            text: line,
            break: i === 0 ? undefined : 1,
            bold,
            size: 20,
            characterSpacing,
            font: fontOf(BODY_FONT),
          }),
      ),
    }),
  ];
}

// 머리행·본문·합계행을 받아 사양서 6번대로 그립니다. 선 굵기는 칸의 격자 위치로 정합니다:
//   바깥 테두리·머리행 아래·합계행 위는 굵게(sz 9), 나머지 안쪽 선은 가늘게(sz 3).
function reportTable(widthsMm: number[], rows: RowSpec[]): Table {
  const widths = fitWidths(widthsMm);
  const colCount = widths.length;
  const lastHeader = rows.reduce((at, r, i) => (r.role === "header" ? i : at), -1);
  const occupied = rows.map(() => new Array<boolean>(colCount).fill(false));
  const placed = rows.map((row, ri) => {
    let col = 0;
    return row.cells.map((cell) => {
      while (col < colCount && occupied[ri][col]) col++;
      const span = cell.colSpan ?? 1;
      const rowSpan = cell.rowSpan ?? 1;
      for (let r = ri; r < ri + rowSpan && r < rows.length; r++)
        for (let k = col; k < col + span; k++) occupied[r][k] = true;
      const at = { cell, col, span, rowEnd: ri + rowSpan - 1 };
      col += span;
      return at;
    });
  });
  return new Table({
    width: { size: BODY_WIDTH, type: WidthType.DXA },
    columnWidths: widths,
    layout: "fixed",
    alignment: AlignmentType.CENTER,
    // 칸 안쪽 여백 — 원본 양식의 표 기본값(사방 28 dxa, 0.5mm).
    margins: { top: 28, bottom: 28, left: 28, right: 28 },
    borders: {
      top: THICK,
      bottom: THICK,
      left: THICK,
      right: THICK,
      insideHorizontal: THIN,
      insideVertical: THIN,
    },
    rows: rows.map((row, ri) => {
      const isHeader = row.role === "header";
      const bold = isHeader || row.role === "total";
      return new TableRow({
        tableHeader: isHeader,
        cantSplit: true,
        height: { value: 482, rule: HeightRule.ATLEAST },
        children: placed[ri].map(({ cell, col, span, rowEnd }) => {
          const next = rows[rowEnd + 1];
          const top =
            ri === 0 || ri === lastHeader + 1 || row.role === "total" ? THICK : THIN;
          const bottom =
            rowEnd === rows.length - 1 ||
            rowEnd === lastHeader ||
            next?.role === "total"
              ? THICK
              : THIN;
          const cellWidth = widths.slice(col, col + span).reduce((a, b) => a + b, 0);
          return new TableCell({
            width: { size: cellWidth, type: WidthType.DXA },
            columnSpan: span > 1 ? span : undefined,
            rowSpan: cell.rowSpan && cell.rowSpan > 1 ? cell.rowSpan : undefined,
            verticalAlign: VerticalAlignTable.CENTER,
            shading: isHeader
              ? { fill: HEADER_FILL, type: ShadingType.CLEAR, color: "auto" }
              : undefined,
            borders: {
              top,
              bottom,
              left: col === 0 ? THICK : THIN,
              right: col + span === colCount ? THICK : THIN,
            },
            // 좁은 머리 칸("청소년")은 자간을 좁혀 한 줄에 둡니다(12mm 미만 0.5pt, 11.3mm 미만 1pt).
            children: cellParagraphs(
              isHeader ? { ...cell, kind: "text" } : cell,
              bold,
              !isHeader ? undefined : cellWidth < 640 ? -20 : cellWidth < 680 ? -10 : undefined,
            ),
          });
        }),
      });
    }),
  });
}

// --- 날짜 표기 ----------------------------------------------------------------
const two = (n: number) => String(n).padStart(2, "0");
function ymdParts(ymd: string | null | undefined) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd ?? "");
  return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null;
}
// "2026-06-25" → "6/25" (사업별 표의 일자 칸)
const shortDate = (ymd: string | null) => {
  const p = ymdParts(ymd);
  return p ? `${p.m}/${p.d}` : (ymd ?? "");
};
// "2026-06-25" → "2026.06.25." (Ⅲ·Ⅳ 목록)
const dotDate = (ymd: string | null | undefined) => {
  const p = ymdParts(ymd);
  return p ? `${p.y}.${two(p.m)}.${two(p.d)}.` : (ymd ?? "");
};
function trainingDate(start: string, end: string) {
  const s = dotDate(start);
  const e = dotDate(end);
  if (!start) return "";
  if (!end || end === start) return s;
  return `${s}~\n${e}`;
}

// --- Ⅰ. 사업개요 ---------------------------------------------------------------
function summaryTable(results: BusinessResultExportRow[]) {
  const totals = reportSummaryTotals(results);
  const header: RowSpec[] = [
    {
      role: "header",
      cells: [
        { text: "번호", rowSpan: 2 },
        { text: "분야", rowSpan: 2 },
        { text: "사업명", rowSpan: 2 },
        { text: "담당자", rowSpan: 2 },
        { text: "횟수", rowSpan: 2 },
        c("참가인원", "text", 3),
        c("연인원", "text", 3),
        c("실별 사용인원", "text", 3),
      ],
    },
    { role: "header", cells: [...sub3(), ...sub3(), ...sub3()] },
  ];
  // 분야는 같은 분야가 이어지는 동안 세로로 병합합니다.
  const body: RowSpec[] = results.map((r, i) => {
    const f = programFigures(r);
    const firstOfCategory = i === 0 || results[i - 1].category !== r.category;
    let span = 1;
    while (firstOfCategory && results[i + span]?.category === r.category) span++;
    return {
      role: "body",
      cells: [
        c(String(i + 1)),
        ...(firstOfCategory ? [{ text: r.category, kind: "text" as const, rowSpan: span }] : []),
        c(r.program_name),
        c(r.manager_name ?? ""),
        c(f.sessions ? fmt(f.sessions) : "수시", f.sessions ? "num" : "text"),
        ...nums(trioText(f.participants)),
        ...nums(trioText(f.attendance)),
        ...nums(trioText(f.uses)),
      ],
    };
  });
  const total: RowSpec = {
    role: "total",
    cells: [
      c(`총 ${totals.categoryCount}대 분야 ${totals.programCount}개 사업수행`, "text", 4),
      c(fmt(totals.sessions), "num"),
      ...nums(trioText(totals.participants)),
      ...nums(trioText(totals.attendance)),
      ...nums(trioText(totals.uses)),
    ],
  };
  return reportTable(
    [8.9, 16.8, 34.9, 13.0, 8.6, ...repeat(11.9, 9)],
    [...header, ...body, total],
  );
}

// --- Ⅱ. 사업별 실적보고 ---------------------------------------------------------
const sessionLabel = (n: number) => (n ? `총 ${fmt(n)}회` : "수시");

// 세부표 — 입력 방식으로 표 종류를 고릅니다:
//   일자형 → '연번·일자·운영내용·참가(3)·실별(3)', 회차형 → '일수·운영내용·참가(3)·실별(3)'.
//   합계행은 세부 행을 다시 더하지 않고 Ⅰ 요약표와 같은 programFigures 를 씁니다.
function detailTable(r: BusinessResultExportRow, details: BusinessDetailExportRow[]) {
  const f = programFigures(r);
  const isSession = details[0].entry_type === "session";
  const lead: CellSpec[] = isSession
    ? [{ text: "일수", rowSpan: 2 }, { text: "운영내용", rowSpan: 2 }]
    : [
        { text: "연번", rowSpan: 2 },
        { text: "일자", rowSpan: 2 },
        { text: "운영내용", rowSpan: 2 },
      ];
  const rows: RowSpec[] = [
    {
      role: "header",
      cells: [...lead, c("참가인원", "text", 3), c("실별인원", "text", 3)],
    },
    { role: "header", cells: [...sub3(), ...sub3()] },
    ...details.map(
      (d, i): RowSpec => ({
        role: "body",
        cells: [
          ...(isSession
            ? [c(d.session_days == null ? "" : fmt(d.session_days))]
            : [c(String(i + 1)), c(shortDate(d.entry_date))]),
          c(d.content, "content"),
          ...nums([
            fmt(d.participants_youth),
            fmt(d.participants_other),
            fmt(d.participants_youth + d.participants_other),
            fmt(d.room_youth),
            fmt(d.room_other),
            fmt(d.room_youth + d.room_other),
          ]),
        ],
      }),
    ),
    {
      role: "total",
      cells: [
        c(sessionLabel(f.sessions), "text", lead.length),
        ...nums(trioText(f.participants)),
        ...nums(trioText(f.uses)),
      ],
    },
  ];
  return reportTable(
    isSession
      ? [14.5, 106.6, ...repeat(11.6, 6)]
      : [11.7, 14.7, 97.6, ...repeat(10.9, 6)],
    rows,
  );
}

function coinPayTable(rows: CoinPayExportRow[]) {
  const s = splitCoinPay(rows);
  const placeText = (r?: CoinPayExportRow) =>
    r ? (r.note ? `${r.place}\n(${r.note})` : r.place) : "";
  const body: RowSpec[] = Array.from(
    { length: Math.max(s.earn.length, s.spend.length) },
    (_, i) => {
      const e = s.earn[i];
      const p = s.spend[i];
      return {
        role: "body",
        cells: [
          ...(e
            ? [c(placeText(e)), c(fmt(e.headcount), "num"), c(fmt(e.amount), "num")]
            : [c("", "blank"), c("", "blank"), c("", "blank")]),
          ...(p
            ? [c(placeText(p)), c(fmt(p.headcount), "num"), c(fmt(p.amount), "num")]
            : [c("", "blank"), c("", "blank"), c("", "blank")]),
        ],
      };
    },
  );
  return reportTable([46.9, 15.9, 31.9, 46.9, 17.0, 30.9], [
    { role: "header", cells: [c("동전 적립", "text", 3), c("동전 차감", "text", 3)] },
    {
      role: "header",
      cells: [c("구분"), c("인원(명)"), c("적립금액"), c("구분"), c("인원(명)"), c("사용금액")],
    },
    ...body,
    {
      role: "total",
      cells: [
        c("합계"),
        c(fmt(s.earnHeadcount), "num"),
        c(fmt(s.earnAmount), "num"),
        c("합계"),
        c(fmt(s.spendHeadcount), "num"),
        c(fmt(s.spendAmount), "num"),
      ],
    },
  ]);
}

function programSection(input: BusinessReportInput, coinPayCumulative: number) {
  const out: (Paragraph | Table)[] = [];
  const coinRows = input.coinPay ?? [];
  let coinPlaced = false;
  const coinBlock = (title: string) => [
    heading(title, 24),
    coinPayTable(coinRows),
    new Paragraph({
      spacing: { before: 60, after: 0 },
      children: [run(`최종 금액(센터 전체 누적) : ${fmt(coinPayCumulative)}`, { size: 20 })],
    }),
    blankLine(),
  ];
  input.results.forEach((r, i) => {
    const title = `${two(i + 1)}. ${r.program_name}`;
    if (!coinPlaced && coinRows.length && isCoinPayProgram(r.program_name)) {
      coinPlaced = true;
      out.push(...coinBlock(title));
      return;
    }
    const details = r.details ?? [];
    // 세부 실적이 없는 사업은 표를 지어내지 않고 건너뜁니다(Ⅰ 요약표에는 나옵니다).
    if (!details.length) return;
    out.push(heading(title, 24), detailTable(r, details), blankLine());
  });
  if (coinRows.length && !coinPlaced)
    out.push(...coinBlock(`${two(input.results.length + 1)}. 동전 PAY`));
  return out.length
    ? out
    : [
        note(
          "※ 프로그램 목록과 수치는 반영되었으며, 사업별 세부 실적은 원자료 추가 입력 후 이 위치에 자동 출력됩니다.",
        ),
      ];
}

// --- Ⅲ. 대외협력·홍보 실적 -------------------------------------------------------
function promotionSection(input: BusinessReportInput) {
  const g = groupPromotions(input.promotions);
  const agreements = input.agreements ?? [];
  const awards = input.awards ?? [];
  const summary = [
    { label: "지역사회연계", count: countOf(g.community) },
    { label: "학교자원연계", count: countOf(g.school) },
    { label: "업무 협약", count: agreements.length },
    { label: "기관방문", count: countOf(g.visit) },
    { label: "수상", count: awards.length },
    { label: "홈페이지 등 홍보", count: g.mediaTotal },
  ];
  const grand = summary.reduce((a, s) => a + s.count, 0);
  if (!grand) return [note("해당 없음")];
  const out: (Paragraph | Table)[] = [];
  let no = 0;
  const sub = (title: string) => heading(`${++no}. ${title}`, 24);
  const totalRow = (label: string, labelSpan: number, value: string, rest = 0): RowSpec => ({
    role: "total",
    cells: [
      c(label, "text", labelSpan),
      c(value, "text", rest ? 1 + rest : undefined),
    ],
  });

  out.push(
    sub("운영 실적"),
    reportTable(repeat(31.5, 6), [
      { role: "header", cells: summary.map((s) => c(s.label)) },
      { role: "body", cells: summary.map((s) => c(times(s.count))) },
      { role: "total", cells: [c(`총 ${times(grand)}`, "text", 6)] },
    ]),
    blankLine(),
  );

  // 목록 표 — 동업자씨 홍보 행에는 기관명·학교명 칸이 없어 내용 칸에 그대로 둡니다.
  const listTable = (
    title: string,
    rows: PromotionExportRow[],
    totalLabel: string,
  ) => {
    out.push(
      sub(title),
      reportTable([11.1, 31.2, 12.1, 134.5], [
        { role: "header", cells: [c("연번"), c("활동일자"), c("건수"), c("활동내용")] },
        ...rows.map(
          (r, i): RowSpec => ({
            role: "body",
            cells: [c(String(i + 1)), c(dotDate(r.activity_date)), c(times(r.count)), c(r.title, "content")],
          }),
        ),
        totalRow(totalLabel, 3, times(countOf(rows))),
      ]),
      blankLine(),
    );
  };
  if (g.community.length)
    listTable("지역사회연계사업 실적", g.community, "총 지역사회연계사업실적");
  if (g.school.length)
    listTable("학교자원연계사업 실적 현황", g.school, "총 학교자원연계사업실적");
  if (agreements.length)
    out.push(
      sub("업무 협약 실적"),
      reportTable([11.4, 46.0, 31.0, 12.8, 87.7], [
        { role: "header", cells: [c("연번"), c("기관명"), c("일자"), c("건수"), c("내용")] },
        ...agreements.map(
          (a, i): RowSpec => ({
            role: "body",
            cells: [c(String(i + 1)), c(a.partner_name), c(dotDate(a.agreed_on)), c("1회"), c(a.content, "content")],
          }),
        ),
        totalRow("총 업무 협약 실적", 3, times(agreements.length), 1),
      ]),
      blankLine(),
    );
  if (g.visit.length) listTable("기관방문 실적", g.visit, "총 기관방문 실적");

  if (g.mediaTotal) {
    out.push(
      sub("홈페이지 및 홍보 실적 현황"),
      reportTable(repeat(23.6, 8), [
        { role: "header", cells: [...MEDIA_ORDER.map((m) => c(m)), c("합계")] },
        {
          role: "body",
          cells: [...g.mediaCounts.map((n) => c(times(n))), c(times(g.mediaTotal))],
        },
      ]),
      blankLine(),
    );
    for (const m of MEDIA_ORDER) {
      const rows = g.media.get(m)!;
      if (!rows.length) continue;
      out.push(
        heading(`○ ${m}`, 22),
        reportTable([28.4, 21.4, 85.0, 11.3, 42.4], [
          {
            role: "header",
            cells: [c("홍보매체"), c("홍보날짜"), c("홍보내용"), c("건수"), c("결과물")],
          },
          ...rows.map(
            (r, i): RowSpec => ({
              role: "body",
              cells: [
                ...(i === 0 ? [{ text: m, rowSpan: rows.length }] : []),
                c(dotDate(r.activity_date)),
                c(r.title, "content"),
                c(times(r.count)),
                c(r.deliverable ?? ""),
              ],
            }),
          ),
          {
            role: "total",
            cells: [c("계", "text", 3), c(times(countOf(rows))), c("", "blank")],
          },
        ]),
        blankLine(),
      );
    }
  }
  return out;
}

// --- Ⅳ. 종사자 교육 -------------------------------------------------------------
function trainingSection(input: BusinessReportInput) {
  const rows = input.staffTrainings ?? [];
  if (!rows.length) return [note("해당 없음")];
  return [
    reportTable([9.1, 23.5, 18.5, 47.1, 37.5, 37.5, 15.7], [
      {
        role: "header",
        cells: [c("번호"), c("일자"), c("성명"), c("교육명"), c("장소"), c("주최"), c("수료시간")],
      },
      ...rows.map(
        (r, i): RowSpec => ({
          role: "body",
          cells: [
            c(String(i + 1)),
            c(trainingDate(r.training_date, r.training_end_date)),
            c(r.staff_name),
            c(r.training_name),
            c(r.location),
            c(r.organizer),
            c(r.hours),
          ],
        }),
      ),
      {
        role: "total",
        cells: [c("교육실적", "text", 6), c(trainingHoursTotal(rows.map((r) => r.hours)))],
      },
    ]),
  ];
}

// --- 문서 ---------------------------------------------------------------------
export async function buildBusinessReportDocx(
  input: BusinessReportInput,
): Promise<Uint8Array> {
  const startMonth = input.startMonth ?? input.month;
  const endMonth = input.endMonth ?? input.month;
  const label = input.periodLabel ?? `${input.month}월`;
  const periodEnd = new Date(input.year, endMonth, 0).getDate();
  const summary = reportSummaryTotals(input.results);
  const legacy = calculateBusinessReportTotals(input);
  const periodText =
    startMonth === endMonth
      ? `${input.year}. ${two(startMonth)}. 01. ~ ${two(periodEnd)}.`
      : `${input.year}. ${two(startMonth)}. 01. ~ ${two(endMonth)}. ${two(periodEnd)}.`;

  const children: (Paragraph | Table)[] = [
    titleBlock(input.year, input.orgName, label),
    new Paragraph({ spacing: { before: 0, after: 120 }, children: [] }),
    sectionBanner(0),
    outlineItem(`1. 사업기간 : ${periodText}`),
    outlineItem(
      `2. 총 이용인원 : ${fmt(summary.uses.total)}명 (청소년 : ${fmt(summary.uses.youth)}명, 기타 : ${fmt(summary.uses.other)}명)`,
    ),
    outlineItem(`3. 청소년 이용률 : ${(summary.youthRate * 100).toFixed(2)}%`),
    ...(input.results.length ? [summaryTable(input.results)] : [note("해당 없음")]),
    sectionBanner(1),
    ...programSection(input, legacy.coinPayCumulative),
    sectionBanner(2),
    ...promotionSection(input),
    sectionBanner(3),
    ...trainingSection(input),
  ];

  return packReportDocx(children);
}

// 센터 양식 그대로 다른 보고서(회차 결과보고서 등)를 그릴 때 쓰는 부품 — 모양은 위 종합보고서와 같습니다.
export const reportDocxKit = { titleBlock, heading, outlineItem, note, blankLine, reportTable, c, nums, fmt, run, fontOf, BODY_FONT, BODY_WIDTH };
export type ReportRowSpec = RowSpec;

export async function packReportDocx(children: (Paragraph | Table)[]): Promise<Uint8Array> {
  const doc = new Document({
    styles: {
      default: {
        document: {
          run: { font: fontOf(BODY_FONT), size: 20 },
          paragraph: { spacing: { line: 384 } },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: PAGE,
            margin: { ...MARGIN, header: 0, footer: 0 },
          },
        },
        children,
      },
    ],
  });
  return Packer.toBuffer(doc);
}
