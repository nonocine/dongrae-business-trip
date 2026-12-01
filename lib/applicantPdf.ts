// =====================================================================
// 지원자 본인용 지원서 PDF (2026-12) — 지원자 화면 [PDF 내려받기].
//   · 심사위원이 보는 지원서 워드(lib/applicantDocxBuilder buildApplicantDoc)와 같은 항목·순서:
//       1p 지원서(인적사항[사진]·학력·경력·자격·수상·교육이수·첨부서류 목록)
//       2p 자기소개서(1~4) / 3p 동의·서명
//     첨부서류는 파일 내용 없이 목록(서류명·파일명)만.
//   · Vercel 에서 워드→PDF 변환이 어려워 pdf-lib 로 같은 내용을 직접 그립니다.
//     글꼴은 기존 양식 PDF 와 같은 나눔고딕(통임베드 — lib/pdfFontText 규칙).
//   · 순수 그리기 — 입력은 buildApplicantDoc 과 같은 ApplicantDocInput + 첨부 목록.
// =====================================================================

import { PDFDocument, rgb, type PDFImage, type PDFPage, type RGB } from "pdf-lib";
import type { ApplicantDocInput } from "./applicantDocxBuilder";
import { detectImageType } from "./applicantDocxBuilder";
import { embedServerFonts, fitToFont, type PdfFonts } from "./pdfFont";
import { fmtKstDateTime } from "./datetime";

export type ApplicantPdfAttachment = { label: string; fileName: string | null };

const W = 595.28;
const H = 841.89;
const MX = 50;
const MT = 50;
const MB = 50;
const CW = W - MX * 2;

const hex = (h: string): RGB =>
  rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255);
// 워드 양식과 같은 색.
const PINK = hex("E89BA8");
const BLUE = hex("3B6FB5");
const GREEN = hex("4CAF50");
const YELLOW = hex("E8C547");
const RED = hex("E84040");
const LIGHT = hex("F2F2F2");
const LINE = hex("BBBBBB");
const INK = hex("222222");
const GRAY = hex("777777");
const WHITE = rgb(1, 1, 1);

type Col = { label: string; width: number }; // width = 비율(%)

class Writer {
  pdf: PDFDocument;
  f: PdfFonts;
  page!: PDFPage;
  y = 0; // 위에서부터 잰 현재 위치

  constructor(pdf: PDFDocument, f: PdfFonts) {
    this.pdf = pdf;
    this.f = f;
    this.newPage();
  }

  newPage() {
    this.page = this.pdf.addPage([W, H]);
    this.y = MT;
  }

  ensure(h: number) {
    if (this.y + h > H - MB) this.newPage();
  }

  fit(s: string, bold = false) {
    return fitToFont(s, this.f.fk(bold));
  }

  width(s: string, size: number, bold = false) {
    return (bold ? this.f.bold : this.f.font).widthOfTextAtSize(s, size);
  }

  // 폭에 맞춰 줄바꿈(글자 단위 — 한글·긴 주소 모두 안전). 줄바꿈 문자 보존.
  wrap(text: string, size: number, maxW: number, bold = false): string[] {
    const out: string[] = [];
    for (const raw of this.fit(text ?? "", bold).replace(/\r\n/g, "\n").split("\n")) {
      if (!raw) {
        out.push("");
        continue;
      }
      let line = "";
      for (const ch of raw) {
        if (this.width(line + ch, size, bold) > maxW && line) {
          out.push(line);
          line = ch === " " ? "" : ch;
        } else line += ch;
      }
      out.push(line);
    }
    return out;
  }

  text(s: string, x: number, yTop: number, size: number, o: { bold?: boolean; color?: RGB } = {}) {
    this.page.drawText(s, {
      x,
      y: H - yTop - size * 0.86,
      size,
      font: o.bold ? this.f.bold : this.f.font,
      color: o.color ?? INK,
    });
  }

  rect(x: number, yTop: number, w: number, h: number, o: { fill?: RGB; border?: RGB } = {}) {
    this.page.drawRectangle({
      x,
      y: H - yTop - h,
      width: w,
      height: h,
      color: o.fill,
      borderColor: o.border,
      borderWidth: o.border ? 0.6 : 0,
    });
  }

  // 제목 위아래 4색 선.
  strip() {
    const seg = CW / 4;
    [RED, BLUE, GREEN, YELLOW].forEach((c, i) => this.rect(MX + seg * i, this.y, seg, 3, { fill: c }));
    this.y += 7;
  }

