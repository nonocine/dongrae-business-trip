"use server";

// QR 출석(로그인 없음) 서버 액션 — 토큰(일정마다 하나, 그 일정 날짜에만 유효)으로만 동작합니다.
//   내보내는 것은 그 회차 명단의 이름(동명이인이면 학년·반)뿐입니다. 저장은 method='qr', 같은 사람 중복은 무시.
import { submitCheckIn } from "@/lib/businessRoundData";

export async function checkIn(token: string, participantId: string) {
  try {
    return await submitCheckIn(String(token), String(participantId));
  } catch {
    return { ok: false as const, reason: "잠시 뒤 다시 눌러 주세요(저장하지 못했습니다)." };
  }
}
