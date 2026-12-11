import ExcelJS from "exceljs";
import { formatTrainingPeriod } from "@/lib/staffTraining";

// 사업별 세부표(일자형/회차형) 한 행 — 구청 서식의 사업별 세부표에 대응합니다.
export type BusinessDetailExportRow = {
  entry_type: "date" | "session";
  entry_date: string | null;
  session_no: number | null;
  session_days: number | null;
  content: string;
  participants_youth: number;
  participants_other: number;
  room_youth: number;
  room_other: number;
};

// 청/기 세부·담당자·운영일수·세부표는 신규 컬럼이라 선택 필드로 둡니다.
//   값이 없는 과거 데이터도 계 컬럼만으로 그대로 출력됩니다.
export type BusinessResultExportRow = {
  category: string;
  program_name: string;
  manager_name?: string;
  sessions: number;
  operating_days?: number;
  participants: number;
  participants_youth?: number;
  participants_other?: number;
  attendance: number;
  attendance_youth?: number;
  attendance_other?: number;
  youth_uses: number;
  other_uses: number;
  status: "draft" | "submitted";
  author_name: string;
  details?: BusinessDetailExportRow[];
};

export type CoinPayExportRow = {
  entry_type: string;
  place: string;
  headcount: number;
  amount: number;
  note: string;
};

export type StaffTrainingExportRow = {
  // 교육 기간 — 하루 교육은 두 값이 같습니다. 서식의 '일자' 칸에는
  //   formatTrainingPeriod 로 만든 기간 문자열을 찍습니다.
  training_date: string;
  training_end_date: string;
  staff_name: string;
  training_name: string;
  location: string;
  organizer: string;
  hours: string;
};

export type PromotionExportRow = {
  activity_date: string;
  category: string;
  // 홍보내용 — 예전의 '제목 + 설명' 을 합친 한 칸(김민정 9/16). 여러 줄일 수 있고
  //   줄바꿈은 Word 에서 docCell 이 <w:br/> 로, Excel 에서 wrapText 로 살립니다.
  title: string;
  count: number;
  url: string;
  // 결과물 — 선택 입력이라 비어 있을 수 있습니다(자동 수집 행은 항상 빈 값).
  deliverable: string | null;
  author_name: string;
};

export type BusinessReportInput = {
  year: number;
  month: number;
  startMonth?: number;
  endMonth?: number;
  periodLabel?: string;
  orgName: string;
  results: BusinessResultExportRow[];
  promotions: PromotionExportRow[];
  coinPay?: CoinPayExportRow[];
  coinPayCumulative?: number;
  staffTrainings?: StaffTrainingExportRow[];
  // Ⅲ 대외협력 — 기관 기록(업무 협약·수상)에서 보고 기간에 든 건. Word 결과보고서만 씁니다.
  agreements?: AgreementExportRow[];
  awards?: AwardExportRow[];
};

export type AgreementExportRow = {
  agreed_on: string;
  partner_name: string;
  content: string;
};

export type AwardExportRow = {
  awarded_on: string;
  award_name: string;
  awarded_by: string;
};

function reportPeriod(input: BusinessReportInput) {
  return {
    startMonth: input.startMonth ?? input.month,
    endMonth: input.endMonth ?? input.month,
    label: input.periodLabel ?? `${input.month}월`,
  };
}

