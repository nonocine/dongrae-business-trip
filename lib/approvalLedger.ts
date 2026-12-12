import "server-only";
// 전자결재 문서대장(엑셀) — 결재함 '전체'(내가 볼 수 있는 문서)와 같은 범위·연도·검색.
//   칸: 번호 · 일자(기안) · 제목 · 기안자 · 결재 상태 · 완료일 · 공개/보안 · 보존기간
import ExcelJS from "exceljs";
import { DOC_STATUS_LABEL, RETENTIONS, ymdDot } from "@/lib/approval";
import type { InboxRow } from "@/lib/approvalServer";

export async function buildApprovalLedger(input: { title: string; rows: InboxRow[] }): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("문서대장", { pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.columns = [
    { key: "no", width: 16 },
    { key: "date", width: 12 },
    { key: "title", width: 52 },
    { key: "drafter", width: 10 },
    { key: "status", width: 10 },
    { key: "done", width: 12 },
    { key: "open", width: 10 },
    { key: "keep", width: 10 },
  ];
  ws.mergeCells("A1:H1");
  ws.getCell("A1").value = input.title;
  ws.getCell("A1").font = { bold: true, size: 14 };
  ws.getCell("A1").alignment = { horizontal: "center" };
  const head = ws.getRow(3);
  head.values = ["번호", "일자", "제목", "기안자", "결재 상태", "완료일", "공개/보안", "보존기간"];
  head.font = { bold: true };
  head.eachCell((c) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF3F8" } };
    c.alignment = { horizontal: "center", vertical: "middle" };
  });
  const keepLabel = new Map(RETENTIONS.map((r) => [r.value as string, r.label]));
  input.rows.forEach((r, i) => {
    const row = ws.getRow(4 + i);
    row.values = [
      r.doc_no_label ?? "",
      ymdDot(r.date),
      r.title,
      r.drafter_name ?? "",
      DOC_STATUS_LABEL[r.status] ?? r.status,
      ymdDot(r.completed_at),
      r.secret ? "보안" : "공개",
      r.retention ? (keepLabel.get(r.retention) ?? r.retention) : "",
    ];
    row.getCell(3).alignment = { wrapText: true, vertical: "top" };
  });
  const last = 3 + input.rows.length;
  for (let r = 3; r <= last; r++)
    for (let c = 1; c <= 8; c++)
      ws.getCell(r, c).border = { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } };
  ws.views = [{ state: "frozen", ySplit: 3 }];
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}
