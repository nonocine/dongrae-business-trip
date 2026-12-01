// =====================================================================
// 채용 상태 변경 잠금 (2026-12) — 점수 없이 합격·불합격이 처리되지 않게.
//   · 서류 합격: 서류 점수(screening)가 1건 이상 있어야 함.
//       서류는 위원 배정이 없고, 서류 점수는 관장·부장(M0)만 입력할 수 있습니다
//       (saveScreeningScore 가드) — 그래서 '점수 1건' = 'M0 중 1명의 점수'.
//   · 면접 합격·불합격, 최종 합격·불합격: 이 공고에 배정된(활성) 면접 위원 전원의
//       면접 점수(불참 표시 포함)가 있어야 함. 배정된 위원이 없으면 처리 불가.
//   · 그 밖의 변경(서류 불합격, 접수완료로 되돌리기)은 잠그지 않습니다.
//   화면(버튼 비활성·안내)과 서버(updateApplicationStatus)가 이 함수 하나를 같이 씁니다.
//   순수 함수 — scripts/test-recruitment-decision.ts 가 검증합니다.
// =====================================================================

export const INTERVIEW_DECISION_STATUSES = [
  "interview_passed",
  "interview_failed",
  "final_passed",
  "final_rejected",
] as const;

export type DecisionContext = {
  // 이 지원서의 서류 점수 건수(total_score 가 있는 것).
  screeningScoreCount: number;
  // 이 공고에 배정된 활성 면접 위원.
  activeJudges: { id: string; name: string }[];
  // 이 지원서에 면접 점수를 낸 위원 id(recruitment_scores.reviewer_id, 불참 포함).
  interviewReviewerIds: string[];
};

export type DecisionCheck = { ok: true } | { ok: false; message: string };

export const SCREENING_SCORE_REQUIRED = "서류 점수를 먼저 입력하세요.";

export function checkStatusChange(next: string, ctx: DecisionContext): DecisionCheck {
  if (next === "screening_passed") {
    return ctx.screeningScoreCount > 0
      ? { ok: true }
      : { ok: false, message: SCREENING_SCORE_REQUIRED };
  }
  if ((INTERVIEW_DECISION_STATUSES as readonly string[]).includes(next)) {
    if (ctx.activeJudges.length === 0) {
      return {
        ok: false,
        message: "배정된 면접 위원이 없습니다. 위원을 배정하고 채점을 마친 뒤 처리하세요.",
      };
    }
    const done = new Set(ctx.interviewReviewerIds);
    const missing = ctx.activeJudges.filter((j) => !done.has(j.id));
    if (missing.length > 0) {
      return {
        ok: false,
        message: `면접 점수가 아직 없는 위원: ${missing.map((j) => j.name).join(", ")}`,
      };
    }
  }
  return { ok: true };
}
