import type { Metadata } from "next";
import { getRecruitmentPosting } from "./actions";
import { recruitmentDescription, recruitmentMetadata } from "@/lib/recruitmentMeta";

// =====================================================================
// 공고별 공유 미리보기 — /recruitment/[slug] 이하 모든 화면(상세·지원서·내 지원서 등).
//   제목 "<공고 제목> | 동래구청소년센터", 설명 "마감 ○월 ○일 · ○명 채용 · 근무지".
//   공개(published) 공고가 아니면 공통 채용 메타.
// =====================================================================

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const posting = await getRecruitmentPosting(slug).catch(() => null);
  if (!posting) {
    return recruitmentMetadata({
      title: "채용 공고 | 동래구청소년센터",
      description: "동래구청소년센터 직원 채용 공고",
      path: "/recruitment",
    });
  }
  return recruitmentMetadata({
    title: `${posting.title} | 동래구청소년센터`,
    description: recruitmentDescription(posting),
    path: `/recruitment/${posting.slug}`,
  });
}

export default function RecruitmentPostingLayout({ children }: { children: React.ReactNode }) {
  return children;
}
