import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/app/actions";
import { loadApprovalView, resolveApprovalMe } from "@/lib/approvalServer";
import ApprovalSheet from "@/app/(app)/approvals/ApprovalSheet";
import PrintButton from "@/app/qr-sheet/[sessionId]/PrintButton";

// 결재 문서 인쇄·PDF — A4 센터 양식(사이드바 없는 전면 화면). ?stamp=0 이면 도장 대신 이름.
//   PDF 는 브라우저 인쇄에서 'PDF로 저장'.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "결재 문서 인쇄 | 동래구청소년센터", robots: { index: false, follow: false } };

export default async function ApprovalPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  if (!session) redirect("/");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const me = await resolveApprovalMe();
  const view = me ? await loadApprovalView(id, me).catch(() => null) : null;
  if (!view || view === "forbidden")
    return <main className="mx-auto max-w-md px-4 py-10 text-center text-sm text-ink-muted">{view === "forbidden" ? "이 문서를 볼 권한이 없습니다." : "문서를 찾을 수 없습니다."}</main>;
  return (
    <main className="approval-a4 mx-auto bg-white text-ink">
      <style>{`@page { size: A4; margin: 15mm 15mm 18mm; } @media print { body { background: #fff; } }`}</style>
      <div className="mb-4 flex justify-end gap-2 print:hidden">
        {view.doc.status !== "approved" && <span className="self-center text-xs text-stamp">결재가 끝나지 않은 문서입니다.</span>}
        <PrintButton />
      </div>
      <ApprovalSheet doc={view.doc} stampUrls={view.stampUrls} showStamp={sp.stamp !== "0"} print />
    </main>
  );
}
