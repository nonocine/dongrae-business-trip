import { notFound } from "next/navigation";
import { getRecruitmentPosting } from "./actions";
import { recruitmentTiming } from "@/lib/recruitmentStatus";
import { agoLabel, daysLeftKst } from "@/lib/recruitmentPublicFormat";
import RecruitmentViewTracker from "@/app/recruitment/[slug]/RecruitmentViewTracker";
import { getKakaoSession, getMyApplicationSummary } from "@/app/recruitment/[slug]/apply/actions";
import PostingDetailView from "./PostingDetailView";
import SavedToast from "./SavedToast";

// DB 조회 기반이므로 매 요청마다 최신 공고를 렌더링합니다.
export const dynamic = "force-dynamic";

// =====================================================================
// 공고 상세 — 화면은 PostingDetailView(2026-12 리디자인).
//   * 공개(published) 공고만. 비공개·마감 처리·보관이면 404(지금처럼 열람 불가).
//   * 카카오 로그인 상태면 이 공고 내 지원서 상태 배지.
// =====================================================================
export default async function RecruitmentPostingPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const posting = await getRecruitmentPosting(slug);
  if (!posting) notFound();

  // 서버 컴포넌트(force-dynamic)는 요청마다 1회 렌더되므로 Date.now() 가 안전.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const timing = recruitmentTiming(posting.application_start, posting.application_end, now);
  const [mine, session] = await Promise.all([getMyApplicationSummary(slug), getKakaoSession()]);

  return (
    <>
      {/* 외부 지원자 조회수 집계 — 마운트 시 1회(세션/중복은 서버에서 판정) */}
      <RecruitmentViewTracker slug={posting.slug} />
      {/* 지원서 화면에서 저장하고 나왔을 때(?saved=1) "저장돼 있어요" */}
      <SavedToast />
      <PostingDetailView
        posting={posting}
        timing={timing}
        daysLeft={daysLeftKst(posting.application_end, now)}
        mine={mine ? { state: mine.state, savedAgo: agoLabel(mine.updatedAt, now) } : null}
        // 카카오 로그인 상태면 "○○님으로 로그인됨 · [로그아웃]" — 이름은 지원서에 적은 이름, 없으면 카카오 닉네임.
        accountName={session ? mine?.name || session.nickname || "" : null}
      />
    </>
  );
}
