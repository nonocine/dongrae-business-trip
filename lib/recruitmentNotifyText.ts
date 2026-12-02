// =====================================================================
// 채용 알림(채용 채널 #09_직원채용, 실패 시 관장 DM) 문구 — 순수 함수(테스트: scripts/test-recruitment-notify.ts).
//   보내는 곳·기록은 lib/recruitmentNotify.
// =====================================================================

export type ApplicantState = "none" | "draft" | "submitted" | "editing";

const STATE_LABEL: Record<ApplicantState, string> = {
  none: "지원서 없음",
  draft: "작성 중",
  submitted: "제출 완료",
  editing: "수정 중",
};

// 이름 — 지원서에 쓴 이름 → 카카오 닉네임 → "새 지원자".
export function notifyDisplayName(formName: string | null | undefined, nickname: string | null | undefined): string {
  const a = (formName ?? "").trim();
  if (a) return a;
  const b = (nickname ?? "").trim();
  if (b) return b;
  return "새 지원자";
}

// 슬랙 링크 문법 <url|label>.
function link(url: string): string {
  return `<${url}|지원자 목록 보기>`;
}

// 🔑 로그인 — "처음 방문"은 이 공고 지원서가 아직 없던 사람.
export function loginNotice(i: {
  title: string;
  name: string;
  firstVisit: boolean;
  state: ApplicantState;
  adminUrl: string;
}): string {
  return (
    `🔑 [${i.title}] ${i.name}님 로그인 (${i.firstVisit ? "처음 방문" : "재방문"} · 상태: ${STATE_LABEL[i.state]})\n` +
    link(i.adminUrl)
  );
}

// ✏️ 작성 시작 — 이 공고에서 처음 지원서 행이 만들어질 때.
export function draftStartNotice(i: {
  title: string;
  name: string;
  drafts: number;
  submitted: number;
  adminUrl: string;
}): string {
  return (
    `✏️ [${i.title}] ${i.name}님 지원서 작성 시작 (작성 중 ${i.drafts}명 · 제출 ${i.submitted}명)\n` +
    link(i.adminUrl)
  );
}

// 📥 제출 완료 / 수정 재제출 — 예전 채널 알림과 같은 문구.
export function submitNotice(i: { title: string; text: string; total: number; adminUrl: string }): string {
  return `📥 [${i.title}] ${i.text} (누적 ${i.total}명)\n${link(i.adminUrl)}`;
}

// ↩️ 관리자가 제출한 지원서를 작성 중으로 되돌림(2026-12 — 제출 후 지원자 수정 불가의 예외).
export function reopenNotice(i: { title: string; name: string; by: string; reason: string; adminUrl: string }): string {
  return `↩️ [${i.title}] ${i.name}님 지원서를 작성 중으로 되돌림 (${i.by}) — 사유: ${i.reason}\n${link(i.adminUrl)}`;
}

// ⏰ 마감 전 요약 — "내일 15:00 마감 · 제출 n명 · 작성 중(미제출) n명".
export function deadlineEveNotice(i: {
  title: string;
  whenLabel: string; // "내일" / "12/15(월)"
  time: string; // "15:00"
  submitted: number;
  drafts: number;
  adminUrl: string;
}): string {
  return (
    `⏰ [${i.title}] ${i.whenLabel} ${i.time} 마감 · 제출 ${i.submitted}명 · 작성 중(미제출) ${i.drafts}명\n` +
    link(i.adminUrl)
  );
}

// 마감 전 요약 대상 — 오늘(KST) 기준 마감까지 남은 날 수(1 = 내일).
//   아침 알림은 평일에만 돌므로 금요일에는 토·일·월 마감까지 미리 알립니다.
const DOW = ["일", "월", "화", "수", "목", "금", "토"];
export function deadlineEveTarget(
  endIso: string,
  now: Date
): { whenLabel: string; time: string } | null {
  const end = new Date(endIso).getTime();
  if (Number.isNaN(end) || end <= now.getTime()) return null;
  const day = (ms: number) => Math.floor((ms + 9 * 3600 * 1000) / 86400000);
  const diff = day(end) - day(now.getTime());
  const todayDow = new Date(now.getTime() + 9 * 3600 * 1000).getUTCDay();
  const maxDiff = todayDow === 5 ? 3 : 1; // 금요일 → 월요일 마감까지
  if (diff < 1 || diff > maxDiff) return null;
  const e = new Date(end + 9 * 3600 * 1000);
  const time = `${String(e.getUTCHours()).padStart(2, "0")}:${String(e.getUTCMinutes()).padStart(2, "0")}`;
  const whenLabel = diff === 1 ? "내일" : `${e.getUTCMonth() + 1}/${e.getUTCDate()}(${DOW[e.getUTCDay()]})`;
  return { whenLabel, time };
}

// 로그인 알림을 다시 보내지 않는 시간(같은 사람·같은 공고).
export const LOGIN_NOTICE_COOLDOWN_MS = 30 * 60 * 1000;
