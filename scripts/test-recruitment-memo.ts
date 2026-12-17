import assert from "node:assert/strict";
import { memoNotes } from "../lib/recruitmentScore";

const r = (reviewer_name: string, memo: string | null) => ({ reviewer_name, memo });
assert.deepEqual(memoNotes([r("관장", null), r("부장", "  ")]), []);
assert.deepEqual(memoNotes([r("관장", "교원자격 2급 정교사")]).map((x) => x.short), ["교원자격 2급 정교사"]);
assert.deepEqual(
  memoNotes([r("관장", "보육교사 2급"), r("부장", "보육교사  2급")]).map((x) => x.short),
  ["보육교사 2급"]
);
assert.deepEqual(
  memoNotes([r("관장", "사회복지사\n교원"), r("부장", "경력 우수")]).map((x) => x.short),
  ["관장: 사회복지사 / 교원", "부장: 경력 우수"]
);
assert.equal(memoNotes([r("관장", "가".repeat(80))])[0].short.length, 61);
console.log("recruitment memo: ok");
