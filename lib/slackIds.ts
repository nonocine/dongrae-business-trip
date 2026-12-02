// =====================================================================
// 슬랙 사용자 ID 상수 — 직원 프로필에 슬랙 ID 칸이 없어(스키마 변경 금지) 코드에 둡니다.
//   이메일로 찾는 방식은 관장 계정에서 users_not_found 로 실패한 이력이 있어 쓰지 않습니다.
// =====================================================================

// 관장 — 아침 '확인할 일'·인스타그램 토큰 점검·채용 알림(DM)을 받습니다.
export const DIRECTOR_SLACK_ID = "U0ADUPN08Q3";

// 채용 알림 채널 — 비공개 #09_직원채용. 환경변수 RECRUIT_SLACK_CHANNEL 이 있으면 그 값.
export const RECRUIT_SLACK_CHANNEL_DEFAULT = "C0BP0UJTUGL";
export function recruitSlackChannel(): string {
  return (process.env.RECRUIT_SLACK_CHANNEL ?? "").trim() || RECRUIT_SLACK_CHANNEL_DEFAULT;
}
