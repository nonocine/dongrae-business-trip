// =====================================================================
// 프로그램 계획서 PDF — 그리기(브라우저·서버 공용). 조회는 lib/programPlanPdf(서버).
//   2026-12 이민정 요청(#08_동업자씨수정): 출력 메뉴에서 계획서도 받기.
//   양식(동래미래 아카데미 프로그램 계획서):
//     제목 위·아래 4색 띠(빨강·파랑·초록·노랑) / 프로그램명 · 장소 · 목표 /
//     주차 | 프로그램 내용 — 강사가 동래샘들에서 쓴 회차별 계획(saem_sessions.plan_content).
//   * 프로그램 1개 = A4 1장(원칙). 회차가 많거나 내용이 길면 행 높이·글자를 단계적으로 줄이고,
//     최소 단계로도 넘칠 때만 다음 장으로 넘긴다(근무일지와 같은 방식).
//   * 주 1회 수업이면 "N주차", 한 주에 두 번 이상이면 "N회차"로 적는다. 날짜는 작게 함께.
// =====================================================================

import { rgb, type PDFDocument, type PDFFont } from "pdf-lib";
import { fitToFont, type PdfFonts } from "@/lib/pdfFontText";

export type PlanSession = {
  session_no: number;
  session_date: string | null;
  plan_content: string | null;
};

export type ProgramPlanData = {
  programId: string;
  courseName: string; // 프로젝트명(예: 동래미래 아카데미)
  termName: string;
  programName: string;
  room: string;
  goal: string;
  sessions: PlanSession[];
};

export function programPlanTitle(d: ProgramPlanData): string {
  const c = d.courseName.trim();
  return c ? `${c} 프로그램 계획서` : "프로그램 계획서";
}

