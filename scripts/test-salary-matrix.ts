// 호봉표 '표 보기' 계산 검사 — npm run test:salary-matrix
import assert from "node:assert/strict";
import { buildGradeMatrix, cellKey, defaultDate, fmtYoy, headcountMonth, headcounts, yearDates, yoyDiff } from "../lib/salaryMatrix";

const r = (id: string, grade: string, step: number, base: number, ef: string) => ({ id, grade, step, base_salary: base, effective_from: ef });
// 2026: 1/1 일부 칸만, 8/1 전체(연중 변경)
const rows = [
  r("a", "6급", 1, 2_000_000, "2026-01-01"),
  r("b", "6급", 1, 2_100_000, "2026-08-01"),
  r("c", "6급", 2, 2_200_000, "2026-08-01"),
  r("d", "1급", 31, 6_000_000, "2026-08-01"),
];
const prev = [r("p1", "6급", 1, 1_950_000, "2025-01-01"), r("p2", "6급", 2, 2_150_000, "2025-01-01")];

assert.deepEqual(yearDates(rows), ["2026-01-01", "2026-08-01"]);
assert.equal(defaultDate(yearDates(rows), "2026-12-12"), "2026-08-01");
assert.equal(defaultDate(yearDates(rows), "2026-03-01"), "2026-01-01");

const aug = buildGradeMatrix(rows, prev, "2026-08-01");
assert.deepEqual(aug.grades.slice(0, 7), ["1급", "2급", "3급", "4급", "5급", "6급", "7급"], "가로는 1급~7급");
assert.equal(aug.steps[0], 1);
assert.equal(aug.steps.at(-1), 31, "세로는 1~최대 호봉");
assert.equal(aug.cells[cellKey("6급", 1)].base, 2_100_000);
assert.equal(aug.cells[cellKey("6급", 1)].changed, true, "1/1 → 8/1 바뀐 칸");
assert.equal(aug.cells[cellKey("6급", 2)].changed, false, "앞 적용일에 없던 칸은 '변경'이 아님");
assert.equal(aug.cells[cellKey("6급", 1)].rowId, "b");
assert.equal(aug.cells[cellKey("3급", 5)].base, null, "없는 칸");

const jan = buildGradeMatrix(rows, prev, "2026-01-01");
assert.equal(jan.cells[cellKey("6급", 1)].base, 2_000_000);
assert.equal(jan.cells[cellKey("6급", 2)].base, null, "1/1 기준엔 아직 없는 칸");
assert.equal(jan.cells[cellKey("6급", 1)].changed, true, "그 해 첫 적용일은 전년 마지막과 비교");

// 적용일에 없는 칸은 앞 단가가 이어지고, 고치면 그 적용일로 새 행(rowId null)
const partial = buildGradeMatrix([r("x", "2급", 3, 3_000_000, "2026-01-01"), r("y", "2급", 4, 3_100_000, "2026-08-01")], [], "2026-08-01");
assert.equal(partial.cells[cellKey("2급", 3)].base, 3_000_000);
assert.equal(partial.cells[cellKey("2급", 3)].rowId, null);

const y = yoyDiff(2_100_000, 1_950_000)!;
assert.equal(y.diff, 150_000);
assert.equal(y.pct, 7.7);
assert.equal(fmtYoy(y), "+150,000 (+7.7%)");
assert.equal(yoyDiff(null, 1), null);

const ds = yearDates(rows);
assert.equal(headcountMonth(2026, "2026-08-01", "2026-12-12", ds), 12, "지금 적용 중인 표는 이번 달");
assert.equal(headcountMonth(2026, "2026-01-01", "2026-12-12", ds), 1, "지난 적용일 표는 그 적용일의 달");
assert.equal(headcountMonth(2025, "2025-03-01", "2026-12-12", ["2025-03-01"]), 3);
const hc = headcounts(
  [
    { grade: "6급", step: 1, start_month: 1, end_month: 6, name: "가" },
    { grade: "6급", step: 2, start_month: 7, end_month: null, name: "가" },
    { grade: "6급", step: 2, start_month: 1, end_month: 12, name: null },
  ],
  12,
);
assert.equal(hc.get(cellKey("6급", 1)), undefined);
assert.deepEqual(hc.get(cellKey("6급", 2)), { count: 2, names: ["가"] }, "이름 없는(권한 없음) 사람도 인원엔 셈");
console.log("호봉표 표 보기 검사 통과");
