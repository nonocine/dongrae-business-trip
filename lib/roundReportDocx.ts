// 회차 결과보고서 Word — 센터 양식(lib/businessReportDocx 의 제목 띠·표·글꼴)을 그대로 씁니다.
//   구성: 개요 · 운영 내용 · 참여 현황 · 만족도 · 예산 집행 · 사진(최대 6장, 2열) · 평가 및 개선점.
//   이름·명단은 넣지 않습니다(숫자만).
import { AlignmentType, BorderStyle, ImageRun, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from "docx";
import { packReportDocx, reportDocxKit as K, type ReportRowSpec } from "@/lib/businessReportDocx";
import { REPORT_PHOTO_MAX, execRate, type ReportFigures, type ReportText } from "@/lib/roundReport";

export type ReportDocxPhoto = { bytes: Uint8Array; caption: string | null };

const won = (n: number | null) => (n == null ? "-" : `${K.fmt(n)}`);
const pct = (n: number | null) => (n == null ? "-" : `${n}%`);

// JPEG 크기(SOF 표지) — 못 읽으면 4:3 으로 둡니다.
export function jpegSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = b[i + 1];
    const len = (b[i + 2] << 8) | b[i + 3];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8] };
    }
    i += 2 + len;
  }
  return null;
}

function photoGrid(photos: ReportDocxPhoto[]): Table {
  const none = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
  const colW = Math.floor(K.BODY_WIDTH / 2);
  const maxW = 330;
  const maxH = 248;
  const cell = (p: ReportDocxPhoto | undefined) => {
    const children: Paragraph[] = [];
    if (p) {
      const size = jpegSize(p.bytes) ?? { width: 4, height: 3 };
      const scale = Math.min(maxW / size.width, maxH / size.height);
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 60, after: 20 },
          children: [
            new ImageRun({
              type: "jpg",
              data: p.bytes,
              transformation: { width: Math.round(size.width * scale), height: Math.round(size.height * scale) },
            }),
          ],
        }),
      );
      if (p.caption?.trim())
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 0, after: 80 },
            children: [new TextRun({ text: p.caption.trim(), size: 18, font: K.fontOf(K.BODY_FONT) })],
          }),
        );
    } else children.push(new Paragraph({ children: [] }));
    return new TableCell({
      width: { size: colW, type: WidthType.DXA },
      borders: { top: none, bottom: none, left: none, right: none },
      children,
    });
  };
  const rows: TableRow[] = [];
  for (let i = 0; i < photos.length; i += 2) rows.push(new TableRow({ cantSplit: true, children: [cell(photos[i]), cell(photos[i + 1])] }));
  return new Table({
    width: { size: colW * 2, type: WidthType.DXA },
    columnWidths: [colW, colW],
    layout: "fixed",
    alignment: AlignmentType.CENTER,
    borders: { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none },
    rows,
  });
}

