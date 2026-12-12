"use client";

// 첫 화면 '즐겨찾기' 줄 — 문 타일 위. 사이드바의 ☆ 와 같은 목록(app/components/favoritesStore)이라
//   사이드바에서 고정하면 여기에도 바로 나타납니다. 고르는 곳은 사이드바·폰 메뉴의 ☆ 입니다.
import Link from "next/link";
import { favoriteItems, type MenuTree } from "@/lib/menuTree";
import { useFavoriteKeys } from "@/app/components/favoritesStore";

export default function HomeFavorites({ tree, initial }: { tree: MenuTree; initial: readonly string[] }) {
  const keys = useFavoriteKeys(initial);
  const items = favoriteItems(tree, keys);
  return (
    <section aria-label="즐겨찾기" className="flex flex-wrap items-center gap-2">
      <h3 className="mr-1 text-sm font-bold tracking-wide text-navy">
        <span aria-hidden className="text-warning">★</span> 즐겨찾기
      </h3>
      {items.length === 0 ? (
        <p className="text-xs text-ink-muted">메뉴 이름 옆 ☆ 를 누르면 자주 쓰는 메뉴가 여기에 모입니다.</p>
      ) : (
        items.map((it) => (
          <Link
            key={it.key}
            href={it.href}
            title={it.desc || undefined}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-card px-3 py-1.5 text-sm font-medium text-ink-body shadow-sm transition-colors duration-150 hover:border-navy hover:text-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy"
          >
            <span aria-hidden>{it.icon}</span>
            {it.label}
            {!!it.badge && it.badge > 0 && (
              <span className="min-w-5 rounded-full bg-stamp px-1.5 text-center text-[11px] font-bold leading-5 text-white">{it.badge > 99 ? "99+" : it.badge}</span>
            )}
          </Link>
        ))
      )}
    </section>
  );
}