export function calculateBusinessReportTotals(input: BusinessReportInput) {
  const result = input.results.reduce(
    (a, r) => ({
      sessions: a.sessions + r.sessions,
      operatingDays: a.operatingDays + (r.operating_days ?? 0),
      participants: a.participants + r.participants,
      participantsYouth: a.participantsYouth + (r.participants_youth ?? 0),
      participantsOther: a.participantsOther + (r.participants_other ?? 0),
      attendance: a.attendance + r.attendance,
      attendanceYouth: a.attendanceYouth + (r.attendance_youth ?? 0),
      attendanceOther: a.attendanceOther + (r.attendance_other ?? 0),
      youthUses: a.youthUses + r.youth_uses,
      otherUses: a.otherUses + r.other_uses,
    }),
    {
      sessions: 0,
      operatingDays: 0,
      participants: 0,
      participantsYouth: 0,
      participantsOther: 0,
      attendance: 0,
      attendanceYouth: 0,
      attendanceOther: 0,
      youthUses: 0,
      otherUses: 0,
    },
  );
  const totalUses = result.youthUses + result.otherUses;
  const coinPay = (input.coinPay ?? []).reduce(
    (a, r) => ({
      earn: a.earn + (r.entry_type === "차감" ? 0 : r.amount),
      spend: a.spend + (r.entry_type === "차감" ? r.amount : 0),
      headcount: a.headcount + r.headcount,
    }),
    { earn: 0, spend: 0, headcount: 0 },
  );
  return {
    ...result,
    totalUses,
    youthRate: totalUses ? result.youthUses / totalUses : 0,
    promotionCount: input.promotions.reduce((sum, row) => sum + row.count, 0),
    coinPayEarn: coinPay.earn,
    coinPaySpend: coinPay.spend,
    coinPayHeadcount: coinPay.headcount,
    coinPayCumulative: input.coinPayCumulative ?? 0,
    staffTrainingCount: (input.staffTrainings ?? []).length,
  };
}

// Excel 표 머리행·합계행 색. Word 결과보고서는 lib/businessReportDocx.ts 가 센터 양식으로 그립니다.
const navy = "17365D";
const paleGray = "F2F2F2";

function styleSheet(sheet: ExcelJS.Worksheet) {
  sheet.views = [{ state: "frozen", ySplit: 4, showGridLines: false }];
  sheet.pageSetup = {
    orientation: "landscape",
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    paperSize: 9,
    margins: {
      left: 0.3,
      right: 0.3,
      top: 0.5,
      bottom: 0.5,
      header: 0.2,
      footer: 0.2,
    },
  };
  sheet.eachRow((row) => {
    row.alignment = { vertical: "middle", wrapText: true };
  });
}

function applyExcelHeader(row: ExcelJS.Row) {
  row.height = 28;
  row.eachCell((cell) => {
    cell.font = { name: "맑은 고딕", bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: `FF${navy}` },
    };
    cell.alignment = {
      horizontal: "center",
      vertical: "middle",
      wrapText: true,
    };
    cell.border = {
      top: { style: "thin", color: { argb: "FFB8C4D0" } },
      bottom: { style: "thin", color: { argb: "FFB8C4D0" } },
      left: { style: "thin", color: { argb: "FFB8C4D0" } },
      right: { style: "thin", color: { argb: "FFB8C4D0" } },
    };
  });
}

