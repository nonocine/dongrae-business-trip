-- 연도별 사업 > 회차 사진·사진 동의서 파일 — 비공개 버킷 business-photos (2026-12, 회차 C 단계).
--   경로: rounds/<회차 id>/<uuid>.jpg (사진, 브라우저에서 긴 변 1600px JPEG 로 줄여 올림)
--         rounds/<회차 id>/consent/<uuid>.<ext> (동의서 — 사진·PDF)
--   storage.objects 에 정책을 만들지 않으므로 브라우저 키로는 읽기·쓰기 모두 불가.
--   (업로드는 서버가 발급한 서명 업로드 URL, 열람은 서버가 발급한 서명 URL 로만.)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('business-photos', 'business-photos', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
