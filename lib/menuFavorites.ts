// =====================================================================
// 내 즐겨찾기(메뉴 고정) — 서버 전용(클라이언트 import 금지). 표: user_menu_favorites
//   (supabase/migrations/user_menu_favorites.sql — RLS 켜고 정책 없음, service role 로만).
//
//   · 사람 = drivers.id(직원). 구글 master 처럼 직원 줄이 없으면 즐겨찾기를 쓰지 않습니다.
//   · 고정할 수 있는 것 = 지금 이 사람이 볼 수 있는(canSeeMenuItem) 준비 중·이전 기능이 아닌 메뉴.
//     읽을 때도 같은 기준으로 걸러, 권한이 바뀐 메뉴는 조용히 빠집니다.
//   · 표가 아직 없으면(마이그레이션 적용 전) 읽기는 빈 목록, 고정은 안내 문구로 실패합니다 —
//     화면 전체가 깨지지 않게.
// =====================================================================

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { MENU_ITEMS, canSeeMenuItem, type MenuContext } from "@/lib/menu";

export const MAX_FAVORITES = 20;

// 표가 없을 때(42P01 · PostgREST 스키마 캐시에 없음 PGRST205) — 적용 전으로 봅니다.
function isMissingTable(error: { code?: string; message?: string }): boolean {
  return error.code === "42P01" || error.code === "PGRST205" ||
    (/user_menu_favorites/.test(error.message ?? "") && /exist|schema cache/i.test(error.message ?? ""));
}

export function canPinMenuKey(key: string, ctx: MenuContext): boolean {
  const it = MENU_ITEMS.find((i) => i.key === key);
  return !!it && !it.pending && !it.legacy && !!it.href && canSeeMenuItem(it, ctx);
}

export async function loadMenuFavorites(driverId: string | null, ctx: MenuContext): Promise<string[]> {
  if (!driverId) return [];
  const { data, error } = await supabaseAdmin
    .from("user_menu_favorites")
    .select("menu_key,sort_order,created_at")
    .eq("driver_id", driverId)
    .order("sort_order")
    .order("created_at");
  if (error) {
    if (!isMissingTable(error)) console.error("[menu favorites] 읽기 실패", error.message);
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of (data ?? []) as { menu_key: string }[]) {
    if (seen.has(r.menu_key) || !canPinMenuKey(r.menu_key, ctx)) continue;
    seen.add(r.menu_key);
    out.push(r.menu_key);
  }
  return out;
}

// 고정 ↔ 해제. 성공하면 바뀐 뒤 목록을 돌려줍니다.
export async function toggleMenuFavoriteRow(
  driverId: string,
  ctx: MenuContext,
  key: string,
): Promise<{ keys: string[] } | { error: string }> {
  const { data: existing, error: exErr } = await supabaseAdmin
    .from("user_menu_favorites")
    .select("id")
    .eq("driver_id", driverId)
    .eq("menu_key", key)
    .maybeSingle();
  if (exErr) {
    if (isMissingTable(exErr)) return { error: "즐겨찾기 저장소가 아직 준비되지 않았습니다(관리자에게 문의)." };
    throw new Error(exErr.message);
  }
  if (existing) {
    const { error } = await supabaseAdmin.from("user_menu_favorites").delete().eq("id", (existing as { id: string }).id);
    if (error) throw new Error(error.message);
  } else {
    if (!canPinMenuKey(key, ctx)) return { error: "이 메뉴는 즐겨찾기에 넣을 수 없습니다." };
    const current = await loadMenuFavorites(driverId, ctx);
    if (current.length >= MAX_FAVORITES) return { error: `즐겨찾기는 ${MAX_FAVORITES}개까지입니다. 하나를 빼고 넣으세요.` };
    const { data: maxRows, error: maxErr } = await supabaseAdmin
      .from("user_menu_favorites")
      .select("sort_order")
      .eq("driver_id", driverId)
      .order("sort_order", { ascending: false })
      .limit(1);
    if (maxErr) throw new Error(maxErr.message);
    const sort = Number((maxRows?.[0] as { sort_order?: number } | undefined)?.sort_order ?? 0) + 1;
    const { error } = await supabaseAdmin
      .from("user_menu_favorites")
      .insert({ driver_id: driverId, menu_key: key, sort_order: sort });
    // 두 창에서 동시에 눌러 이미 들어간 경우(23505)는 그대로 성공으로 봅니다.
    if (error && error.code !== "23505") throw new Error(error.message);
  }
  return { keys: await loadMenuFavorites(driverId, ctx) };
}
