import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getApplyPosting,
  getKakaoSession,
  getApplicationDraft,
} from "./actions";
import ApplyForm from "./ApplyForm";
import { recruitmentTiming } from "@/lib/recruitmentStatus";
import { kstDeadlineLong, kstSlashDateTime } from "@/lib/recruitmentPublicFormat";
import { KakaoGate, MessageScreen, btnMain } from "../ApplicantUi";
import { AccountMenu } from "../ApplicantSession";

// 임시저장 후 페이지 재방문 시 최신 상태가 반영되도록 동적 렌더.
export const dynamic = "force-dynamic";

// =====================================================================
// 지원서 작성·보기 — /recruitment/[slug]/apply (2026-12 리디자인)
//   · 접수 전: 안내 화면.
//   · 카카오 로그인 전: 본인 확인 화면(마감 후면 '내 지원서 보기'로 돌아옴).
//   · 접수 중: 한 화면에 한 단계(ApplyForm). 제출한 뒤면 읽기 전용으로 보기,
//     [수정해서 다시 내기]를 눌렀으면 수정 중 내용.
//   · 마감 후: 제출한 지원서는 읽기 전용, 아니면 마감 안내.
//   공개(published) 공고만 — 비공개·마감 처리·보관이면 404.
// =====================================================================
export default async function RecruitmentApplyPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const posting = await getApplyPosting(slug);
  if (!posting) notFound();

  // 서버 컴포넌트(force-dynamic)는 요청마다 1회 렌더되므로 Date.now() 가 안전.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const timing = recruitmentTiming(posting.application_start, posting.application_end, now);
  const postingHref = `/recruitment/${slug}`;

  if (timing === "upcoming") {
    return (
      <MessageScreen
        backHref={postingHref}
        title={"아직 접수 기간이\n아니에요"}
        lead={`${kstDeadlineLong(posting.application_start)}부터 지원할 수 있어요.`}
      />
    );
  }

  const session = await getKakaoSession();
  if (!session) {
    return timing === "closed" ? (
      <KakaoGate
        slug={slug}
        next="my"
        deadline={kstSlashDateTime(posting.application_end)}
        backHref={postingHref}
        title={"내 지원서를 보려면\n본인 확인이 필요해요"}
        lead="접수는 마감되었어요. 지원할 때 쓴 카카오 계정으로 로그인하면 낸 지원서를 다시 볼 수 있어요."
      />
    ) : (
      <KakaoGate
        slug={slug}
        next="apply"
        deadline={kstSlashDateTime(posting.application_end)}
        backHref={postingHref}
      />
    );
  }

  // 로그인 된 경우 기존 지원서(없으면 빈 폼). 조회 전용이라 기간 제한 없음.
  const draft = await getApplicationDraft(slug);
  const submitted = !!draft?.application && draft.application.status !== "draft";

  if (timing === "closed") {
    if (!submitted) {
      return (
        <MessageScreen
          backHref={postingHref}
          tone="gray"
          right={<AccountMenu slug={slug} name={draft?.applicant.name || session.nickname || ""} />}
          title="접수가 마감됐어요"
          lead="마감 시각이 지나 새 지원서를 내거나 쓰던 지원서를 제출할 수 없어요."
          actions={
            <Link href={postingHref} className={`${btnMain} flex-1`}>
              공고로 돌아가기
            </Link>
          }
        />
      );
    }
    // 마감 후 본인 열람 — 마지막 제출본(수정 중 내용은 쓰지 않음)을 읽기 전용으로.
    return (
      <ApplyForm
        posting={posting}
        initialApplicant={draft?.applicant ?? null}
        initialApplication={draft?.application ?? null}
        kakaoNickname={session.nickname}
        viewOnly
      />
    );
  }

  return (
    <ApplyForm
      posting={posting}
      // 제출 후 수정 중이면 수정 내용을, 아니면 이 공고 지원서(작성 중·제출본)를 보여 줍니다.
      initialApplicant={draft?.editApplicant ?? draft?.applicant ?? null}
      initialApplication={draft?.application ?? null}
      kakaoNickname={session.nickname}
      hasPrevious={draft?.hasPrevious ?? false}
      previous={draft?.previous ?? null}
    />
  );
}