  bigTitle(s: string) {
    const size = 20;
    const t = s.split("").join(" ");
    this.text(t, W / 2 - this.width(t, size, true) / 2, this.y + 4, size, { bold: true });
    this.y += size + 12;
  }

  section(title: string, fill: RGB) {
    this.ensure(26 + 22);
    this.y += 8;
    this.rect(MX, this.y, CW, 20, { fill });
    this.text(this.fit(title, true), MX + 6, this.y + 5, 11, { bold: true, color: WHITE });
    this.y += 24;
  }

  paragraph(s: string, o: { size?: number; color?: RGB; bold?: boolean; align?: "left" | "right" | "center"; gap?: number } = {}) {
    const size = o.size ?? 10.5;
    const lh = size * 1.55;
    for (const ln of this.wrap(s, size, CW, o.bold)) {
      this.ensure(lh);
      const tw = this.width(ln, size, o.bold);
      const x = o.align === "right" ? MX + CW - tw : o.align === "center" ? W / 2 - tw / 2 : MX;
      this.text(ln, x, this.y, size, { bold: o.bold, color: o.color });
      this.y += lh;
    }
    this.y += o.gap ?? 2;
  }

  // 머리글 + 행 반복 표. rows 비면 "해당 사항 없음" 한 줄.
  table(cols: Col[], rows: string[][], headFill: RGB) {
    const size = 9;
    const pad = 4;
    const lh = size * 1.45;
    const widths = cols.map((c) => (CW * c.width) / 100);
    const drawRow = (cells: string[], head: boolean, span = false) => {
      const ws = span ? [CW] : widths;
      const lines = cells.map((c, i) => this.wrap(c ?? "", size, ws[i] - pad * 2, head));
      const h = Math.max(...lines.map((l) => l.length)) * lh + pad * 2;
      this.ensure(h);
      let x = MX;
      ws.forEach((w, i) => {
        this.rect(x, this.y, w, h, { fill: head ? headFill : undefined, border: LINE });
        lines[i].forEach((ln, k) => {
          const tw = this.width(ln, size, head);
          const tx = head || span ? x + w / 2 - tw / 2 : x + pad;
          this.text(ln, tx, this.y + pad + k * lh, size, { bold: head, color: head ? WHITE : span ? GRAY : INK });
        });
        x += w;
      });
      this.y += h;
    };
    drawRow(cols.map((c) => c.label), true);
    if (rows.length === 0) drawRow(["해당 사항 없음"], false, true);
    for (const r of rows) drawRow(r, false);
  }
}

function range(a: string | null | undefined, b: string | null | undefined): string {
  const x = (a ?? "").trim();
  const y = (b ?? "").trim();
  return !x && !y ? "" : `${x} ~ ${y}`;
}

async function embedImage(pdf: PDFDocument, bytes: Uint8Array | null): Promise<PDFImage | null> {
  const t = detectImageType(bytes);
  if (!bytes) return null;
  try {
    if (t === "jpg") return await pdf.embedJpg(bytes);
    if (t === "png") return await pdf.embedPng(bytes);
  } catch {
    return null;
  }
  return null; // webp·gif 등은 생략(워드와 같은 원칙)
}

