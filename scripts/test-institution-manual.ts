// 기관방문 직접 등록 순수 함수 검증 — DB 접근 없음.
import assert from "node:assert/strict";
import {
  buildManualPreview,
  cellText,
  normalizeYmd,
  similarInstitution,
  validateManualInput,
  type ManualInput,
} from "../lib/erp/institutionManual";

const today = "2026-12-08";
const inp = (o: Partial<ManualInput>): ManualInput => ({
  visitDate: "2026-03-05",
  visitTime: "",
  institutionName: "부산중앙중학교",
  persons: "25명",
  purpose: "진로 체험 견학",
  orgType: "",
  staffNote: "",
  ...o,
});

// 날짜 글자
assert.equal(normalizeYmd("2026.3.5"), "2026-03-05");
assert.equal(normalizeYmd("2026. 3. 5."), "2026-03-05");
assert.equal(normalizeYmd("2026년 3월 5일"), "2026-03-05");
assert.equal(normalizeYmd("20260305"), "2026-03-05");
assert.equal(normalizeYmd("2026-02-30"), null);
assert.equal(normalizeYmd("3/5"), null);

// 정상 — 지난 날짜는 방문함, 인원 숫자 뽑기, 기관유형·목적 자동 추정.
const a = validateManualInput(inp({}), today);
assert.ok(a.ok);
if (a.ok) {
  assert.equal(a.record.visitStatus, "visited");
  assert.equal(a.record.persons, 25);
  assert.equal(a.record.orgType, "학교");
  assert.equal(a.record.orgTypeGuessed, true);
  assert.equal(a.record.purposeCategory, "견학");
}
// 오늘은 방문함, 앞으로는 예정.
const t = validateManualInput(inp({ visitDate: today }), today);
assert.ok(t.ok && t.record.visitStatus === "visited");
const f = validateManualInput(inp({ visitDate: "2027-01-10", persons: "15~20" }), today);
assert.ok(f.ok && f.record.visitStatus === "scheduled" && f.record.persons === 20);
// 기관유형 직접 지정, 인원 비움 허용.
const g = validateManualInput(inp({ orgType: "복지기관", persons: "" }), today);
assert.ok(g.ok && g.record.orgType === "복지기관" && !g.record.orgTypeGuessed && g.record.persons === null);
// 오류
const e = validateManualInput(inp({ visitDate: "", institutionName: " ", persons: "많이", orgType: "회사" }), today);
assert.ok(!e.ok);
if (!e.ok) assert.equal(e.errors.length, 4);
assert.ok(!validateManualInput(inp({ visitDate: "2030-01-01" }), today).ok); // 2년 넘는 미래

// 비슷한 기관명
assert.ok(similarInstitution("동명대학교", "동명 대학교"));
assert.ok(similarInstitution("(주)동래기업", "동래기업"));
assert.ok(similarInstitution("광주청소년활동진흥센터", "광주청소년활동진흥센터 외 2곳"));
assert.ok(!similarInstitution("부산중학교", "서울고등학교"));
assert.ok(!similarInstitution("동래구청", "동래구청소년센터 운영위원회"));

// 미리보기: 정상·오류·이미 있음(DB)·파일 안 중복·마감된 해
const preview = buildManualPreview(
  [
    { line: 2, input: inp({}) },
    { line: 3, input: inp({ institutionName: "동명대학교", visitDate: "2026-04-01" }) },
    { line: 4, input: inp({ visitDate: "x" }) },
    { line: 5, input: inp({ institutionName: "부산 중앙중학교" }) },
    { line: 6, input: inp({ visitDate: "2025-05-05", institutionName: "작년기관" }) },
  ],
  [{ id: 12, visitDate: "2026-04-01", institutionName: "동명 대학교" }],
  today,
  new Set([2025]),
);
assert.deepEqual(
  preview.rows.map((r) => [r.line, r.record ? (r.duplicateOf ?? "ok") : "error"]),
  [
    [2, "ok"],
    [3, "홈페이지 신청 #12 동명 대학교"],
    [4, "error"],
    [5, "파일 2행"],
    [6, "error"],
  ],
);
assert.deepEqual([preview.ok, preview.error, preview.duplicate], [1, 2, 2]);

// 엑셀 칸 값
assert.equal(cellText(new Date(Date.UTC(2026, 2, 5)), "date"), "2026-03-05");
assert.equal(cellText(46086, "date"), "2026-03-05");
assert.equal(cellText(0.5833333, "time"), "14:00");
assert.equal(cellText(new Date(Date.UTC(1899, 11, 30, 14, 30)), "time"), "14:30");
assert.equal(cellText({ richText: [{ text: "동명" }, { text: "대학교" }] }), "동명대학교");
assert.equal(cellText({ formula: "A1", result: 25 }), "25");

console.log("✓ 기관방문 직접 등록 — 검증·인원·자동 추정·중복·마감·엑셀 칸");
