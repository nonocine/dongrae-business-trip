// =====================================================================
// 기관방문 대장 엑셀 — /hr/facility/institution-visits/export?year=YYYY
//   * 시트 1 '연간 통계': 월별 방문 건수·인원·미확인·예정 + 합계, 방문률, 목적별·기관 유형별, 상위 10 기관.
//   * 시트 2 '상세 목록': 그 해 방문일의 신청 전부(홈페이지에서 삭제된 것 제외).
//   * 신청자 연락처는 넣지 않습니다(이름도 뺍니다 — 통계·보고용 파일).
//   * DB 의존 없음 — Route Handler 가 데이터를 만들어 넘깁니다(lib/facilityLedger 와 같은 구성).
// =====================================================================

import ExcelJS from "exceljs";
import { isYouthOrgType, VISIT_STATUS_LABEL, visitPersons, type OrgType, type PurposeCategory, type VisitStatus } from "@/lib/erp/institutionClassify";
import type { VisitYearStats } from "@/lib/erp/institutionStats";
import { ledgerDateLabel, ledgerSummaryText, ledgerTitle, type LedgerEntry, type LedgerSummary } from "@/lib/erp/institutionLedger";

const NAVY = "FF1F3A5F";
const TOTAL_FILL = "FFDCE3EE";

export type LedgerXlsxRow = {
  id: number;
  visitDate: string | null;
  visitTime: string | null;
  institutionName: string;
  orgType: OrgType;
  purposeCategory: PurposeCategory;
  visitStatus: VisitStatus;
  needsCheck: boolean;
  personsText: string | null;
  personsAuto: number | null;
  personsActual: number | null;
  purpose: string | null;
  staffNote: string | null;
  reviewedBy: string | null;
};

function header(ws: ExcelJS.Worksheet, rowNo: number) {
  const r = ws.getRow(rowNo);
  r.font = { bold: true, color: { argb: "FFFFFFFF" } };
  r.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
  r.alignment = { vertical: "middle", horizontal: "center" };
}

