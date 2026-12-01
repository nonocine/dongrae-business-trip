// =====================================================================
// 채용 상태 잠금(lib/recruitmentDecision) 검증 — 점수 없이 합격·불합격이 안 되는지.
//   실행: npm run test:recruitment-decision
// =====================================================================
import { checkStatusChange } from "../lib/recruitmentDecision";

let passed = 0;
function assert(cond: unknown, message: string) {
  if (!cond) throw new Error(`FAIL: ${message}`);
  passed++;
}

const judges = [
  { id: "j1", name: "김위원" },
  { id: "j2", name: "박위원" },
];

// 서류 합격 — 서류 점수 1건 이상.
assert(!checkStatusChange("screening_passed", { screeningScoreCount: 0, activeJudges: judges, interviewReviewerIds: [] }).ok, "서류 점수 0건 → 서류 합격 거부");
const noScore = checkStatusChange("screening_passed", { screeningScoreCount: 0, activeJudges: [], interviewReviewerIds: [] });
assert(!noScore.ok && noScore.message === "서류 점수를 먼저 입력하세요.", "안내 문구");
assert(checkStatusChange("screening_passed", { screeningScoreCount: 1, activeJudges: [], interviewReviewerIds: [] }).ok, "서류 점수 1건 → 서류 합격 가능");
// 서류 불합격·되돌리기는 잠그지 않음.
assert(checkStatusChange("screening_failed", { screeningScoreCount: 0, activeJudges: [], interviewReviewerIds: [] }).ok, "서류 불합격은 잠금 없음");
assert(checkStatusChange("submitted", { screeningScoreCount: 0, activeJudges: [], interviewReviewerIds: [] }).ok, "접수완료로 되돌리기는 잠금 없음");

// 면접·최종 결정 — 배정 위원 전원.
for (const st of ["interview_passed", "interview_failed", "final_passed", "final_rejected"]) {
  const none = checkStatusChange(st, { screeningScoreCount: 1, activeJudges: [], interviewReviewerIds: [] });
  assert(!none.ok, `${st}: 배정 위원 없음 → 거부`);
  const part = checkStatusChange(st, { screeningScoreCount: 1, activeJudges: judges, interviewReviewerIds: ["j1"] });
  assert(!part.ok && part.message.includes("박위원") && !part.message.includes("김위원"), `${st}: 1명 미채점 → 거부(이름 안내)`);
  const other = checkStatusChange(st, { screeningScoreCount: 1, activeJudges: judges, interviewReviewerIds: ["j1", "x9"] });
  assert(!other.ok, `${st}: 배정 안 된 위원 점수는 인정 안 함`);
  assert(checkStatusChange(st, { screeningScoreCount: 0, activeJudges: judges, interviewReviewerIds: ["j2", "j1"] }).ok, `${st}: 전원 채점(불참 포함) → 가능`);
}

console.log(`✓ recruitment-decision: ${passed}개 확인 통과`);
