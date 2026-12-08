// 기관방문 대장(연도별) 순수 함수 검증 — DB 접근 없음.
import assert from "node:assert/strict";
import { buildLedger, computeLedgerNumbers, ledgerCells, ledgerSummaryText, type LedgerSourceRow } from "../lib/erp/institutionLedger";

const base = (over: Partial<LedgerSourceRow>): LedgerSourceRow => ({
  id: 1,
  institutionName: "기관",
  visitDate: "2026-03-05",
  visitTime: "14:00",
  removed: false,
  visitStatus: "visited",
  personsAuto: 10,
  personsActual: null,
  purposeCategory: "견학",
  orgType: "학교",
  reviewedBy: "담당",
  staffNote: null,
  ledgerNo: null,
  ...over,
});

const rows: LedgerSourceRow[] = [
  base({ id: 40, visitDate: "2026-05-01", institutionName: "부산중학교", personsActual: 30 }),
  base({ id: 12, visitDate: "2026-02-10", institutionName: "동명대학교", orgType: "대학", personsAuto: 7 }),
  base({ id: 11, visitDate: "2026-05-01", institutionName: "광주청소년센터", orgType: "청소년기관", personsAuto: 12 }),
  base({ id: 13, visitDate: "2026-06-01", visitStatus: "no_show" }),
  base({ id: 14, visitDate: "2026-06-02", visitStatus: "scheduled" }),
  base({ id: 15, visitDate: "2026-06-03", removed: true }),
  base({ id: 16, visitDate: "2025-12-30", institutionName: "작년" }),
  base({ id: 17, visitDate: "2026-07-01", institutionName: "부산 중학교", personsAuto: null, personsActual: null }),
];

// 번호: 방문일 → 신청번호 순, 방문함·삭제 제외만.
assert.deepEqual(computeLedgerNumbers(rows, 2026), [
  { id: 12, no: "2026-001" },
  { id: 11, no: "2026-002" },
  { id: 40, no: "2026-003" },
  { id: 17, no: "2026-004" },
]);

const open = buildLedger(rows, 2026, false);
assert.equal(open.entries.length, 4);
assert.equal(open.entries[2].persons, 30); // 실제 인원 우선
assert.equal(open.entries[2].personsFromApplication, false);
assert.equal(open.entries[0].persons, 7); // 신청 인원
assert.equal(open.entries[0].personsFromApplication, true);
assert.equal(open.entries[3].persons, 0); // 둘 다 없으면 0
// 요약: 7(대학, 청소년) + 12(청소년기관, 기타) + 30(학교) + 0 — 기관명 띄어쓰기 무시로 3개 기관.
assert.deepEqual(open.summary, { visits: 4, institutions: 3, persons: 49, youth: 37, other: 12 });
assert.equal(ledgerSummaryText(open.summary), "방문 4건 · 3개 기관 · 49명(청소년 37 · 기타 12)");
assert.deepEqual(ledgerCells(open.entries[0]), ["2026-001", "2026-02-10(화) 14:00", "동명대학교", "대학", "견학", "7*", "7", "", "담당", ""]);

// 마감된 해: 저장 번호 사용·삭제됐어도 번호 있으면 남김, 번호 없는 방문함은 뒤에 빈 번호.
const closedRows = rows.map((r) =>
  r.id === 12 ? { ...r, ledgerNo: "2026-002" } : r.id === 15 ? { ...r, ledgerNo: "2026-001" } : r.id === 40 ? { ...r, ledgerNo: "2026-003" } : r,
);
const closed = buildLedger(closedRows, 2026, true);
assert.deepEqual(
  closed.entries.map((e) => [e.id, e.no]),
  [
    [15, "2026-001"],
    [12, "2026-002"],
    [40, "2026-003"],
    [11, ""],
    [17, ""],
  ],
);

// 다른 해·빈 해.
assert.equal(buildLedger(rows, 2025, false).entries[0].no, "2025-001");
assert.equal(buildLedger(rows, 2024, false).entries.length, 0);

console.log("✓ 기관방문 대장 번호·인원·청소년/기타·요약·마감 번호");
