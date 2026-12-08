// =====================================================================
// 기관방문 직접 등록(홈페이지 신청 없이 온 방문·과거 기록) — 순수 함수(화면·서버·테스트 공용, DB 없음).
//   * 입력 칸: 방문일·시간·기관명·인원·목적·기관유형·비고(엑셀 양식도 같은 칸·같은 순서).
//   * 인원: 글자에서 숫자를 뽑습니다(parsePersons — "20명", "15~20" → 20). 비우면 인원 미상(0으로 셈).
//   * 기관유형·목적 분류: 비면 기관명·목적으로 자동 추정(guessOrgType·guessPurposeCategory).
//   * 방문 상태: 방문일이 오늘이거나 지났으면 '방문함', 앞으로면 '예정'.
//   * 이미 있는 것으로 보이는 기록: 같은 방문일 + 기관명이 비슷함(띄어쓰기·괄호·(주) 무시 후 같거나,
//     한쪽이 절반 이상 길이로 다른 쪽을 품거나, 두 글자 묶음 유사도 0.6 이상).
// =====================================================================

import {
  guessOrgType,
  guessPurposeCategory,
  isOrgType,
  parsePersons,
  type OrgType,
  type PurposeCategory,
  type VisitStatus,
} from "@/lib/erp/institutionClassify";

export const MANUAL_HEADERS = ["방문일", "시간", "기관명", "인원", "목적", "기관유형", "비고"] as const;
export const MANUAL_MAX_ROWS = 1000;

export type ManualInput = {
  visitDate: string;
  visitTime: string;
  institutionName: string;
  persons: string;
  purpose: string;
  orgType: string; // 빈 값 = 자동 추정
  staffNote: string;
};

export type ManualRecord = {
  visitDate: string; // YYYY-MM-DD
  visitTime: string | null;
  institutionName: string;
  personsText: string | null;
  persons: number | null;
  purpose: string | null;
  orgType: OrgType;
  orgTypeGuessed: boolean;
  purposeCategory: PurposeCategory;
  staffNote: string | null;
  visitStatus: VisitStatus;
};

