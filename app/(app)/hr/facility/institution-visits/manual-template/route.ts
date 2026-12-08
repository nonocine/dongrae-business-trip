import ExcelJS from "exceljs";
import { requireFacilityAccess } from "@/lib/facilityAccess";
import { MANUAL_HEADERS } from "@/lib/erp/institutionManual";
import { ORG_TYPES } from "@/lib/erp/institutionClassify";

// 기관방문 직접 등록 엑셀 양식 — 시트 '기록'(머리줄만) + '작성 안내'(예시·규칙). M0·facility.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireFacilityAccess();
  } catch {
    return new Response("시설관리 권한이 없습니다.", { status: 403 });
  }
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("기록");
  ws.columns = [14, 14, 34, 10, 40, 12, 30].map((width) => ({ width }));
  ws.addRow([...MANUAL_HEADERS]);
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F3A5F" } };
  head.alignment = { horizontal: "center" };
  ws.getColumn(1).numFmt = "yyyy-mm-dd";
  ws.views = [{ state: "frozen", ySplit: 1 }];
  // 기관유형 칸 고르기(빈칸 허용 — 비우면 자동 추정).
  for (let r = 2; r <= 1001; r++) {
    ws.getCell(r, 6).dataValidation = { type: "list", allowBlank: true, formulae: [`"${ORG_TYPES.join(",")}"`] };
  }

  const guide = wb.addWorksheet("작성 안내");
  guide.columns = [{ width: 16 }, { width: 70 }];
  const rows: [string, string][] = [
    ["방문일", "필수. 2026-03-05 처럼(2026.3.5 · 2026/3/5 · 엑셀 날짜도 됨). 오늘·지난 날짜는 '방문함', 앞으로는 '예정'으로 등록"],
    ["시간", "선택. 14:00 또는 14:00~16:00"],
    ["기관명", "필수"],
    ["인원", "선택. 숫자만 뽑습니다(20명 → 20, 15~20명 → 20, 학생 20명 교사 2명 → 22)"],
    ["목적", "선택. 목적 분류(견학·협약·회의·교육·연수·행사·기타)는 이 글자로 자동 추정 — 등록 뒤 상세에서 고칠 수 있음"],
    ["기관유형", `선택. ${ORG_TYPES.join(" · ")} 중 하나. 비우면 기관명으로 자동 추정(학교·대학 = 청소년 실적)`],
    ["비고", "선택. 대장 비고 칸에 들어갑니다"],
    ["", ""],
    ["예시", "2026-03-05 | 14:00~15:30 | 부산OO중학교 | 25명 | 진로 체험 견학 | 학교 | 담임 교사 인솔"],
    ["중복", "같은 방문일에 비슷한 기관명이 이미 있으면 미리보기에서 '이미 있는 것으로 보임'으로 따로 셉니다"],
    ["알림", "직접 등록은 슬랙·공지 알림이 나가지 않습니다"],
  ];
  for (const r of rows) guide.addRow(r);
  guide.getColumn(1).font = { bold: true };
  guide.getColumn(2).alignment = { wrapText: true };

  const buf = await wb.xlsx.writeBuffer();
  return new Response(buf as ArrayBuffer, {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent("기관방문_직접등록_양식.xlsx")}`,
      "Cache-Control": "no-store",
    },
  });
}