export async function buildInstitutionVisitWorkbook(input: { title: string; stats: VisitYearStats; rows: LedgerXlsxRow[] }): Promise<ArrayBuffer> {
  const { stats } = input;
  const wb = new ExcelJS.Workbook();
  wb.created = new Date();

  // --- 시트 1 ---
  const ws = wb.addWorksheet("연간 통계");
  ws.columns = [{ width: 18 }, { width: 12 }, { width: 12 }, { width: 12 }, { width: 12 }, { width: 12 }, { width: 12 }];
  ws.addRow([input.title]).font = { bold: true, size: 13 };
  ws.addRow(["기준: 방문함만 실적 · 미확인(지난 방문인데 예정) 따로 · 시험 신청·취소 제외 · 청소년 = 기관 유형 학교·대학(사업실적과 같음)"]).font = { size: 9, color: { argb: "FF666666" } };
  ws.addRow([]);
  ws.addRow(["월", "방문(건)", "인원(명)", "청소년(명)", "기타(명)", "미확인(건)", "예정(건)"]);
  header(ws, ws.rowCount);
  for (const m of stats.months) ws.addRow([`${m.month}월`, m.visits, m.persons, m.youth, m.other, m.unconfirmed, m.scheduled]);
  const total = ws.addRow(["합계", stats.visited, stats.visitedPersons, stats.youthPersons, stats.otherPersons, stats.unconfirmed, stats.upcoming]);
  total.font = { bold: true };
  total.fill = { type: "pattern", pattern: "solid", fgColor: { argb: TOTAL_FILL } };
  ws.addRow([]);
  ws.addRow(["방문률", stats.visitRate == null ? "-" : Math.round(stats.visitRate * 1000) / 10 + "%", "", "", ""]);
  ws.addRow(["신청(시험 제외)", stats.applications]);
  ws.addRow(["노쇼", stats.noShow]);
  ws.addRow(["취소", stats.cancelled]);
  ws.addRow(["시험 신청", stats.test]);
  ws.addRow([]);
  ws.addRow(["목적 분류", "방문(건)", "인원(명)"]);
  header(ws, ws.rowCount);
  for (const x of stats.byPurpose) ws.addRow([x.key, x.count, x.persons]);
  ws.addRow([]);
  ws.addRow(["기관 유형", "방문(건)", "인원(명)"]);
  header(ws, ws.rowCount);
  for (const x of stats.byOrgType) ws.addRow([x.key, x.count, x.persons]);
  ws.addRow([]);
  ws.addRow(["자주 온 기관(상위 10)", "방문(회)", "인원(명)"]);
  header(ws, ws.rowCount);
  for (const x of stats.topInstitutions) ws.addRow([x.name, x.count, x.persons]);
  ws.getColumn(1).width = 34;
  for (const c of [2, 3, 4, 5, 6, 7]) ws.getColumn(c).numFmt = "#,##0";

  // --- 시트 2 ---
  const ds = wb.addWorksheet("상세 목록");
  ds.columns = [
    { header: "신청번호", key: "id", width: 9 },
    { header: "방문일", key: "date", width: 12 },
    { header: "시간", key: "time", width: 14 },
    { header: "기관명", key: "name", width: 32 },
    { header: "기관 유형", key: "org", width: 11 },
    { header: "구분", key: "youth", width: 8 },
    { header: "목적 분류", key: "cat", width: 10 },
    { header: "상태", key: "status", width: 10 },
    { header: "신청 인원(글자)", key: "ptext", width: 14 },
    { header: "실제 인원", key: "pactual", width: 10 },
    { header: "실적 인원", key: "pused", width: 10 },
    { header: "목적", key: "purpose", width: 50 },
    { header: "메모", key: "note", width: 30 },
    { header: "정리한 사람", key: "by", width: 11 },
  ];
  header(ds, 1);
  for (const r of input.rows) {
    ds.addRow({
      id: r.id,
      date: r.visitDate ?? "",
      time: r.visitTime ?? "",
      name: r.institutionName,
      org: r.orgType,
      youth: isYouthOrgType(r.orgType) ? "청소년" : "기타",
      cat: r.purposeCategory,
      status: r.needsCheck ? "확인 필요" : VISIT_STATUS_LABEL[r.visitStatus],
      ptext: r.personsText ?? "",
      pactual: r.personsActual ?? "",
      pused: r.visitStatus === "visited" ? visitPersons({ persons_actual: r.personsActual, persons_auto: r.personsAuto }) : "",
      purpose: r.purpose ?? "",
      note: r.staffNote ?? "",
      by: r.reviewedBy ?? "",
    });
  }
  ds.getColumn("purpose").alignment = { wrapText: true, vertical: "top" };
  ds.views = [{ state: "frozen", ySplit: 1 }];

  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

// =====================================================================
// 연도별 기관방문 '대장' 엑셀(2026-12) — /hr/facility/institution-visits/ledger-export?year=&format=xlsx
//   제목 "○○○○년 기관방문 대장 · 동래구청소년센터", 출력일·마감 상태·연간 요약, 대장 칸 그대로.
//   신청자 이름·연락처 없음. 인원은 숫자 칸(신청 인원을 쓴 줄은 '인원 기준'에 '신청').
// =====================================================================
export async function buildInstitutionLedgerBookWorkbook(input: {
  year: number;
  printedOn: string;
  statusText: string;
  entries: LedgerEntry[];
  summary: LedgerSummary;
}): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  wb.created = new Date();
  const ws = wb.addWorksheet(`${input.year}년 대장`, {
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  const cols = [
    { h: "번호", w: 10 },
    { h: "방문일", w: 16 },
    { h: "시간", w: 13 },
    { h: "기관명", w: 34 },
    { h: "기관유형", w: 11 },
    { h: "목적 분류", w: 10 },
    { h: "인원", w: 8 },
    { h: "인원 기준", w: 9 },
    { h: "청소년", w: 8 },
    { h: "기타", w: 8 },
    { h: "담당자", w: 10 },
    { h: "비고", w: 40 },
  ];
  ws.columns = cols.map((c) => ({ width: c.w }));
  ws.addRow([ledgerTitle(input.year)]).font = { bold: true, size: 14 };
  ws.mergeCells(1, 1, 1, cols.length);
  ws.addRow([`출력일 ${input.printedOn} · ${input.statusText}`]).font = { size: 9, color: { argb: "FF666666" } };
  ws.addRow([ledgerSummaryText(input.summary)]).font = { bold: true };
  ws.addRow(["인원: 실제 인원, 비어 있으면 신청 인원('인원 기준' 신청) · 청소년 = 기관유형 학교·대학"]).font = { size: 9, color: { argb: "FF666666" } };
  ws.addRow([]);
  ws.addRow(cols.map((c) => c.h));
  const headRow = ws.rowCount;
  header(ws, headRow);
  for (const e of input.entries) {
    ws.addRow([
      e.no || "",
      ledgerDateLabel(e.visitDate),
      e.visitTime ?? "",
      e.institutionName,
      e.orgType,
      e.purposeCategory,
      e.persons,
      e.personsFromApplication ? "신청" : "실제",
      e.youth ? e.persons : 0,
      e.youth ? 0 : e.persons,
      e.reviewedBy ?? "",
      e.staffNote ?? "",
    ]);
  }
  const total = ws.addRow(["합계", `${input.summary.visits}건`, "", `${input.summary.institutions}개 기관`, "", "", input.summary.persons, "", input.summary.youth, input.summary.other, "", ""]);
  total.font = { bold: true };
  total.fill = { type: "pattern", pattern: "solid", fgColor: { argb: TOTAL_FILL } };
  for (const c of [7, 9, 10]) ws.getColumn(c).numFmt = "#,##0";
  ws.getColumn(12).alignment = { wrapText: true, vertical: "top" };
  ws.views = [{ state: "frozen", ySplit: headRow }];
  ws.pageSetup.printTitlesRow = `${headRow}:${headRow}`;
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}
