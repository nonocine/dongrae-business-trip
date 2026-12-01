import type { Metadata, Viewport } from "next";
import { recruitmentMetadata } from "@/lib/recruitmentMeta";

// =====================================================================
// 채용 지원자 화면(/recruitment 이하) 공통 — 공유 미리보기·테마색(2026-12).
//   내부 앱(동업자씨) 이름·PWA manifest·apple-mobile-web-app 메타가 나오지 않게 덮어씁니다.
//   공고별 제목·설명은 [slug]/layout.tsx.
// =====================================================================

export const metadata: Metadata = recruitmentMetadata({
  title: "채용 공고 | 동래구청소년센터",
  description: "동래구청소년센터 직원 채용 공고",
  path: "/recruitment",
});

export const viewport: Viewport = { themeColor: "#ffffff" };

export default function RecruitmentLayout({ children }: { children: React.ReactNode }) {
  return children;
}
