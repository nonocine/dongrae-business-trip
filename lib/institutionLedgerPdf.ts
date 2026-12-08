// =====================================================================
// 기관방문 대장 PDF(연도별) — 가로 A4, 나눔고딕 통임베드(기관 대장 PDF lib/orgRecordsPdf 와 같은 방식).
//   제목 "○○○○년 기관방문 대장 · 동래구청소년센터", 출력일·마감 상태·연간 요약, 표.
//   신청자 이름·연락처는 넣지 않습니다. 페이지를 넘기면 머리줄을 다시 그리고 아래에 쪽 번호.
// =====================================================================

import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { boldFont, fitToFont, fkFont, regularFont } from "@/lib/pdfFont";
import {
  LEDGER_HEADERS,
  LEDGER_PERSONS_NOTE,
  ledgerCells,
  ledgerSummaryText,
  ledgerTitle,
  type LedgerEntry,
  type LedgerSummary,
} from "@/lib/erp/institutionLedger";

const PAGE_W = 841.89;
const PAGE_H = 595.28;
const MARGIN_X = 32;
const MARGIN_TOP = 36;
const MARGIN_BOTTOM = 40;
const INK = rgb(0.03, 0.03, 0.03);
const MUTED = rgb(0.35, 0.35, 0.35);
const LINE = rgb(0.1, 0.1, 0.1);
const HEAD = rgb(0.9, 0.9, 0.9);
const SIZE = 8.5;
const LINE_H = SIZE + 3;
const PAD = 4;
const HEAD_H = 22;
const MIN_ROW_H = 20;
// 번호·방문일·기관명·기관유형·목적·인원·청소년·기타·담당자·비고
const WIDTHS = [0.075, 0.15, 0.2, 0.075, 0.07, 0.05, 0.05, 0.05, 0.07, 0.21];
const CENTER = [true, false, false, true, true, true, true, true, true, false];

const safe = (text: string, bold = false) => fitToFont(text, fkFont(bold));

function wrap(text: string, font: PDFFont, width: number): string[] {
  const out: string[] = [];
  const fits = (s: string) => font.widthOfTextAtSize(s, SIZE) <= width;
  for (const para of safe(text).split(/\r?\n/)) {
    let line = "";
    for (const word of para.split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (fits(next)) {
        line = next;
        continue;
      }
      if (line) out.push(line);
      line = "";
      for (const ch of word) {
        if (fits(line + ch) || !line) line += ch;
        else {
          out.push(line);
          line = ch;
        }
      }
    }
    out.push(line);
  }
  return out.length ? out : [""];
}

function drawCell(page: PDFPage, font: PDFFont, lines: string[], x: number, top: number, w: number, h: number, center: boolean, fill: boolean) {
  page.drawRectangle({ x, y: PAGE_H - top - h, width: w, height: h, color: fill ? HEAD : undefined, borderColor: LINE, borderWidth: 0.5 });
  let y = top + (h - lines.length * LINE_H) / 2 + 1.5;
  for (const line of lines) {
    const tw = font.widthOfTextAtSize(line, SIZE);
    const dx = center ? x + (w - tw) / 2 : x + PAD;
    page.drawText(line, { x: dx, y: PAGE_H - y - SIZE, size: SIZE, font, color: INK });
    y += LINE_H;
  }
}

export async function buildInstitutionLedgerPdf(input: {
  year: number;
  printedOn: string; // YYYY-MM-DD
  statusText: string; // "마감 전(번호는 출력 시점 계산값)" 등
  entries: LedgerEntry[];
  summary: LedgerSummary;
}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const regular = await pdf.embedFont(regularFont(), { subset: false });
  const bold = await pdf.embedFont(boldFont(), { subset: false });
  pdf.setTitle(ledgerTitle(input.year));
  const tableW = PAGE_W - MARGIN_X * 2;
  const colW = WIDTHS.map((r) => r * tableW);

  const pages: PDFPage[] = [];
  let page = pdf.addPage([PAGE_W, PAGE_H]);
  pages.push(page);
  let top = MARGIN_TOP;

  const title = safe(ledgerTitle(input.year), true);
  const tSize = 16;
  page.drawText(title, { x: (PAGE_W - bold.widthOfTextAtSize(title, tSize)) / 2, y: PAGE_H - top - tSize, size: tSize, font: bold, color: INK });
  top += tSize + 14;

  const meta = safe(`출력일 ${input.printedOn} · ${input.statusText}`);
  page.drawText(meta, { x: MARGIN_X, y: PAGE_H - top - 9, size: 9, font: regular, color: MUTED });
  const sum = safe(ledgerSummaryText(input.summary), true);
  page.drawText(sum, { x: PAGE_W - MARGIN_X - bold.widthOfTextAtSize(sum, 10), y: PAGE_H - top - 10, size: 10, font: bold, color: INK });
  top += 16;
  page.drawText(safe(LEDGER_PERSONS_NOTE), { x: MARGIN_X, y: PAGE_H - top - 8, size: 8, font: regular, color: MUTED });
  top += 14;

  const drawHeader = () => {
    let x = MARGIN_X;
    LEDGER_HEADERS.forEach((h, i) => {
      drawCell(page, bold, [safe(h, true)], x, top, colW[i], HEAD_H, true, true);
      x += colW[i];
    });
    top += HEAD_H;
  };
  drawHeader();

  for (const e of input.entries) {
    const cells = ledgerCells(e).map((v, i) => wrap(v, regular, colW[i] - PAD * 2));
    const h = Math.max(MIN_ROW_H, Math.max(...cells.map((c) => c.length)) * LINE_H + 8);
    if (top + h > PAGE_H - MARGIN_BOTTOM) {
      page = pdf.addPage([PAGE_W, PAGE_H]);
      pages.push(page);
      top = MARGIN_TOP;
      drawHeader();
    }
    let x = MARGIN_X;
    cells.forEach((lines, i) => {
      drawCell(page, regular, lines, x, top, colW[i], h, CENTER[i], false);
      x += colW[i];
    });
    top += h;
  }
  if (input.entries.length === 0) {
    drawCell(page, regular, [safe("이 해에 방문함으로 정리된 기관방문이 없습니다.")], MARGIN_X, top, tableW, MIN_ROW_H, true, false);
  }

  pages.forEach((p, i) => {
    const label = `${i + 1} / ${pages.length}`;
    p.drawText(label, { x: (PAGE_W - regular.widthOfTextAtSize(label, 8)) / 2, y: 20, size: 8, font: regular, color: MUTED });
  });
  return pdf.save();
}
