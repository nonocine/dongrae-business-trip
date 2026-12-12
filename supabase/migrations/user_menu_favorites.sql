-- =====================================================================
-- 내 즐겨찾기(메뉴 고정) — 사이드바 맨 위 '즐겨찾기' 구역 · 첫 화면 타일 위 줄 · 2026-12 사이드바 디자인 2차
--   · 한 줄 = 한 사람이 고정한 메뉴 하나. menu_key 는 lib/menu.ts MENU_ITEMS 의 key.
--     (메뉴가 없어지거나 권한이 바뀌면 화면에서 조용히 빠집니다 — 서버가 지금 볼 수 있는 것만 보여 줌.)
--   · 순서는 sort_order(고정한 차례). 같은 메뉴는 한 번만(unique).
--   · RLS 켜고 정책 없음(브라우저 키로는 못 읽음) — 동업자씨 서버(service_role)만 씀.
--   · 직원이 지워지면(drivers 삭제) 즐겨찾기도 함께 지워집니다.
--   멱등: 여러 번 실행해도 결과가 같습니다.
-- =====================================================================

create table if not exists public.user_menu_favorites (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.drivers(id) on delete cascade,
  menu_key text not null check (char_length(btrim(menu_key)) > 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (driver_id, menu_key)
);

create index if not exists user_menu_favorites_driver_idx
  on public.user_menu_favorites (driver_id, sort_order);

alter table public.user_menu_favorites enable row level security;

-- 브라우저 키(anon·authenticated)로는 아무것도 못 하게 — 정책을 만들지 않고 권한도 거둡니다.
revoke all on table public.user_menu_favorites from anon, authenticated;

comment on table public.user_menu_favorites is
  '내 즐겨찾기(메뉴 고정) — 동업자씨 서버(service_role)만 읽고 씀. menu_key = lib/menu.ts MENU_ITEMS.key';
