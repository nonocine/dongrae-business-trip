import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/app/actions";
import { printFileName, relatedBasisText } from "@/lib/approval";
import { loadApprovalView, resolveApprovalMe } from "@/lib/approvalServer";
import ApprovalSheet from "@/app/(app)/approvals/ApprovalSheet";
import PrintButton from "@/app/qr-sheet/[sessionId]/PrintButton";
import A4Page, { A4_PRINT_CSS } from "@/app/components/A4Page";

// 결재 문서 인쇄·PDF — ERP 시행문 양식 A4 한 장(사이드바 없는 전면 화면). ?stamp=0 이면 도장 없이.
//   PDF 는 브라우저 인쇄의 'PDF로 저장' — 파일 이름은 탭 제목 '번호_제목_기안자_YYYYMMDD'(ERP 와 같게).
export const dynamic = "force-dynamic";

async function load(id: string) {
  const me = await resolveApprovalMe();
  return me ? await loadApprovalView(id, me).catch(() => null) : null;
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const v = await load(id);
  const title = v && v !== "forbidden" ? printFileName(v.doc) : "결재 문서 인쇄";
  return { title: { absolute: title }, robots: { index: false, follow: false } };
}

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
  const v = await load(id);
  if (!v || v === "forbidden")
    return <main className="mx-auto max-w-md px-4 py-10 text-center text-sm text-ink-muted">{v === "forbidden" ? "이 문서를 볼 권한이 없습니다." : "문서를 찾을 수 없습니다."}</main>;
  const related = v.related?.completed_at && !v.doc.body.includes("관련근거") ? relatedBasisText(v.related) : null;
  return (
    <main className="py-6 text-ink print:py-0">
      <style>{A4_PRINT_CSS}</style>
      <div className="no-print mx-auto mb-4 flex w-[210mm] items-center justify-end gap-3">
        {v.doc.status !== "approved" && <span className="text-xs text-stamp">결재가 끝나지 않은 문서입니다.</span>}
        <span className="text-xs text-ink-muted">PDF 파일 이름: {printFileName(v.doc)}.pdf</span>
        {sp.embed !== "1" && <PrintButton />}
      </div>
      <A4Page>
      <ApprovalSheet
        doc={v.doc}
        stampUrls={v.stampUrls}
        postStampUrls={v.postStampUrls}
        drafterEmail={v.drafterEmail}
        relatedText={related}
        showStamp={sp.stamp !== "0"}
        fill
      />
      </A4Page>
    </main>
  );
}
