// =====================================================================
// 공개 주소 기준 (2026-12) — 공고 주소·위원 로그인 안내·공고문 워드의 '온라인 지원' 주소 등
//   밖으로 나가는 주소는 모두 이 함수로 만듭니다.
//   · NEXT_PUBLIC_SITE_URL 이 있으면 그 값, 없으면 운영 주소(dongrae-business-trip.vercel.app).
//   · 관리자가 접속한 주소(미리보기·localhost)는 쓰지 않습니다 — 공고에 엉뚱한 주소가
//     박히는 것을 막으려는 것입니다.
//   클라이언트에서도 씁니다(NEXT_PUBLIC_ 값은 빌드 때 박힘).
// =====================================================================

export const DEFAULT_SITE_URL = "https://dongrae-business-trip.vercel.app";

export function publicSiteUrl(): string {
  const explicit = (process.env.NEXT_PUBLIC_SITE_URL ?? "").trim();
  return (explicit || DEFAULT_SITE_URL).replace(/\/+$/, "");
}

// 공고 공개 주소 — /recruitment/{slug}
export function recruitmentPostingUrl(slug: string): string {
  return `${publicSiteUrl()}/recruitment/${slug}`;
}

// 지원서 작성·내 지원서 — /recruitment/{slug}/apply
export function recruitmentApplyUrl(slug: string): string {
  return `${publicSiteUrl()}/recruitment/${slug}/apply`;
}

// 내 지원서 — /recruitment/{slug}/my (제출 후 확인·수정·PDF)
export function recruitmentMyUrl(slug: string): string {
  return `${publicSiteUrl()}/recruitment/${slug}/my`;
}

// 외부위원 로그인 — /recruitment/{slug}/judge-login
export function recruitmentJudgeLoginUrl(slug: string): string {
  return `${publicSiteUrl()}/recruitment/${slug}/judge-login`;
}
