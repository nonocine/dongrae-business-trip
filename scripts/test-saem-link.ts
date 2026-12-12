// 동래샘들 → 연도별 사업 연결 규칙 · 방카 연도 요약 검사 — npm run test:saem-link
import assert from "node:assert/strict";
import { isTestTerm, projectLinkState, roundTargetsForTerm, suggestBusinessProgram, termFiscalYear } from "../lib/saemLinkRules";
import { summarizeBangkaYear } from "../lib/bangkaYearSummary";

const bps = [
  { id: "a", name: "초등 통합방과후학교 동래미래 아카데미" },
  { id: "d", name: "청소년동아리연합회 Do Go Do Go 동래" },
  { id: "i", name: "방과후아카데미 이음Z음" },
  { id: "h", name: "오케스트라 합주부 동래 feel 하모니" },
  { id: "f", name: "플루트 연습부 동래 feel 하모니" },
  { id: "v", name: "바이올린 연습부 동래 feel 하모니" },
];
assert.equal(suggestBusinessProgram("동래미래 아카데미", "코딩", bps), "a");
assert.equal(suggestBusinessProgram("청소년동아리 Do Go Do Go 동아리", "댄스", bps), "d");
assert.equal(suggestBusinessProgram("방과후아카데미 이음Z음", "국어", bps), "i");
assert.equal(suggestBusinessProgram("오케스트라 feel 하모니", "오케스트라 합주부", bps), "h");
assert.equal(suggestBusinessProgram("오케스트라 feel 하모니", "플루트부", bps), "f");
assert.equal(suggestBusinessProgram("오케스트라 feel 하모니", "바이올린부", bps), "v");
assert.equal(suggestBusinessProgram("오케스트라 feel 하모니", "첼로부", bps), null);
assert.equal(suggestBusinessProgram("주말자원봉사", "봉사", bps), null);
assert.equal(suggestBusinessProgram("스포츠 교육", "몸풀GO", bps), null);
// 사업이 등록부에 없으면(사용 안 함 등) 제안 없음
assert.equal(suggestBusinessProgram("동래미래 아카데미", "코딩", bps.slice(1)), null);

assert.equal(isTestTerm("테스트용2"), true);
assert.equal(isTestTerm("3차시"), false);
assert.equal(termFiscalYear("2027-01-09"), 2027);
assert.equal(termFiscalYear(null), null);

// 차시 하나에 사업 여러 개(오케스트라) → 사업마다 회차, 미연결 강좌는 무시, 같은 사업은 한 번
assert.deepEqual(
  roundTargetsForTerm({ id: "t", start_date: "2026-11-07" }, [
    { business_program_id: "h" },
    { business_program_id: "f" },
    { business_program_id: "f" },
    { business_program_id: null },
  ]),
  [
    { businessProgramId: "h", fiscalYear: 2026 },
    { businessProgramId: "f", fiscalYear: 2026 },
  ],
);
assert.deepEqual(roundTargetsForTerm({ id: "t", start_date: null }, [{ business_program_id: "h" }]), []);

assert.equal(projectLinkState([]), "empty");
assert.equal(projectLinkState([{ business_program_id: null }]), "none");
assert.equal(projectLinkState([{ business_program_id: "a" }, { business_program_id: null }]), "some");
assert.equal(projectLinkState([{ business_program_id: "a" }]), "all");

// 방카: 전체 수업 2일(all) + 이음 1일 + 지음 1일. 학생 A(이음) 3일, B(지음) 3일, C(퇴소 전년) 제외.
const sum = summarizeBangkaYear(
  2026,
  [
    { id: "A", class_code: "ieum", status: "active", enrolled_on: "2026-01-08", left_on: null },
    { id: "B", class_code: "jieum", status: "left", enrolled_on: "2026-01-08", left_on: "2026-11-30" },
    { id: "C", class_code: "ieum", status: "left", enrolled_on: "2025-03-01", left_on: "2025-12-31" },
  ],
  [
    { session_date: "2026-10-01", scope: "all" },
    { session_date: "2026-10-01", scope: "all" },
    { session_date: "2026-10-02", scope: "all" },
    { session_date: "2026-10-05", scope: "ieum" },
    { session_date: "2026-12-10", scope: "jieum" }, // B 퇴소 뒤
    { session_date: "2025-12-01", scope: "all" }, // 다른 해
  ],
  [
    { student_id: "A", start_date: "2026-10-02", end_date: "2026-10-05", status: "approved" },
    { student_id: "B", start_date: "2026-10-01", end_date: null, status: "rejected" },
  ],
);
assert.equal(sum.students, 2);
assert.deepEqual(sum.byClass, { ieum: 2 - 1, jieum: 1, other: 0 });
assert.equal(sum.activeNow, 1);
assert.equal(sum.classDays, 4);
assert.equal(sum.studentDays, 3 + 2); // A: 10/1·10/2·10/5, B: 10/1·10/2
assert.equal(sum.absentDays, 2); // A 10/2·10/5
assert.equal(sum.attendanceRate, 60);
assert.equal(sum.approvedAbsences, 1);
assert.equal(summarizeBangkaYear(2026, [], [], []).attendanceRate, null);

console.log("test-saem-link: ok");
