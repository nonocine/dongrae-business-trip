import Link from "next/link";
import { redirect } from "next/navigation";
import { enforcePasswordChange, getSession } from "@/app/actions";
import { DOC_STATUS_LABEL, DOC_SUBTYPE_LABEL, ACTION_LABEL } from "@/lib/approval";
import { loadApprovalView, resolveApprovalMe } from "@/lib/approvalServer";
import { badgeDanger, badgeNavy, badgeNeutral, badgeSuccess, badgeWarning, cardCls, noticeError } from "@/lib/ui";
import ApprovalSheet from "../ApprovalSheet";
import BoardActions from "./BoardActions";

// 결재판 보기 — 결재 칸 · 협조 · 본문 · 첨부 · 이력 + (조건 맞을 때만) 승인·반려·전결·대결·협조·회수·후결 단추.
export const dynamic = "force-dynamic";

const EVENT_LABEL: Record<string, string> = {
  ...ACTION_LABEL,
  create: "작성",
  resubmit: "재기안",
  number: "문서번호",
  view: "열람",
};

export default async function ApprovalBoardPage({ params }: { params: Promise<{ id: string }> }) {
  await enforcePasswordChange();
  const session = await getSession();
  if (!session) redirect("/");
  const { id } = await params;
  const shell = (body: React.ReactNode) => (
    <div className="mx-auto w-full max-w-4xl space-y-4 px-4 py-6">
      <Link href="/approvals" className="text-sm text-ink-muted hover:underline">
        ← 결재함
      </Link>
      {body}
    </div>
  );
  const me = await resolveApprovalMe();
  if (!me) return shell(<p className={noticeError}>재직 중인 직원만 볼 수 있습니다.</p>);
  const view = await loadApprovalView(id, me).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
  if (typeof view === "string") return shell(<p className={noticeError}>{view === "forbidden" ? "이 문서를 볼 권한이 없습니다." : `불러오지 못했습니다: ${view}`}</p>);
  if (!view) return shell(<p className={noticeError}>문서를 찾을 수 없습니다.</p>);
  const { doc } = view;
  if (view.canEdit) redirect(`/approvals/new?id=${doc.id}`);
  const st = doc.status;
  const stCls = st === "approved" ? badgeSuccess : st === "rejected" ? badgeDanger : st === "pending" ? badgeNavy : st === "draft" ? badgeWarning : badgeNeutral;

  return shell(
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className={stCls}>{DOC_STATUS_LABEL[st]}</span>
        <span className={badgeNeutral}>{DOC_SUBTYPE_LABEL[doc.doc_subtype]}</span>
        {doc.visibility === "secret" && <span className={badgeWarning}>보안</span>}
        {view.finalRank && <span className="text-xs text-ink-muted">위임전결: {view.finalRank}</span>}
        <span className="ml-auto flex gap-3 text-sm">
          <a href={`/approval-print/${doc.id}`} target="_blank" rel="noopener" className="text-navy hover:underline">
            인쇄·PDF(도장)
          </a>
          <a href={`/approval-print/${doc.id}?stamp=0`} target="_blank" rel="noopener" className="text-navy hover:underline">
            도장 없이
          </a>
        </span>
      </div>

      {(view.round || view.program || doc.related_document_id) && (
        <p className="text-sm text-ink-muted">
          {view.program && (
            <>
              관련 사업: <span className="text-ink">{view.program.name}</span>{" "}
            </>
          )}
          {view.round && (
            <>
              · 회차:{" "}
              <Link href={`/business-years/rounds/${view.round.id}?tab=report`} className="text-navy hover:underline">
                {view.round.title}
              </Link>{" "}
            </>
          )}
          {doc.related_document_id && (
            <>
              · 원문서:{" "}
              <Link href={`/approvals/${doc.related_document_id}`} className="text-navy hover:underline">
                보기
              </Link>
            </>
          )}
        </p>
      )}

      <div className={`${cardCls} overflow-x-auto`}>
        <ApprovalSheet doc={doc} stampUrls={view.stampUrls} />
      </div>

      <BoardActions
        docId={doc.id}
        actions={view.actions}
        canResubmit={view.canResubmit}
        attachments={doc.attachments.map((a) => ({ path: a.path, name: a.name, size: a.size }))}
        proxyFor={doc.lines.find((l) => l.role === "approve" && l.status === "pending")?.approver_name ?? null}
      />

      <section className={cardCls} aria-label="이력">
        <h2 className="text-sm font-bold text-ink">이력</h2>
        <ol className="mt-2 space-y-1 text-sm">
          {view.events.map((e) => (
            <li key={e.id} className="flex flex-wrap gap-x-2">
              <span className="w-28 shrink-0 text-xs text-ink-muted">
                {new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(e.created_at))}
              </span>
              <span className="font-medium">{EVENT_LABEL[e.action] ?? e.action}</span>
              <span className="text-ink-muted">{e.actor_name}</span>
              {e.comment && e.action !== "resubmit" && <span className="text-ink-body">— {e.comment}</span>}
            </li>
          ))}
        </ol>
      </section>
    </>,
  );
}
