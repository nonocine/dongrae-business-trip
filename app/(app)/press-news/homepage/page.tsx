import { redirect } from "next/navigation";
import { enforcePasswordChange } from "@/app/actions";
import PressNewsTabs from "@/app/(app)/press-news/PressNewsTabs";
import HomepagePublishBoard from "@/app/(app)/press-news/homepage/HomepagePublishBoard";
import { isPressHomepageM0, loadHomepageBoard } from "@/app/(app)/press-news/homepage/data";
import { noticeError } from "@/lib/ui";

export const dynamic = "force-dynamic";

// 언론보도 › 홈페이지 게시 — M0(관장·부장·master)만. docs/PRESS_AUTOMATION 3-8 + 2026-12 관장 결정.
export default async function PressHomepagePage() {
  await enforcePasswordChange();
  if (!(await isPressHomepageM0())) redirect("/press-news");

  let board: Awaited<ReturnType<typeof loadHomepageBoard>> | null = null;
  let loadError: string | null = null;
  try {
    board = await loadHomepageBoard();
  } catch (e) {
    loadError = e instanceof Error ? e.message : "불러오지 못했습니다.";
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6">
      <div className="mb-4">
        <p className="text-xs font-semibold tracking-wide text-navy">동래구청소년센터 · 관장·부장</p>
        <h2 className="mt-0.5 text-2xl font-bold tracking-[0.1em] text-ink">언론보도</h2>
      </div>
      <PressNewsTabs />
      <div className="mt-4">
        {loadError || !board ? <p className={noticeError}>{loadError}</p> : <HomepagePublishBoard board={board} />}
      </div>
    </div>
  );
}
