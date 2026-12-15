-- 2026-12-15 운영 적용됨(클라우드 Claude, apply_migration press_distribution_stage1).
-- 보도자료 배포 명단·발송 1단계. 같은 날 네이버 메일 주소록(112명) 중 기존에 없던 100명을 source='naver_import' 로 넣음(언론사는 메일 주소로 추정, 모르면 '(언론사 미상)').
alter table public.press_reporters drop constraint press_reporters_source_check;
alter table public.press_reporters add constraint press_reporters_source_check check (source = any (array['hermes','manual','naver_import']));
alter table public.press_reporters add column if not exists tags text[] not null default '{}';
alter table public.press_releases add column if not exists recipient_filter jsonb not null default '{}'::jsonb;
alter table public.press_releases add column if not exists sent_count integer not null default 0;
alter table public.press_releases add column if not exists fail_count integer not null default 0;
alter table public.press_releases add column if not exists greeting boolean not null default true;
create index if not exists press_reporters_tags_idx on public.press_reporters using gin (tags);
