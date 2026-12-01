import type { Metadata } from "next";
import { DEFAULT_SITE_URL } from "./siteUrl";

// =====================================================================
// 채용 지원자 화면(/recruitment 이하) 공유 미리보기·메타 (2026-12)
//   · 내부 앱 이름(동업자씨)·옛 주소가 나오지 않게 — 루트 레이아웃의 앱 메타를 덮어씁니다.
//     (Next 메타데이터는 위 단계와 '얕게' 합쳐져 같은 키는 통째로 바뀝니다.)
//   · 주소는 운영 주소(dongrae-business-trip.vercel.app) 고정 — og:url·og:image.
//   · PWA manifest·apple-mobile-web-app 메타는 null 로 빼고, 탭 아이콘은 센터 로고.
// =====================================================================

export const RECRUITMENT_OG_IMAGE = "/images/og-recruitment.png";
export const RECRUITMENT_ICON = "/images/recruitment-icon.png";
const SITE_NAME = "동래구청소년센터";

export function recruitmentMetadata(input: {
  title: string;
  description: string;
  path: string; // "/recruitment/2026-6"
}): Metadata {
  return {
    metadataBase: new URL(DEFAULT_SITE_URL),
    title: input.title,
    description: input.description,
    applicationName: SITE_NAME,
    manifest: null,
    appleWebApp: null,
    // 루트의 other["apple-mobile-web-app-capable"] 빼기 — other 는 키별로 합쳐지므로(실측)
    //   같은 키를 빈 배열로 덮어 태그가 안 나오게 합니다.
    other: { "apple-mobile-web-app-capable": [] },
    icons: { icon: RECRUITMENT_ICON, apple: RECRUITMENT_ICON },
    alternates: { canonical: input.path },
    openGraph: {
      type: "website",
      locale: "ko_KR",
      siteName: SITE_NAME,
      title: input.title,
      description: input.description,
      url: input.path,
      images: [{ url: RECRUITMENT_OG_IMAGE, width: 1200, height: 630, alt: `${SITE_NAME} 채용 공고` }],
    },
    twitter: {
      card: "summary_large_image",
      title: input.title,
      description: input.description,
      images: [RECRUITMENT_OG_IMAGE],
    },
  };
}

// 공고 설명 — "마감 12월 16일 · 1명 채용 · 동래구청소년센터"(근무지 없으면 생략).
export function recruitmentDescription(p: {
  application_end: string;
  recruit_count: number;
  work_location: string | null;
}): string {
  const t = new Date(p.application_end).getTime();
  const parts: string[] = [];
  if (!Number.isNaN(t)) {
    const d = new Date(t + 9 * 3600 * 1000);
    parts.push(`마감 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`);
  }
  if (p.recruit_count > 0) parts.push(`${p.recruit_count}명 채용`);
  const loc = (p.work_location ?? "").trim();
  if (loc) parts.push(loc);
  return parts.join(" · ");
}