export async function buildRoundReportDocx(input: {
  year: number;
  orgName: string;
  text: ReportText;
  figures: ReportFigures;
  photos: ReportDocxPhoto[];
}): Promise<Uint8Array> {
  const { text: t, figures: f } = input;
  const { c, nums, reportTable, outlineItem, note, blankLine } = K;
  const body = (s: string) => (s.trim() ? s : "-");

  // 1. 개요
  const overview: ReportRowSpec[] = [
    ["사업명", t.overview.program],
    ["회차", t.overview.round],
    ["기간", t.overview.period],
    ["장소", t.overview.place],
    ["대상", t.overview.target],
    ["참여 기관", t.overview.partners],
  ].map(([k, v]) => ({ role: "body", cells: [c(k), c(body(v), "content")] }));

  // 2. 운영 내용
  const sessions: ReportRowSpec[] = [
    { role: "header", cells: [c("차시"), c("일정"), c("내용")] },
    ...(t.sessions.length
      ? t.sessions.map((s, i): ReportRowSpec => ({ role: "body", cells: [c(`${i + 1}`), c(body(s.date)), c(body(s.content), "content")] }))
      : [{ role: "body" as const, cells: [c("일정 없음", "text", 3)] }]),
  ];

  // 3. 참여 현황
  const people: ReportRowSpec[] = [
    { role: "header", cells: [c("실인원"), c("연인원"), c("청소년"), c("성인"), c("남"), c("여"), c("성별 미기재")] },
    {
      role: "body",
      cells: nums([f.real, f.total, f.youth, f.adult, f.gender.male, f.gender.female, f.gender.unknown].map((n) => K.fmt(n))),
    },
  ];
  const levels: ReportRowSpec[] = f.levels.length
    ? [
        { role: "header", cells: [...f.levels.map((l) => c(l.label)), c("계")] },
        { role: "body", cells: nums([...f.levels.map((l) => K.fmt(l.count)), K.fmt(f.levels.reduce((a, l) => a + l.count, 0))]) },
      ]
    : [];

  // 4. 만족도
  const survey: ReportRowSpec[] = [
    { role: "header", cells: [c("문항"), c("응답"), c("평균(5점)")] },
    ...(f.survey.scales.length
      ? f.survey.scales.map((s): ReportRowSpec => ({ role: "body", cells: [c(s.text, "content"), ...nums([K.fmt(s.n), s.avg == null ? "-" : s.avg.toFixed(2)])] }))
      : [{ role: "body" as const, cells: [c("5점 문항 응답 없음", "text", 3)] }]),
  ];

  // 5. 예산 집행
  const b = f.budget;
  const budget: ReportRowSpec[] = [
    { role: "header", cells: [c("구분"), c("예정(원)"), c("결의 합계(원)"), c("집행률"), c("결의서")] },
    { role: "body", cells: [c("수입"), ...nums([won(b.plannedRevenue), won(b.revenue), pct(execRate(b.revenue, b.plannedRevenue)), `${b.revenueDocs}건`])] },
    { role: "body", cells: [c("지출"), ...nums([won(b.plannedExpense), won(b.expense), pct(execRate(b.expense, b.plannedExpense)), `${b.expenseDocs}건`])] },
  ];

  const children: (Paragraph | Table)[] = [
    K.titleBlock(input.year, input.orgName, "", `${t.overview.round} 결과보고서`),
    new Paragraph({ spacing: { before: 0, after: 120 }, children: [] }),
    outlineItem("1. 개요"),
    reportTable([30, 160], overview),
    blankLine(),
    outlineItem("2. 운영 내용"),
    reportTable([14, 40, 136], sessions),
    blankLine(),
    outlineItem("3. 참여 현황"),
    reportTable([27, 27, 27, 27, 27, 27, 28], people),
    note(
      f.countMode === "roster"
        ? "명단형: 실인원·성별·학교급은 명단 기준, 연인원은 출석(출석·지각) 합계입니다."
        : "인원수형: 실인원은 일정별 인원 중 가장 많은 날, 연인원·성별은 일정별 인원의 합계입니다.",
    ),
    ...(levels.length ? [outlineItem("  학교급"), reportTable(levels[0].cells.map(() => 20), levels), blankLine()] : []),
    outlineItem("4. 만족도"),
    note(`응답 ${K.fmt(f.survey.n)}건`),
    reportTable([120, 30, 40], survey),
    ...(t.quotes.length
      ? [
          outlineItem("  참여 소감(발췌)"),
          ...t.quotes.map(
            (q) =>
              new Paragraph({
                spacing: { before: 0, after: 60 },
                indent: { left: 400 },
                children: [K.run(`“${q}”`, { size: 20 })],
              }),
          ),
        ]
      : []),
    blankLine(),
    outlineItem("5. 예산 집행"),
    reportTable([30, 45, 45, 35, 35], budget),
    note("결의 합계는 이 회차에 연결된 수입·지출 결의서 중 작성 중·반려·취소를 뺀 금액입니다."),
    outlineItem("6. 사진"),
    ...(input.photos.length ? [photoGrid(input.photos.slice(0, REPORT_PHOTO_MAX))] : [note("보고서에 넣을 사진 없음")]),
    blankLine(),
    outlineItem("7. 평가 및 개선점"),
    reportTable([190], [{ role: "body", cells: [c(body(t.evaluation), "content")] }]),
  ];
  return packReportDocx(children);
}
