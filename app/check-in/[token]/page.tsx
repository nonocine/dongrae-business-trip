import type { Metadata, Viewport } from "next";
import { loadCheckIn, type CheckInInfo } from "@/lib/businessRoundData";
import CheckInClient from "./CheckInClient";

// QR 출석 — 참여자가 휴대폰으로 QR 을 찍으면 여는 화면(로그인 없음, (app) 껍데기 밖).
//   토큰은 그 일정 날짜(한국 시간)에만 통합니다. 성·이름 첫 글자로 찾아(이름은 가려서) 자기를 눌러 출석합니다.
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "출석 체크 | 동래구청소년센터",
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: "#ffffff" };

export default async function CheckInPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const info: CheckInInfo = await loadCheckIn(token).catch(() => ({
    ok: false as const,
    reason: "출석 화면을 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.",
  }));
  return (
    <main className="mx-auto min-h-screen w-full max-w-md bg-white px-4 py-6">
      <p className="text-xs font-semibold tracking-wide text-navy">동래구청소년센터</p>
      <h1 className="mt-0.5 text-xl font-bold text-ink">출석 체크</h1>
      {info.ok ? (
        <CheckInClient token={token} info={info} />
      ) : (
        <p className="mt-6 rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning">{info.reason}</p>
      )}
    </main>
  );
}
