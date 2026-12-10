import { redirect } from "next/navigation";
import { getSession } from "@/app/actions";
import { getMyLeaveNotice } from "@/app/(app)/leave-notice/[id]/actions";
import LeaveNoticeSign from "@/app/(app)/leave-notice/[id]/LeaveNoticeSign";

// =====================================================================
// 연차 사용촉진 전자서명 — 직원이 메일·문자로 받은 개인별 링크.
//   비로그인이면 구글 로그인 후 이 주소로 돌아옵니다. 열람·서명은 본인만(actions.loadMine).
// =====================================================================

export const dynamic = "force-dynamic";

export default async function LeaveNoticePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  if (!session) redirect(`/api/auth/google/login?next=${encodeURIComponent(`/leave-notice/${id}`)}`);
  const notice = await getMyLeaveNotice(id);
  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-6">
      <p className="text-xs font-semibold tracking-wide text-navy">동래구청소년센터</p>
      {notice ? (
        <LeaveNoticeSign notice={notice} />
      ) : (
        <div className="mt-4 rounded-xl border border-line bg-card p-5 text-sm text-ink-body">
          <p className="font-semibold text-ink">통보서를 열 수 없습니다.</p>
          <p className="mt-1 text-xs text-ink-muted">
            본인에게 온 통보서만 열 수 있습니다. 받은 링크의 이름과 지금 로그인한 계정이 같은지 확인해 주세요.
          </p>
        </div>
      )}
    </div>
  );
}
