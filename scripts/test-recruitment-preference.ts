import assert from "node:assert/strict";
import { preferenceNotes } from "../lib/recruitmentScore";

assert.deepEqual(preferenceNotes(["교원자격 우대"]), ["교원자격 우대"]);
assert.deepEqual(preferenceNotes([null, "", "경력 좋음"]), []);
assert.deepEqual(preferenceNotes(["우대 없음"]), []);
assert.deepEqual(preferenceNotes(["우대사항 해당없음, 성실함"]), []);
assert.deepEqual(
  preferenceNotes(["자소서 우수, 교원자격 우대\n방카 경력 우대", "교원자격  우대"]),
  ["교원자격 우대", "방카 경력 우대"]
);
console.log("recruitment preference: ok");
