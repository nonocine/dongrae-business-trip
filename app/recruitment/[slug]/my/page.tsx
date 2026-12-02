import { notFound } from "next/navigation";
import { getApplicationDraft, getApplyPosting, getKakaoSession, listMyApplicationFiles } from "../apply/actions";
import { recruitmentTiming } from "@/lib/recruitmentStatus";
import { agoLabel, kstSlashDateTime } from "@/lib/recruitmentPublicFormat";
import { KakaoGate } from "../ApplicantUi";
import MyApplicationView from "./MyApplicationView";

export const dynamic = "force-dynamic";

// =====================================================================
// 내 지원서 — /recruitment/[slug]/my (2026-12)
//   * 카카오 로그인 전이면 본인 확인 화면(로그인 뒤 이 화면으로 돌아옴).
//   * 공개(published) 공고만 — 보관·마감 처리되면 지금처럼 열람 불가(404).
//   * 본인 지원서는 카카오 세션으로만 찾습니다(getApplicationDraft).
// =====================================================================
export default async function MyApplicationPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ submitted?: string }>;
}) {
  const { slug } = await params;
  const { submitted } = await searchParams;
  const posting = await getApplyPosting(slug);
  if (!posting) notFound();

  const session = await getKakaoSession();
  if (!session) {
    return (
      <KakaoGate
        slug={slug}
        next="my"
        deadline={kstSlashDateTime(posting.application_end)}
        backHref={`/recruitment/${slug}`}
        title={"내 지원서를 보려면\n본인 확인이 필요해요"}
        lead="지원할 때 쓴 카카오 계정으로 로그인해 주세요."
      />
    );
  }

  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const open = recruitmentTiming(posting.application_start, posting.application_end, now) === "open";
  const [draft, files] = await Promise.all([getApplicationDraft(slug), listMyApplicationFiles(slug)]);
  const app = draft?.application ?? null;
  const state = !app ? "none" : app.status === "draft" ? "draft" : app.editing ? "editing" : "submitted";

  return (
    <MyApplicationView
      slug={slug}
      postingTitle={posting.title}
      applicationEnd={posting.application_end}
      open={open}
      state={state}
      canEdit={open && app?.status === "submitted"}
      applicantNumber={draft?.applicant.applicant_number ?? ""}
      lastSubmittedAt={app?.last_submitted_at ?? app?.submitted_at ?? null}
      revisionCount={app?.revision_count ?? 0}
      savedAgo={agoLabel(app?.updated_at, now)}
      justSubmitted={submitted === "1" ? "first" : submitted === "re" ? "re" : null}
      accountName={draft?.editApplicant?.name || draft?.applicant.name || session.nickname || ""}
      files={files}
    />
  );
}