export function programPlanPdfFilename(d: ProgramPlanData): string {
  const parts = [d.termName, d.programName, "프로그램계획서"].map((s) => s.trim()).filter(Boolean);
  return `${parts.join("_")}.pdf`.replace(/[\\/:*?"<>|]/g, "_");
}

// 한 주에 한 번씩이면 주차, 아니면 회차.
function weekKey(ymd: string): string | null {
  const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const dow = (new Date(t).getUTCDay() + 6) % 7; // 월=0
  return String(Math.floor((t - dow * 86400000) / 86400000));
}
export function planRowLabel(sessions: PlanSession[]): (no: number) => string {
  const keys = sessions.map((s) => (s.session_date ? weekKey(s.session_date) : null));
  const weekly = keys.every((k) => k != null) && new Set(keys).size === keys.length;
  return (no) => (weekly ? `${no}주차` : `${no}회차`);
}
function mdLabel(ymd: string | null): string {
  if (!ymd) return "";
  const m = ymd.match(/^\d{4}-(\d{2})-(\d{2})/);
  if (!m) return "";
  const WD = ["일", "월", "화", "수", "목", "금", "토"];
  const d = new Date(`${ymd.slice(0, 10)}T00:00:00Z`).getUTCDay();
  return `${Number(m[1])}.${Number(m[2])}(${WD[d]})`;
}

// --- 양식 치수(pt, top-origin) ---
const W = 595.28;
const H = 841.89;
const M = 42;
const CW = W - 2 * M;
const LABEL_W = 62; // 왼쪽 라벨 열
const INK = rgb(0.1, 0.1, 0.1);
const LINE = rgb(0.15, 0.15, 0.15);
const SHADE = rgb(0.945, 0.945, 0.945);
const DATE_INK = rgb(0.42, 0.45, 0.5);
const BAND = [rgb(0.86, 0.29, 0.25), rgb(0.27, 0.42, 0.65), rgb(0.33, 0.71, 0.45), rgb(0.98, 0.82, 0.33)];

const BAND_TOP = 56;
const TITLE_TOP = 66;
const TITLE_SIZE = 19;
const BAND2_TOP = 100;
const TABLE_TOP = 128;
const NAME_H = 28;
const ROOM_H = 32;
const HEAD_H = 28;

// 위에서부터 시도 — 표 전체가 첫 장에 들어가는 첫 단계를 쓴다.
const DENSITY = [
  { size: 10, lineH: 14, rowMin: 74 },
  { size: 10, lineH: 14, rowMin: 56 },
  { size: 9.5, lineH: 13, rowMin: 42 },
  { size: 9, lineH: 12, rowMin: 32 },
  { size: 8.5, lineH: 11.5, rowMin: 26 },
  { size: 8, lineH: 11, rowMin: 22 },
  { size: 7.5, lineH: 10, rowMin: 19 },
  { size: 7, lineH: 8.6, rowMin: 14 },
];

export async function drawProgramPlan(pdf: PDFDocument, fonts: PdfFonts, d: ProgramPlanData): Promise<void> {
  const { font, bold, fk } = fonts;
  let page = pdf.addPage([W, H]);

  const text = (
    x: number,
    yTop: number,
    s: string,
    o: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; center?: number } = {}
  ) => {
    if (!s) return;
    const size = o.size ?? 10;
    const f: PDFFont = o.bold ? bold : font;
    const str = fitToFont(s, fk(!!o.bold));
    const dx = o.center != null ? x + o.center / 2 - f.widthOfTextAtSize(str, size) / 2 : x;
    page.drawText(str, { x: dx, y: H - yTop - size * 0.86, size, font: f, color: o.color ?? INK });
  };
  const rect = (x: number, yTop: number, w: number, h: number, fill?: ReturnType<typeof rgb>) =>
    page.drawRectangle({ x, y: H - yTop - h, width: w, height: h, color: fill, borderColor: LINE, borderWidth: 0.7 });
  const wrap = (s: string, maxW: number, size: number): string[] => {
    const src = fitToFont((s ?? "").replace(/\r/g, "").replace(/[\u3000\u00a0]/g, " "), fk(false));
    if (!src.trim()) return [];
    const out: string[] = [];
    for (const para of src.split("\n")) {
      let cur = "";
      for (const ch of para) {
        const t = cur + ch;
        if (font.widthOfTextAtSize(t, size) > maxW && cur) {
          const sp = cur.lastIndexOf(" ");
          if (sp > 0 && cur.length - sp <= 12) {
            out.push(cur.slice(0, sp));
            cur = cur.slice(sp + 1) + ch;
          } else {
            out.push(cur);
            cur = ch;
          }
        } else cur = t;
      }
      out.push(cur);
    }
    return out;
  };
  const band = (yTop: number) => {
    const seg = CW / 4;
    BAND.forEach((c, i) =>
      page.drawRectangle({ x: M + seg * i, y: H - yTop - 3.2, width: seg, height: 3.2, color: c })
    );
  };
  // 라벨 + 값 한 줄(값은 여러 줄 가능, 세로 가운데).
  const labelRow = (yTop: number, h: number, label: string, value: string, o: { shade?: boolean; size?: number } = {}) => {
    rect(M, yTop, LABEL_W, h, o.shade ? SHADE : undefined);
    rect(M + LABEL_W, yTop, CW - LABEL_W, h, o.shade ? SHADE : undefined);
    text(M, yTop + (h - 10) / 2, label, { size: 10, bold: true, center: LABEL_W });
    const size = o.size ?? 10.5;
    const lines = wrap(value, CW - LABEL_W - 16, size);
    const lh = size * 1.4;
    const startY = yTop + (h - lines.length * lh) / 2 + (lh - size) / 2;
    lines.forEach((ln, i) => text(M + LABEL_W + 8, startY + i * lh, ln, { size }));
  };

  // 제목
  band(BAND_TOP);
  text(M, TITLE_TOP, programPlanTitle(d), {
    size: TITLE_SIZE,
    bold: true,
    center: CW,
  });
  band(BAND2_TOP);

  // 위 칸 — 목표는 줄 수에 맞춰 높이(최소 52).
  let y = TABLE_TOP;
  labelRow(y, NAME_H, "프로그램명", d.programName, { shade: true });
  y += NAME_H;
  labelRow(y, ROOM_H, "장소", d.room);
  y += ROOM_H;
  const goalLines = wrap(d.goal, CW - LABEL_W - 16, 10.5);
  const goalH = Math.max(52, goalLines.length * 14.7 + 18);
  labelRow(y, goalH, "목표", d.goal);
  y += goalH;

  // 주차 머리
  rect(M, y, LABEL_W, HEAD_H, SHADE);
  rect(M + LABEL_W, y, CW - LABEL_W, HEAD_H, SHADE);
  text(M, y + (HEAD_H - 10) / 2, "주차", { size: 10, bold: true, center: LABEL_W });
  text(M + LABEL_W, y + (HEAD_H - 10) / 2, "프로그램 내용", { size: 10, bold: true, center: CW - LABEL_W });
  y += HEAD_H;

  const bottom = H - 48;
  const label = planRowLabel(d.sessions);
  const contentW = CW - LABEL_W - 18;
  const measure = (dz: (typeof DENSITY)[number]) => {
    const rows = d.sessions.map((s) => {
      const lines = wrap(s.plan_content ?? "", contentW, dz.size);
      return { lines, h: Math.max(dz.rowMin, lines.length * dz.lineH + (dz.size < 8 ? 4 : 14)) };
    });
    return { rows, total: rows.reduce((a, r) => a + r.h, 0) };
  };
  let dz = DENSITY[DENSITY.length - 1];
  let m = measure(dz);
  for (const cand of DENSITY) {
    const t = measure(cand);
    if (y + t.total <= bottom) {
      dz = cand;
      m = t;
      break;
    }
  }
  // 회차가 적어 남는 자리는 행에 고루 나눠 A4 틀을 채운다.
  const spare = bottom - y - m.total;
  const extra = spare > 0 && d.sessions.length > 0 ? spare / d.sessions.length : 0;

  if (d.sessions.length === 0) {
    rect(M, y, LABEL_W, 60);
    rect(M + LABEL_W, y, CW - LABEL_W, 60);
    text(M + LABEL_W, y + 24, "등록된 회차가 없습니다.", { size: 10, color: DATE_INK, center: CW - LABEL_W });
  }

  d.sessions.forEach((s, i) => {
    const r = m.rows[i];
    const h = r.h + extra;
    if (y + h > H - 30) {
      page = pdf.addPage([W, H]);
      y = 48;
    }
    rect(M, y, LABEL_W, h);
    rect(M + LABEL_W, y, CW - LABEL_W, h);
    const md = mdLabel(s.session_date);
    const lblSize = Math.min(10, dz.size + 0.5);
    const blockH = md ? lblSize + 2 + 8 : lblSize;
    const ly = y + (h - blockH) / 2;
    text(M, ly, label(i + 1), { size: lblSize, center: LABEL_W });
    if (md) text(M, ly + lblSize + 2, md, { size: 7.5, color: DATE_INK, center: LABEL_W });
    const cy = y + (h - r.lines.length * dz.lineH) / 2 + (dz.lineH - dz.size) / 2;
    r.lines.forEach((ln, k) => text(M + LABEL_W + 9, cy + k * dz.lineH, ln, { size: dz.size }));
    y += h;
  });
}
