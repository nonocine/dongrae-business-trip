"use server";

// =====================================================================
// 언론보도 › 홈페이지 게시 — 서버 액션(M0 전용, 매번 확인).
//   * 공개는 기사 1건씩 — 화면이 오래된 순으로 차례로 부르며 진행 상황을 그립니다
//     (한 요청이 300초 한도에 걸리지 않게).
//   * 내리기 = 비공개 전환(글 번호 유지, 다시 공개 가능).
// =====================================================================

import { revalidatePath } from "next/cache";
import {
  publishArticleToHomepage,
  refreshHomepagePost,
  regenerateHomepageSummary,
  saveHomepageSummary,
  takeDownHomepageArticle,
} from "@/lib/pressHomepage";
import { isPressHomepageM0 } from "@/app/(app)/press-news/homepage/data";

const DENIED = "홈페이지 게시는 관장·부장만 할 수 있습니다.";

export async function publishPressArticleToHomepage(
  id: string,
  opts: { allowRoundup?: boolean } = {},
): Promise<{ ok: true; no: number; imageNote: string | null } | { ok: false; message: string }> {
  if (!(await isPressHomepageM0())) return { ok: false, message: DENIED };
  if (!id) return { ok: false, message: "기사를 고르세요." };
  const r = await publishArticleToHomepage(id, { publish: true, allowRoundup: opts.allowRoundup === true });
  return r.ok ? { ok: true, no: r.post.no, imageNote: r.imageNote } : { ok: false, message: r.message };
}

// 여러 건을 다 올린 뒤 한 번만 화면을 새로 읽게 — 화면이 마지막에 부릅니다.
export async function refreshPressHomepage(): Promise<void> {
  if (!(await isPressHomepageM0())) return;
  revalidatePath("/press-news/homepage");
}

export async function takeDownPressArticleFromHomepage(
  id: string,
): Promise<{ ok: true; no: number } | { ok: false; message: string }> {
  if (!(await isPressHomepageM0())) return { ok: false, message: DENIED };
  if (!id) return { ok: false, message: "기사를 고르세요." };
  const r = await takeDownHomepageArticle(id, "draft");
  revalidatePath("/press-news/homepage");
  return r.ok ? { ok: true, no: r.no } : { ok: false, message: r.message };
}

// [요약 고치기] 저장 — homepage_summary. 빈 값이면 지움(공개할 때 다시 만듦).
export async function savePressHomepageSummary(
  id: string,
  text: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!(await isPressHomepageM0())) return { ok: false, message: DENIED };
  if (!id) return { ok: false, message: "기사를 고르세요." };
  const r = await saveHomepageSummary(id, String(text ?? ""));
  if (r.ok) revalidatePath("/press-news/homepage");
  return r;
}

// [요약 다시 만들기] — 기사 원문을 읽어 Haiku 로 새로 만듭니다.
export async function regeneratePressHomepageSummary(
  id: string,
): Promise<{ ok: true; text: string; generated: boolean; note: string | null } | { ok: false; message: string }> {
  if (!(await isPressHomepageM0())) return { ok: false, message: DENIED };
  if (!id) return { ok: false, message: "기사를 고르세요." };
  const r = await regenerateHomepageSummary(id);
  if (r.ok) revalidatePath("/press-news/homepage");
  return r;
}

// [제목·본문 다시 만들어 갱신] — 이미 올라간 글을 같은 글 번호로 갱신(공개 상태 유지).
export async function refreshPressHomepagePost(
  id: string,
): Promise<{ ok: true; no: number; imageNote: string | null; summaryNote: string | null } | { ok: false; message: string }> {
  if (!(await isPressHomepageM0())) return { ok: false, message: DENIED };
  if (!id) return { ok: false, message: "기사를 고르세요." };
  const r = await refreshHomepagePost(id);
  revalidatePath("/press-news/homepage");
  return r.ok ? { ok: true, no: r.post.no, imageNote: r.imageNote, summaryNote: r.summaryNote } : { ok: false, message: r.message };
}
