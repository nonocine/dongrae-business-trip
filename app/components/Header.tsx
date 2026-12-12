import { getSession, isManagerAdmin } from "@/app/actions";
import HeaderClient from "@/app/components/HeaderClient";
import { getMyMenuFavorites, getMyPendingTasks, getShellData } from "@/app/(app)/shellData";
import { pendingTaskTotal } from "@/lib/pendingTasks";
import { buildMenuTree, type MenuTree } from "@/lib/menuTree";
import { buildSearchIndex, type SearchEntry } from "@/lib/menuSearch";

export default async function Header() {
  const session = await getSession();

  // 관리자(관장) 표기 — /admin 게이트(isManagerAdmin)와 동일 기준.
  //   헤더에서는 이름 자리에 "관리자" 로 보여줄지와 계정 메뉴에 관리자
  //   대시보드를 띄울지에만 씁니다.
  const canAccessAdmin = await isManagerAdmin();

  // ★ 예전에는 여기서 HR 접근 권한(canAccessHr)도 계산해 헤더 가로 네비의
  //   'HR 관리' 를 켜고 껐습니다. 그 네비를 걷어내면서(2026-09) 함께 지웠습니다.
  //   직급 기반이라 직무·권한등급으로 연 /hr 가드와 어긋나 있었고, 좌측
  //   사이드바가 lib/menu.ts 조건으로 같은 일을 정확히 하고 있습니다.

  // 폰 드로어가 쓸 메뉴 트리 — PC 사이드바와 '같은' 트리입니다.
  //   ★ 드로어가 자기 메뉴 배열을 갖고 있으면 lib/menu.ts 와 별개로 살아서,
  //     권한 조건이 바뀌어도 폰만 옛 항목을 보여줍니다. 그래서 여기서 만들어
  //     넘깁니다. getShellData 는 cache() 라 레이아웃이 이미 불렀으면 다시
  //     돌지 않습니다(한 요청에 한 번).
  let tree: MenuTree | null = null;
  // 확인할 일 건수 — 프로필 옆 빨간 숫자 배지(대상자 아니면 0 → 안 그림).
  let pendingCount = 0;
  // 상단 돋보기 검색 대상 — 권한으로 여기(서버)서 거릅니다. 권한 없는 항목은 브라우저로 안 내려갑니다.
  let searchEntries: SearchEntry[] = [];
  // 내 즐겨찾기 — 폰 드로어 맨 위. 직원 줄이 없는 계정(구글 master 등)은 undefined(즐겨찾기 없음).
  let favorites: string[] | undefined;
  if (session) {
    const [{ ctx, badges, driverId }, tasks, favs] = await Promise.all([getShellData(), getMyPendingTasks(), getMyMenuFavorites()]);
    tree = buildMenuTree(ctx, badges, tasks);
    favorites = driverId ? favs : undefined;
    pendingCount = pendingTaskTotal(tasks);
    searchEntries = buildSearchIndex(ctx);
  }

  return (
    <HeaderClient
      kind={session?.kind ?? null}
      name={session?.name ?? null}
      canAccessAdmin={canAccessAdmin}
      tree={tree}
      pendingCount={pendingCount}
      searchEntries={searchEntries}
      favorites={favorites}
    />
  );
}