const clean = (v: unknown, max: number) =>
  String(v ?? "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .slice(0, max);

// 날짜 글자 → YYYY-MM-DD. "2026-03-05", "2026.3.5", "2026/3/5", "2026. 3. 5.", "2026년 3월 5일", "20260305".
export function normalizeYmd(raw: string): string | null {
  const s = raw.trim();
  let m = s.match(/^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*[.일]?$/);
  if (!m) m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const addYears = (ymd: string, n: number) => `${Number(ymd.slice(0, 4)) + n}${ymd.slice(4)}`;

export function validateManualInput(input: ManualInput, today: string): { ok: true; record: ManualRecord } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const dateRaw = clean(input.visitDate, 40);
  const visitDate = dateRaw ? normalizeYmd(dateRaw) : null;
  if (!dateRaw) errors.push("방문일이 비었습니다");
  else if (!visitDate) errors.push(`방문일을 읽지 못했습니다(${dateRaw}) — 2026-03-05 처럼 적어 주세요`);
  else if (visitDate < "2000-01-01" || visitDate > addYears(today, 2)) errors.push(`방문일이 범위를 벗어났습니다(${visitDate})`);

  const institutionName = clean(input.institutionName, 200).replace(/\s+/g, " ");
  if (!institutionName) errors.push("기관명이 비었습니다");

  const personsText = clean(input.persons, 100) || null;
  const persons = personsText ? parsePersons(personsText) : null;
  if (personsText && persons == null) errors.push(`인원을 읽지 못했습니다(${personsText})`);

  const purpose = clean(input.purpose, 2000) || null;
  const orgRaw = clean(input.orgType, 40);
  if (orgRaw && !isOrgType(orgRaw)) errors.push(`기관유형은 학교·대학·청소년기관·행정기관·복지기관·민간·기업·기타 중 하나여야 합니다(${orgRaw})`);
  const staffNote = clean(input.staffNote, 1000) || null;
  const visitTime = clean(input.visitTime, 100) || null;

  if (errors.length || !visitDate) return { ok: false, errors };
  return {
    ok: true,
    record: {
      visitDate,
      visitTime,
      institutionName,
      personsText,
      persons,
      purpose,
      orgType: isOrgType(orgRaw) ? orgRaw : guessOrgType(institutionName, purpose),
      orgTypeGuessed: !isOrgType(orgRaw),
      purposeCategory: guessPurposeCategory(purpose, institutionName),
      staffNote,
      visitStatus: visitDate <= today ? "visited" : "scheduled",
    },
  };
}

// --- 비슷한 기관명 ---------------------------------------------------------
export function normInstitution(s: string): string {
  return s
    .toLowerCase()
    .replace(/\(주\)|㈜|주식회사|\(사\)|사단법인|\(재\)|재단법인/g, "")
    .replace(/[\s()（）[\]{}·•,.\-_/'"]/g, "");
}

function bigrams(s: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
  return out;
}

export function similarInstitution(a: string, b: string): boolean {
  const x = normInstitution(a);
  const y = normInstitution(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  // 한쪽이 다른 쪽을 품되 길이가 절반 이상일 때만('동래구청' ⊂ '동래구청소년센터…' 같은 우연 일치 제외).
  if (short.length >= 3 && short.length * 2 >= long.length && long.includes(short)) return true;
  const bx = bigrams(x);
  const by = bigrams(y);
  if (!bx.length || !by.length) return false;
  const pool = [...by];
  let hit = 0;
  for (const g of bx) {
    const i = pool.indexOf(g);
    if (i >= 0) {
      hit++;
      pool.splice(i, 1);
    }
  }
  return (2 * hit) / (bx.length + by.length) >= 0.6;
}

export type ExistingVisitKey = { id: number; visitDate: string | null; institutionName: string };

// 같은 방문일 + 비슷한 기관명인 기존 기록(첫 번째).
export function findSimilarVisit(rec: { visitDate: string; institutionName: string }, existing: ExistingVisitKey[]): ExistingVisitKey | null {
  return existing.find((e) => e.visitDate === rec.visitDate && similarInstitution(e.institutionName, rec.institutionName)) ?? null;
}

// --- 엑셀 올리기 미리보기 ----------------------------------------------------
export type PreviewRow = {
  line: number; // 엑셀 행 번호
  input: ManualInput;
  record: ManualRecord | null;
  errors: string[];
  duplicateOf: string | null; // "기존 #12 동명대학교" / "파일 7행"
};

export type ManualPreview = { rows: PreviewRow[]; ok: number; error: number; duplicate: number };

export function buildManualPreview(
  lines: { line: number; input: ManualInput }[],
  existing: ExistingVisitKey[],
  today: string,
  closedYears: Set<number> = new Set(),
): ManualPreview {
  const seen: { line: number; visitDate: string; institutionName: string }[] = [];
  const rows: PreviewRow[] = lines.map(({ line, input }) => {
    const v = validateManualInput(input, today);
    if (!v.ok) return { line, input, record: null, errors: v.errors, duplicateOf: null };
    const y = Number(v.record.visitDate.slice(0, 4));
    if (closedYears.has(y)) return { line, input, record: null, errors: [`${y}년 대장이 마감되어 등록할 수 없습니다`], duplicateOf: null };
    const dbHit = findSimilarVisit(v.record, existing);
    const fileHit = seen.find((s) => s.visitDate === v.record.visitDate && similarInstitution(s.institutionName, v.record.institutionName));
    seen.push({ line, visitDate: v.record.visitDate, institutionName: v.record.institutionName });
    const duplicateOf = dbHit
      ? `${dbHit.id < 0 ? "직접 등록" : "홈페이지 신청"} #${Math.abs(dbHit.id)} ${dbHit.institutionName}`
      : fileHit
        ? `파일 ${fileHit.line}행`
        : null;
    return { line, input, record: v.record, errors: [], duplicateOf };
  });
  return {
    rows,
    ok: rows.filter((r) => r.record && !r.duplicateOf).length,
    error: rows.filter((r) => !r.record).length,
    duplicate: rows.filter((r) => r.record && r.duplicateOf).length,
  };
}

// --- 엑셀 칸 값 → 글자 ---------------------------------------------------------
// exceljs 셀 값(문자·숫자·Date·서식 글자·수식 결과)을 글자로. kind 로 날짜·시간 칸을 따로 다룹니다.
export function cellText(v: unknown, kind: "date" | "time" | "text" = "text"): string {
  if (v == null) return "";
  if (v instanceof Date) {
    if (kind === "time" || (v.getUTCFullYear() < 1901 && kind !== "date")) {
      return `${String(v.getUTCHours()).padStart(2, "0")}:${String(v.getUTCMinutes()).padStart(2, "0")}`;
    }
    return `${v.getUTCFullYear()}-${String(v.getUTCMonth() + 1).padStart(2, "0")}-${String(v.getUTCDate()).padStart(2, "0")}`;
  }
  if (typeof v === "number") {
    if (kind === "date" && v > 20000 && v < 80000) {
      // 엑셀 날짜 일련번호(1900 체계)
      const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
      return cellText(d, "date");
    }
    if (kind === "time" && v >= 0 && v < 1) {
      const mins = Math.round(v * 24 * 60);
      return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
    }
    return String(v);
  }
  if (typeof v === "object") {
    const o = v as { richText?: { text: string }[]; text?: unknown; result?: unknown };
    if (Array.isArray(o.richText)) return o.richText.map((t) => t.text).join("");
    if (o.result !== undefined) return cellText(o.result, kind);
    if (o.text !== undefined) return cellText(o.text, kind);
  }
  return String(v);
}
