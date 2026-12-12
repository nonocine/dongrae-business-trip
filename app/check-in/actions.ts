"use server";

// QR 출석(로그인 없음) 서버 액션 — 토큰(일정마다 하나, 그 일정 날짜에만 유효)으로만 동작합니다.
//   찾기: 성·이름 첫 글자(1~2글자)로 시작하는 사람만, 가린 이름(홍*동)과 학년·반으로 돌려줍니다.
//   저장: method='qr', 같은 사람 중복은 무시.
import { searchCheckIn, submitCheckIn } from "@/lib/businessRoundData";

export async function findCheckIn(token: string, query: string) {
  try {
    return await searchCheckIn(String(token), String(query));
  } catch {
    return { ok: false as const, reason: "잠시 뒤 다시 찾아 주세요." };
  }
}

export async function checkIn(token: string, participantId: string) {
  try {
    return await submitCheckIn(String(token), String(participantId));
  } catch {
    return { ok: false as const, reason: "잠시 뒤 다시 눌러 주세요(저장하지 못했습니다)." };
  }
}
