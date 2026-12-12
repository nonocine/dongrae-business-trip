"use server";

// 만족도 응답(로그인 없음) — 회차 id + 키(HMAC)로만 저장됩니다. 저장 값은 양식 문항에 맞는 것만 남깁니다.
import { isSurveyChannel } from "@/lib/businessRoundOptions";
import { submitPublicSurvey } from "@/lib/businessSurveyData";

export async function sendSurvey(roundId: string, key: string, channel: string, templateId: string, version: number, answers: unknown) {
  try {
    return await submitPublicSurvey(String(roundId), String(key), isSurveyChannel(channel) ? channel : "link", String(templateId), Number(version), answers);
  } catch {
    return { ok: false as const, reason: "잠시 뒤 다시 보내 주세요(저장하지 못했습니다)." };
  }
}
