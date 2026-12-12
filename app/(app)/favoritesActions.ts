"use server";

// 내 즐겨찾기(메뉴 고정) 서버 액션 — 사이드바·폰 드로어의 ☆ 버튼.
//   권한: 로그인한 직원(drivers 줄이 있는 사람) 본인 것만. 고정할 수 있는 메뉴는 지금 볼 수 있는 것만
//   (lib/menuFavorites canPinMenuKey — 메뉴·가드와 같은 canSeeMenuItem).
import { getSession } from "@/app/actions";
import { getShellData } from "@/app/(app)/shellData";
import { toggleMenuFavoriteRow } from "@/lib/menuFavorites";

export async function toggleMenuFavorite(key: string): Promise<{ ok: true; keys: string[] } | { ok: false; message: string }> {
  try {
    const session = await getSession();
    if (!session) return { ok: false, message: "로그인이 필요합니다." };
    const shell = await getShellData();
    if (!shell.driverId) return { ok: false, message: "직원 계정으로 로그인해야 즐겨찾기를 쓸 수 있습니다." };
    const res = await toggleMenuFavoriteRow(shell.driverId, shell.ctx, String(key));
    if ("error" in res) return { ok: false, message: res.error };
    return { ok: true, keys: res.keys };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "즐겨찾기를 바꾸지 못했습니다." };
  }
}