// 인적사항 — 왼쪽 사진(4행 높이) + 오른쪽 라벨/값.
function personal(w: Writer, input: ApplicantDocInput, photo: PDFImage | null) {
  const size = 9.5;
  const rowH = 30;
  const photoW = CW * 0.18;
  const labelW = CW * 0.14;
  const restW = CW - photoW;
  const valW1 = CW * 0.34;
  const valW2 = restW - labelW * 2 - valW1;
  w.ensure(rowH * 4);
  const top = w.y;
  w.rect(MX, top, photoW, rowH * 4, { border: LINE });
  if (photo) {
    const maxW = photoW - 8;
    const maxH = rowH * 4 - 8;
    const scale = Math.min(maxW / photo.width, maxH / photo.height);
    const pw = photo.width * scale;
    const ph = photo.height * scale;
    w.page.drawImage(photo, {
      x: MX + photoW / 2 - pw / 2,
      y: H - top - rowH * 2 - ph / 2,
      width: pw,
      height: ph,
    });
  }
  const nameText = input.name_hanja?.trim() ? `${input.name} (${input.name_hanja.trim()})` : input.name;
  const gender = input.gender === "M" ? "남성" : input.gender === "F" ? "여성" : "";
  const cell = (x: number, yy: number, cw: number, label: string | null, value: string) => {
    w.rect(x, yy, cw, rowH, { fill: label ? LIGHT : undefined, border: LINE });
    const s = label ?? value;
    const lines = w.wrap(s, size, cw - 8, !!label).slice(0, 2);
    lines.forEach((ln, k) => {
      const tw = w.width(ln, size, !!label);
      const tx = label ? x + cw / 2 - tw / 2 : x + 4;
      const ty = yy + rowH / 2 - (lines.length * size * 1.3) / 2 + k * size * 1.3;
      w.text(ln, tx, ty, size, { bold: !!label });
    });
  };
  const x = MX + photoW;
  // 1행
  cell(x, top, labelW, "성 명", "");
  cell(x + labelW, top, valW1, null, nameText);
  cell(x + labelW + valW1, top, labelW, "생년월일", "");
  cell(x + labelW * 2 + valW1, top, valW2, null, input.birth_date || "");
  // 2행
  cell(x, top + rowH, labelW, "성 별", "");
  cell(x + labelW, top + rowH, valW1, null, gender);
  cell(x + labelW + valW1, top + rowH, labelW, "전화번호", "");
  cell(x + labelW * 2 + valW1, top + rowH, valW2, null, input.phone || "");
  // 3·4행
  cell(x, top + rowH * 2, labelW, "E-Mail", "");
  cell(x + labelW, top + rowH * 2, restW - labelW, null, input.email || "");
  cell(x, top + rowH * 3, labelW, "현주소", "");
  cell(x + labelW, top + rowH * 3, restW - labelW, null, input.address || "");
  w.y = top + rowH * 4;
}

function body(w: Writer, text: string | null) {
  const t = (text ?? "").replace(/\r\n/g, "\n");
  if (!t.trim()) w.paragraph("— 작성하지 않음 —", { color: GRAY, size: 10 });
  else w.paragraph(t, { size: 10.5 });
}

