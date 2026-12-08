// =====================================================================
// 기관방문 대장(연도별) — 순수 함수(화면 [대장] 탭·엑셀·PDF 공용, DB 접근 없음).
//   * 대장 = 방문함(visited)만. 홈페이지에서 삭제된 신청은 뺍니다(마감 때 번호가 붙은 것은 남김).
//   * 번호 "2026-001": 연도 안에서 방문일 → 신청번호 순.
//     마감 전에는 여기서 계산한 값, 마감된 해는 저장된 ledger_no(마감 때 고정한 값).
//   * 인원 = 실제 인원 → 없으면 신청 인원(신청 글자에서 읽은 값) → 없으면 0.
//   * 청소년/기타 = 기관 유형 기준(학교·대학 = 청소년) — 사업실적·통계와 같은 isYouthOrgType.
// =====================================================================

import { isYouthOrgType, type OrgType, type PurposeCategory, type VisitStatus } from "@/lib/erp/institutionClassify";

export type LedgerSourceRow = {
  id: number;
  institutionName: string;
  visitDate: string | null;
  visitTime: string | null;
  removed: boolean;
  visitStatus: VisitStatus;
  personsAuto: number | null;
  personsActual: number | null;
  purposeCategory: PurposeCategory;
  orgType: OrgType;
  reviewedBy: string | null;
  staffNote: string | null;
  ledgerNo?: string | null;
  manual?: boolean; // 직접 등록
};

export type LedgerEntry = {
  id: number;
  no: string; // "2026-001", 마감된 해인데 저장 번호가 없으면 ""
  visitDate: string;
  visitTime: string | null;
  institutionName: string;
  orgType: OrgType;
  purposeCategory: PurposeCategory;
  persons: number;
  personsFromApplication: boolean; // 실제 인원이 비어 신청 인원을 씀
  youth: boolean;
  reviewedBy: string | null;
  staffNote: string | null;
  manual: boolean;
};

export type LedgerSummary = { visits: number; institutions: number; persons: number; youth: number; other: number };

const WD = ["일", "월", "화", "수", "목", "금", "토"];
export const ledgerDateLabel = (ymd: string): string => {
  const d = new Date(`${ymd}T00:00:00Z`);
  return `${ymd}(${WD[d.getUTCDay()]})`;
};

export const ledgerNoOf = (year: number, seq: number): string => `${year}-${String(seq).padStart(3, "0")}`;

const normName = (s: string) => s.replace(/\s+/g, "").replace(/[()（）·•,]/g, "");

const inYear = (r: LedgerSourceRow, year: number) => !!r.visitDate && Number(r.visitDate.slice(0, 4)) === year;

// 마감 전 번호 매기기(마감할 때 저장할 값도 이것) — 대상 신청과 번호.
export function computeLedgerNumbers(rows: LedgerSourceRow[], year: number): { id: number; no: string }[] {
  return rows
    .filter((r) => inYear(r, year) && !r.removed && r.visitStatus === "visited")
    .sort((a, b) => a.visitDate!.localeCompare(b.visitDate!) || a.id - b.id)
    .map((r, i) => ({ id: r.id, no: ledgerNoOf(year, i + 1) }));
}

export function buildLedger(rows: LedgerSourceRow[], year: number, closed: boolean): { entries: LedgerEntry[]; summary: LedgerSummary } {
  let picked: { row: LedgerSourceRow; no: string }[];
  if (closed) {
    // 마감된 해 — 저장된 번호가 있는 신청(삭제됐어도 남김) + 혹시 번호 없이 방문함인 신청(번호 빈칸).
    picked = rows
      .filter((r) => inYear(r, year) && (r.ledgerNo || (!r.removed && r.visitStatus === "visited")))
      .map((row) => ({ row, no: row.ledgerNo ?? "" }))
      .sort(
        (a, b) =>
          (a.no ? 0 : 1) - (b.no ? 0 : 1) ||
          a.no.localeCompare(b.no) ||
          a.row.visitDate!.localeCompare(b.row.visitDate!) ||
          a.row.id - b.row.id,
      );
  } else {
    const byId = new Map(rows.map((r) => [r.id, r]));
    picked = computeLedgerNumbers(rows, year).map((x) => ({ row: byId.get(x.id)!, no: x.no }));
  }

  const names = new Set<string>();
  const summary: LedgerSummary = { visits: 0, institutions: 0, persons: 0, youth: 0, other: 0 };
  const entries = picked.map(({ row, no }) => {
    const fromApp = row.personsActual == null;
    const persons = row.personsActual ?? row.personsAuto ?? 0;
    const youth = isYouthOrgType(row.orgType);
    summary.visits++;
    summary.persons += persons;
    if (youth) summary.youth += persons;
    else summary.other += persons;
    names.add(normName(row.institutionName));
    return {
      id: row.id,
      no,
      visitDate: row.visitDate!,
      visitTime: row.visitTime,
      institutionName: row.institutionName,
      orgType: row.orgType,
      purposeCategory: row.purposeCategory,
      persons,
      personsFromApplication: fromApp,
      youth,
      reviewedBy: row.reviewedBy,
      staffNote: row.staffNote,
      manual: !!row.manual,
    } satisfies LedgerEntry;
  });
  summary.institutions = names.size;
  return { entries, summary };
}

export const ledgerSummaryText = (s: LedgerSummary): string =>
  `방문 ${s.visits}건 · ${s.institutions}개 기관 · ${s.persons}명(청소년 ${s.youth} · 기타 ${s.other})`;

export const ledgerTitle = (year: number): string => `${year}년 기관방문 대장 · 동래구청소년센터`;

// 표 칸(화면 외 출력 공용) — 신청자 이름·연락처는 없습니다.
//   인원 = 실제 인원(없으면 신청 인원, 숫자 뒤 * 표시), 청소년·기타 칸에는 그 인원을 기관유형에 따라 한쪽에만.
export const LEDGER_HEADERS = ["번호", "방문일", "기관명", "기관유형", "목적 분류", "인원", "청소년", "기타", "담당자", "비고"] as const;

export const ledgerVisitLabel = (e: Pick<LedgerEntry, "visitDate" | "visitTime">): string =>
  `${ledgerDateLabel(e.visitDate)}${e.visitTime ? ` ${e.visitTime}` : ""}`;

// 출력용 한 줄(글자) — PDF·화면 공용.
export function ledgerCells(e: LedgerEntry): string[] {
  return [
    e.no || "-",
    ledgerVisitLabel(e),
    e.institutionName,
    e.orgType,
    e.purposeCategory,
    `${e.persons}${e.personsFromApplication ? "*" : ""}`,
    e.youth ? String(e.persons) : "",
    e.youth ? "" : String(e.persons),
    e.reviewedBy ?? "",
    e.staffNote ?? "",
  ];
}

export const LEDGER_PERSONS_NOTE = "인원: 실제 인원, * 는 실제 인원이 비어 신청 인원을 쓴 것 · 청소년 = 기관유형 학교·대학";
