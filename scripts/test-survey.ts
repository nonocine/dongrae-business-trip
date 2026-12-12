// 만족도 문항·응답 정리와 결과 집계(lib/businessRoundOptions) 검사 — npm run test:survey
import assert from "node:assert/strict";
import { sanitizeAnswers, sanitizeQuestions, summarizeSurvey, surveyPath, type SurveyQuestion } from "../lib/businessRoundOptions";

const qs = sanitizeQuestions([
  { key: "q1", text: " 전반적으로  만족하십니까? ", type: "scale5" },
  { key: "new-u1", text: "다음에도 참여할까요?", type: "choice", options: ["예", "아니오", "예", ""] },
  { key: "q1", text: "소감", type: "text" }, // 겹친 key → 새 key
  { key: "q9", text: "", type: "scale5" }, // 빈 문항은 빠짐
]);
assert.ok(typeof qs !== "string");
assert.deepEqual(
  qs.map((q) => [q.key, q.type, q.required]),
  [["q1", "scale5", true], ["q10", "choice", true], ["q11", "text", false]],
);
assert.equal(qs[0].text, "전반적으로 만족하십니까?");
assert.deepEqual(qs[1].options, ["예", "아니오"]);
assert.equal(typeof sanitizeQuestions([{ text: "a", type: "choice", options: ["하나"] }]), "string");
assert.equal(typeof sanitizeQuestions([]), "string");

const Q = qs as SurveyQuestion[];
assert.equal(typeof sanitizeAnswers(Q, { q10: "예" }), "string", "필수 5점 문항을 빼면 안 됩니다.");
assert.equal(typeof sanitizeAnswers(Q, { q1: 6, q10: "예" }), "string");
assert.equal(typeof sanitizeAnswers(Q, { q1: 5, q10: "몰라요" }), "string");
assert.deepEqual(sanitizeAnswers(Q, { q1: "4", q10: "예", q11: "  재밌어요 ", hack: "x" }), { q1: 4, q10: "예", q11: "재밌어요" });

const st = summarizeSurvey(Q, [
  { answers: { q1: 5, q10: "예", q11: "좋아요" } },
  { answers: { q1: 4, q10: "아니오" } },
  { answers: { q1: 4, q10: "예" } },
]);
assert.ok(st[0].kind === "scale5" && st[0].avg === 4.33 && st[0].dist.join(",") === "0,0,0,2,1");
assert.ok(st[1].kind === "choice" && st[1].counts.map((c) => c.count).join(",") === "2,1");
assert.ok(st[2].kind === "text" && st[2].n === 1);

assert.equal(surveyPath("r1", "k", "link"), "/survey/r1?k=k");
assert.equal(surveyPath("r1", "k", "qr"), "/survey/r1?k=k&c=qr");
console.log("만족도 문항·응답 검사 통과");