function kstDateLine(iso: string): string {
  const d = new Date(new Date(iso).getTime() + 9 * 3600 * 1000);
  return `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;
}

export async function buildApplicantPdf(
  input: ApplicantDocInput,
  attachments: ApplicantPdfAttachment[],
  meta: { postingTitle: string }
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`지원서 — ${input.name}`);
  pdf.setCreator("동래구청소년센터 채용시스템");
  const fonts = await embedServerFonts(pdf);
  const photo = await embedImage(pdf, input.photoImage);
  const sign = await embedImage(pdf, input.signatureImage);
  const w = new Writer(pdf, fonts);

  // ===== 1페이지: 지원서 =====
  w.strip();
  w.bigTitle("지원서");
  w.strip();
  w.paragraph(`${meta.postingTitle}  ·  접수번호 ${input.applicant_number}`, {
    size: 9,
    color: GRAY,
    align: "right",
  });
  w.section("■ 인적사항", PINK);
  personal(w, input, photo);

  w.section("■ 학력사항", BLUE);
  w.table(
    [
      { label: "학교명", width: 28 },
      { label: "재학기간", width: 24 },
      { label: "졸업여부", width: 14 },
      { label: "전공", width: 20 },
      { label: "소재지", width: 14 },
    ],
    input.education
      .filter((e) => (e.school ?? "").trim())
      .map((e) => [e.school, range(e.enter_date, e.graduate_date), e.degree ?? "", e.major ?? "", e.note ?? ""]),
    BLUE
  );
  w.section("■ 경력사항", GREEN);
  w.table(
    [
      { label: "회사명", width: 26 },
      { label: "근무기간", width: 24 },
      { label: "부서명·직급", width: 22 },
      { label: "활동내용", width: 28 },
    ],
    input.career
      .filter((c) => (c.company ?? "").trim())
      .map((c) => [c.company, range(c.start_date, c.current ? "현재" : c.end_date), c.department ?? "", c.duties ?? ""]),
    GREEN
  );
  w.section("■ 자격사항", YELLOW);
  w.table(
    [
      { label: "자격명", width: 30 },
      { label: "취득일", width: 22 },
      { label: "등록번호", width: 26 },
      { label: "발행처", width: 22 },
    ],
    input.licenses
      .filter((l) => (l.name ?? "").trim())
      .map((l) => [l.name, l.acquired_date ?? "", l.registration_number ?? "", l.issuer ?? ""]),
    YELLOW
  );
  const awards = input.awards.filter((a) => (a.name ?? "").trim());
  if (awards.length > 0) {
    w.section("■ 수상경력", PINK);
    w.table(
      [
        { label: "수상명", width: 30 },
        { label: "수상일", width: 20 },
        { label: "수여기관", width: 28 },
        { label: "사유", width: 22 },
      ],
      awards.map((a) => [a.name, a.date ?? "", a.issuer ?? "", a.reason ?? ""]),
      PINK
    );
  }
  const trainings = input.trainings.filter((t) => (t.name ?? "").trim());
  if (trainings.length > 0) {
    w.section("■ 교육이수", GREEN);
    w.table(
      [
        { label: "교육명", width: 32 },
        { label: "교육기관", width: 28 },
        { label: "교육기간", width: 26 },
        { label: "시간", width: 14 },
      ],
      trainings.map((t) => [t.name, t.institution ?? "", range(t.start_date, t.end_date), t.hours ?? ""]),
      GREEN
    );
  }
  // 첨부서류 — 파일 내용 없이 목록만.
  w.section("■ 첨부서류", BLUE);
  w.table(
    [
      { label: "서류", width: 45 },
      { label: "제출 파일", width: 55 },
    ],
    attachments.map((a) => [a.label, a.fileName ?? "미제출"]),
    BLUE
  );

  // ===== 2페이지: 자기소개서 =====
  w.newPage();
  w.strip();
  w.bigTitle("자기소개서");
  w.strip();
  w.section("1. 수련관 지원동기 및 입사 후 포부", BLUE);
  body(w, input.motivation);
  w.section("2. 해당 분야 자기개발 계획", GREEN);
  body(w, input.self_development);
  w.section("3. 직무 관련 경력 및 경험에 대한 소속에서의 역할과 활동 결과", YELLOW);
  body(w, input.career_summary);
  if ((input.philosophy ?? "").trim()) {
    w.section("4. 청소년관과 직업관·삶의 철학", PINK);
    body(w, input.philosophy);
  }

  // ===== 3페이지: 동의·서명 =====
  w.newPage();
  w.section("■ 개인정보 수집·이용 동의", BLUE);
  const yn = (v: boolean) => (v ? "동의함" : "미동의");
  w.table(
    [
      { label: "동의 항목", width: 60 },
      { label: "동의 여부", width: 40 },
    ],
    [
      ["개인정보 수집·이용 동의", yn(input.agreed_privacy)],
      ["민감정보 처리 동의", yn(input.agreed_criminal_check)],
      ["기재사항 사실 확인", yn(input.agreed_truth)],
    ],
    BLUE
  );
  w.y += 6;
  w.paragraph(`동의일시 : ${input.consent_at ? fmtKstDateTime(input.consent_at) : "-"}`, {
    size: 9.5,
    color: GRAY,
    gap: 16,
  });
  w.paragraph("위 본인은 위와 같이 지원서를 제출하며 기재사항이 사실임을 확인합니다.", {
    size: 11,
    gap: 14,
  });
  if (input.consent_at) w.paragraph(kstDateLine(input.consent_at), { size: 11, align: "right", gap: 8 });

  // 서명 줄 — 손글씨 이미지 우선, 없으면 타이핑 이름.
  w.ensure(60);
  const signW = 150;
  const signH = 56;
  const label = w.fit(`성  명 : ${input.name || ""}     (서명)`);
  const labelW = w.width(label, 11);
  const right = MX + CW;
  const typed = input.consent_signature_type === "typed" ? (input.consent_signature_text ?? "").trim() : "";
  const sigWidth = sign ? signW : typed ? w.width(w.fit(typed, true), 14, true) : 0;
  const labelX = right - sigWidth - 8 - labelW;
  w.text(label, labelX, w.y + signH / 2 - 6, 11);
  if (sign) {
    const scale = Math.min(signW / sign.width, signH / sign.height);
    w.page.drawImage(sign, {
      x: right - sign.width * scale,
      y: H - w.y - signH,
      width: sign.width * scale,
      height: sign.height * scale,
    });
  } else if (typed) {
    w.text(w.fit(typed, true), right - sigWidth, w.y + signH / 2 - 8, 14, { bold: true });
  }
  w.y += signH + 8;

  return pdf.save();
}
