import Link from "next/link";
import { enforcePasswordChange } from "@/app/actions";
import { requireLogin } from "@/lib/requireLogin";
import { listStaff, resolveApprovalMe } from "@/lib/approvalServer";
import { canHandle, defaultApprovers, loadInboundDoc } from "@/lib/inboundServer";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { badgeNavy, badgeNeutral, badgeSuccess, badgeWarning, cardCls, noticeError } from "@/lib/ui";
import InboundHandle from "./InboundHandle";
import InboundFiles from "./InboundFiles";

// 수신공문 한 건 — 접수 정보·원문(첨부)·처리(공람/결재/담당 변경/공문 아님).
export const dynamic = "force-dynamic";

const STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: "처리 대기", cls: badgeWarning },
  pending: { label: "결재 중", cls: badgeNavy },
  approved: { label: "접수 완료", cls: badgeSuccess },
  rejected: { label: "반려", cls: badgeNeutral },
  withdrawn: { label: "회수", cls: badgeNeutral },
  canceled: { label: "공문 아님", cls: badgeNeutral },
};

function kst(iso: string | null | undefined): string {
  if (!iso) return "-";
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

export default async function InboundDocPage({ params }: { params: Promise<{ id: string }> }) {
  await requireLogin();
  await enforcePasswordChange();
  const { id } = await params;
  const shell = (body: React.ReactNode) => (
    <div className="mx-auto w-full max-w-4xl space-y-4 px-4 py-6">
      <Link href="/approvals/inbound" className="text-sm text-ink-muted hover:underline">
        ← 수신공문
      </Link>
      {body}
    </div>
  );
  const me = await resolveApprovalMe();
  if (!me) return shell(<p className={noticeError}>재직 중인 직원만 볼 수 있습니다.</p>);
  const doc = await loadInboundDoc(id, me);
  if (doc === "forbidden") return shell(<p className={noticeError}>이 문서를 볼 권한이 없습니다(처리 전에는 담당자와 관장만).</p>);
  if (!doc) return shell(<p className={noticeError}>수신공문을 찾을 수 없습니다.</p>);

  const { data: metaRow } = await supabaseAdmin.from("approval_documents").select("meta").eq("id", id).maybeSingle();
  const meta = ((metaRow as { meta?: Record<string, unknown> } | null)?.meta ?? {}) as Record<string, unknown>;
  const st = STATUS[doc.status] ?? { label: doc.status, cls: badgeNeutral };
  const handle = canHandle(doc, me);
  const [staff, approvers] = handle ? await Promise.all([listStaff(), defaultApprovers(me)]) : [[], []];
  const html = doc.html;

  return shell(
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className={st.cls}>{st.label}</span>
        <span className={badgeNeutral}>외부수신 · {meta.via === "doc24" ? "문서24" : "기관 메일"}</span>
        {doc.doc_no_label && <span className="text-sm font-semibold text-ink">{doc.doc_no_label}</span>}
        {doc.status !== "draft" && doc.status !== "canceled" && (
          <Link href={`/approvals/${doc.id}`} className="ml-auto text-sm text-navy hover:underline">
            결재판 보기 →
          </Link>
        )}
      </div>
      <h1 className="text-xl font-bold text-ink">{doc.title}</h1>

      <section className={`${cardCls} space-y-3`}>
        <dl className="grid grid-cols-[5.5rem_1fr] gap-y-1.5 text-sm sm:grid-cols-[5.5rem_1fr_5.5rem_1fr]">
          <dt className="text-ink-muted">보낸 곳</dt>
          <dd>{doc.sender_org ?? "-"}</dd>
          <dt className="text-ink-muted">받은 시각</dt>
          <dd>{kst(meta.received_at as string | undefined)}</dd>
          <dt className="text-ink-muted">담당</dt>
          <dd>
            {doc.drafter_name}
            {doc.drafter_department ? ` (${doc.drafter_department})` : ""}
          </dd>
          <dt className="text-ink-muted">처리일</dt>
          <dd>{kst(doc.completed_at)}</dd>
        </dl>
        {typeof meta.ai_reason === "string" && meta.ai_reason && (
          <p className="rounded-md bg-surface px-3 py-2 text-xs text-ink-muted">AI 판단: {meta.ai_reason}</p>
        )}
      </section>

      <InboundFiles docId={doc.id} files={doc.attachments.map((a) => ({ path: a.path, name: a.name, size: a.size }))} />

      {handle && (
        <InboundHandle
          docId={doc.id}
          isOwner={doc.drafter_driver_id === me.driverId}
          ownerId={doc.drafter_driver_id ?? ""}
          staff={staff.filter((s) => s.id !== me.driverId).map((s) => ({ id: s.id, name: s.name, rank: s.rank }))}
          allStaff={staff.map((s) => ({ id: s.id, name: s.name, rank: s.rank }))}
          defaultApprovers={approvers}
        />
      )}

      <section className={`${cardCls} prose-sm max-w-none text-sm leading-relaxed text-ink-body`}>
        <p className="mb-2 text-xs font-bold text-ink-muted">접수 내용(메일)</p>
        <div dangerouslySetInnerHTML={{ __html: html }} />
      </section>
    </>
  );
}
