// =====================================================================
// 관리자 [작성 중으로 되돌리기] 가능 여부 (2026-12) — 순수 함수(서버·화면·테스트 공용)
//   제출 후에는 지원자 스스로 고칠 수 없습니다. 꼭 고쳐야 할 때만 관장·부장이 되돌립니다.
//   조건: 관장·부장(M0) · 접수 마감 전 · 상태가 '접수 완료(submitted)' · 서류 점수가 아직 없음
//         (서류 심사 시작 전) · 사유 입력.
// =====================================================================

export const REOPEN_REASON_MAX = 300;

export function reopenBlockReason(input: {
  isM0: boolean;
  status: string;
  applicationEnd: string;
  screeningScoreCount: number;
  reason?: string | null;
  now?: number;
}): string | null {
  if (!input.isM0) return "작성 중으로 되돌리기는 관장·부장만 할 수 있습니다.";
  if (input.status !== "submitted")
    return input.status === "draft"
      ? "이미 작성 중인 지원서입니다."
      : "서류 심사 결과가 나온 지원서는 되돌릴 수 없습니다.";
  const end = Date.parse(input.applicationEnd);
  if (!Number.isFinite(end) || end <= (input.now ?? Date.now()))
    return "접수가 마감된 공고는 되돌릴 수 없습니다.";
  if (input.screeningScoreCount > 0)
    return "서류 심사(점수 입력)가 시작된 지원서는 되돌릴 수 없습니다.";
  if (input.reason !== undefined) {
    const r = (input.reason ?? "").trim();
    if (!r) return "되돌리는 사유를 적어 주세요.";
    if (r.length > REOPEN_REASON_MAX) return `사유는 ${REOPEN_REASON_MAX}자 이내로 적어 주세요.`;
  }
  return null;
}
