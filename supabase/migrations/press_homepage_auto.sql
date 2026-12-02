-- =====================================================================
-- 언론보도 → 홈페이지 보도자료 자동 공개 게시 (2026-12 관장 결정)
--   * homepage_attempts : 홈페이지 게시 연속 실패 횟수. 3회가 되면 자동 게시(Cron)는 그 기사를
--     더 시도하지 않습니다(화면에서 직접 누르면 다시 시도). 성공하면 0으로.
--   * settings 'press_homepage_auto_since' : 자동 공개 기준일(YYYY-MM-DD). 이 날짜 이후 보도된
--     단독 기사만 수집 Cron 이 자동으로 공개합니다. 칸이 없으면 자동 게시는 꺼진 상태.
--     값 = 이번 배포일. 쌓인 기사(이전 날짜)는 '홈페이지 게시' 화면에서 골라 올립니다.
--   재실행 안전(idempotent).
-- =====================================================================

alter table public.press_articles
  add column if not exists homepage_attempts integer not null default 0;

insert into public.settings (key, value)
values ('press_homepage_auto_since', '2026-12-02')
on conflict (key) do nothing;