export async function buildBusinessReportWorkbook(
  input: BusinessReportInput,
): Promise<Buffer> {
  const period = reportPeriod(input);
  const totals = calculateBusinessReportTotals(input);
  const wb = new ExcelJS.Workbook();
  wb.creator = input.orgName;
  wb.created = new Date(Date.UTC(input.year, input.month - 1, 1));

  const coinPayRows = input.coinPay ?? [];
  const staffRows = input.staffTrainings ?? [];

  const summary = wb.addWorksheet("종합현황");
  summary.mergeCells("A1:K1");
  summary.getCell("A1").value =
    `${input.year}년 ${period.label} 사업 운영 결과보고`;
  summary.getCell("A1").font = {
    name: "맑은 고딕",
    size: 18,
    bold: true,
    color: { argb: `FF${navy}` },
  };
  summary.getCell("A1").alignment = {
    horizontal: "center",
    vertical: "middle",
  };
  summary.getRow(1).height = 34;
  summary.mergeCells("A2:K2");
  summary.getCell("A2").value = input.orgName;
  summary.getCell("A2").alignment = { horizontal: "right" };
  summary.addRow([]);
  summary.addRow([
    "등록 사업",
    "운영 횟수",
    "참가인원",
    "연인원",
    "실인원",
    "실인원 청",
    "실인원 기",
    "청소년 이용률",
    "홍보·협력",
    "동전PAY 최종",
    "종사자 교육",
  ]);
  summary.addRow([
    input.results.length,
    totals.sessions,
    totals.participants,
    totals.attendance,
    totals.totalUses,
    totals.youthUses,
    totals.otherUses,
    totals.youthRate,
    totals.promotionCount,
    totals.coinPayCumulative,
    totals.staffTrainingCount,
  ]);
  applyExcelHeader(summary.getRow(4));
  summary.getRow(5).font = { name: "맑은 고딕", bold: true, size: 12 };
  summary.getRow(5).alignment = { horizontal: "center", vertical: "middle" };
  summary.getCell("H5").numFmt = "0.0%";
  summary.columns = [14, 14, 14, 14, 14, 13, 13, 18, 14, 16, 14].map(
    (width) => ({ width }),
  );
  styleSheet(summary);

  const results = wb.addWorksheet("사업실적");
  results.addRow([`${input.year}년 ${period.label} 사업실적`]);
  results.mergeCells("A1:P1");
  results.getCell("A1").font = {
    name: "맑은 고딕",
    size: 17,
    bold: true,
    color: { argb: `FF${navy}` },
  };
  results.getCell("A1").alignment = { horizontal: "center" };
  results.addRow([]);
  results.addRow([]);
  results.addRow([
    "분야",
    "사업명",
    "담당자",
    "운영 횟수",
    "운영일수",
    "참가 청",
    "참가 기",
    "참가 계",
    "연인원 청",
    "연인원 기",
    "연인원 계",
    "실인원 청",
    "실인원 기",
    "실인원 계",
    "상태",
    "작성자",
  ]);
  input.results.forEach((r) => {
    // 계 열은 기존 방식대로 수식으로 넣습니다(F+G / I+J / L+M).
    const line = results.rowCount + 1;
    results.addRow([
      r.category,
      r.program_name,
      r.manager_name ?? "",
      r.sessions,
      r.operating_days ?? 0,
      r.participants_youth ?? 0,
      r.participants_other ?? 0,
      { formula: `F${line}+G${line}` },
      r.attendance_youth ?? 0,
      r.attendance_other ?? 0,
      { formula: `I${line}+J${line}` },
      r.youth_uses,
      r.other_uses,
      { formula: `L${line}+M${line}` },
      r.status === "submitted" ? "제출" : "작성 중",
      r.author_name,
    ]);
  });
  const sumTo = results.rowCount;
  const totalRow = results.addRow([
    "합계",
    "",
    "",
    ...["D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N"].map((col) => ({
      formula: `SUM(${col}5:${col}${sumTo})`,
    })),
    // 상태 · 작성자 — 합계 없는 열(평가·주요 내용 열 삭제로 2칸).
    "",
    "",
  ]);
  applyExcelHeader(results.getRow(4));
  totalRow.font = { name: "맑은 고딕", bold: true };
  totalRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: `FF${paleGray}` },
  };
  results.columns = [
    14, 24, 10, 11, 10, 10, 10, 10, 11, 11, 11, 11, 11, 11, 11, 12,
  ].map((width) => ({ width }));
  results.autoFilter = `A4:P${results.rowCount}`;
  styleSheet(results);

  const promotions = wb.addWorksheet("홍보대외협력");
  promotions.addRow([`${input.year}년 ${period.label} 홍보·대외협력`]);
  promotions.mergeCells("A1:G1");
  promotions.getCell("A1").font = {
    name: "맑은 고딕",
    size: 17,
    bold: true,
    color: { argb: `FF${navy}` },
  };
  promotions.getCell("A1").alignment = { horizontal: "center" };
  promotions.addRow([]);
  promotions.addRow([]);
  // 제목·설명 → '홍보내용' 한 열, 그 뒤에 '결과물' 열. 열 수(A~G)와 횟수 열(D)
  //   위치는 그대로라 합계 수식·자동필터 범위는 손대지 않습니다.
  promotions.addRow([
    "날짜",
    "구분",
    "홍보내용",
    "횟수",
    "결과물",
    "URL",
    "작성자",
  ]);
  input.promotions.forEach((r) =>
    promotions.addRow([
      r.activity_date,
      r.category,
      r.title,
      r.count,
      r.deliverable?.trim() || "-",
      r.url,
      r.author_name,
    ]),
  );
  const promoTotal = promotions.addRow([
    "합계",
    "",
    "",
    { formula: `SUM(D5:D${promotions.rowCount})` },
    "",
    "",
    "",
  ]);
  applyExcelHeader(promotions.getRow(4));
  promoTotal.font = { name: "맑은 고딕", bold: true };
  promoTotal.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: `FF${paleGray}` },
  };
  // 홍보내용은 합쳐진 만큼 넓게(줄바꿈은 styleSheet 의 wrapText 로 살아납니다).
  promotions.columns = [14, 14, 52, 8, 20, 34, 14].map((width) => ({ width }));
  promotions.autoFilter = `A4:G${promotions.rowCount}`;
  styleSheet(promotions);

  // --- 신규 시트 2종: 동전PAY / 종사자교육 ------------------------------
  const lastCol = (n: number) => String.fromCharCode(64 + n);

  function addDataSheet(
    name: string,
    title: string,
    headers: string[],
    widths: number[],
    rows: (string | number)[][],
  ) {
    const sheet = wb.addWorksheet(name);
    sheet.addRow([title]);
    sheet.mergeCells(`A1:${lastCol(headers.length)}1`);
    sheet.getCell("A1").font = {
      name: "맑은 고딕",
      size: 17,
      bold: true,
      color: { argb: `FF${navy}` },
    };
    sheet.getCell("A1").alignment = { horizontal: "center" };
    sheet.addRow([]);
    sheet.addRow([]);
    sheet.addRow(headers);
    rows.forEach((row) => sheet.addRow(row));
    applyExcelHeader(sheet.getRow(4));
    sheet.columns = widths.map((width) => ({ width }));
    sheet.autoFilter = `A4:${lastCol(headers.length)}${sheet.rowCount}`;
    styleSheet(sheet);
    return sheet;
  }

  const coinSheet = addDataSheet(
    "동전PAY",
    `${input.year}년 ${period.label} 동전PAY 실적`,
    ["구분", "사용처", "인원", "금액", "비고"],
    [12, 30, 12, 16, 34],
    coinPayRows.map((r) => [
      r.entry_type,
      r.place,
      r.headcount,
      r.amount,
      r.note,
    ]),
  );
  if (coinPayRows.length) {
    const to = coinSheet.rowCount;
    const coinTotal = coinSheet.addRow([
      "기간 합계",
      "",
      { formula: `SUM(C5:C${to})` },
      { formula: `SUM(D5:D${to})` },
      "",
    ]);
    coinTotal.font = { name: "맑은 고딕", bold: true };
    coinTotal.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: `FF${paleGray}` },
    };
  }
  // 최종 금액은 조회 기간과 무관한 센터 전체 누적이라 합계행과 분리해 표기합니다.
  const cumulativeRow = coinSheet.addRow([
    "최종 금액(센터 전체 누적)",
    "",
    "",
    totals.coinPayCumulative,
    "",
  ]);
  cumulativeRow.font = { name: "맑은 고딕", bold: true };

  addDataSheet(
    "종사자교육",
    `${input.year}년 ${period.label} 종사자 교육`,
    ["연번", "일자", "성명", "교육명", "장소", "주최", "수료시간"],
    // 일자 열 너비도 기간 문자열에 맞춰 넓혔습니다(14 → 26).
    [8, 26, 12, 34, 16, 18, 12],
    staffRows.map((r, index) => [
      index + 1,
      formatTrainingPeriod(r.training_date, r.training_end_date),
      r.staff_name,
      r.training_name,
      r.location,
      r.organizer,
      r.hours,
    ]),
  );

  return Buffer.from(await wb.xlsx.writeBuffer());
}
