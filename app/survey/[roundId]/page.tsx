import type { Metadata, Viewport } from "next";
import { isSurveyChannel } from "@/lib/businessRoundOptions";
import { loadPublicSurvey, type PublicSurvey } from "@/lib/businessSurveyData";
import SurveyForm from "./SurveyForm";

// 만족도 설문 — 참여자가 QR·링크로 여는 화면(로그인 없음, (app) 껍데기 밖).
//   주소: /survey/<회차 id>?k=<키>&c=qr|paper (없으면 링크). 키가 맞아야 열립니다.
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "만족도 조사 | 동래구청소년센터",
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: "#ffffff" };

export default async function SurveyPage({
  params,
  searchParams,
}: {
  params: Promise<{ roundId: string }>;
  searchParams: Promise<{ k?: string; c?: string }>;
}) {
  const { roundId } = await params;
  const q = await searchParams;
  const key = String(q.k ?? "");
  const channel = isSurveyChannel(q.c) ? q.c : "link";
  const info: PublicSurvey = await loadPublicSurvey(roundId, key).catch(() => ({
    ok: false as const,
    reason: "설문을 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.",
  }));
  return (
    <main className="mx-auto min-h-screen w-full max-w-xl bg-white px-4 py-6">
      <p className="text-xs font-semibold tracking-wide text-navy">동래구청소년센터</p>
      <h1 className="mt-0.5 text-xl font-bold text-ink">만족도 조사</h1>
      {info.ok ? (
        <SurveyForm roundId={roundId} surveyKey={key} channel={channel} info={info} />
      ) : (
        <p className="mt-6 rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning">{info.reason}</p>
      )}
    </main>
  );
}
