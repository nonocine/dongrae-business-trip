import Link from "next/link";
import PrintPreviewButton from "@/app/components/PrintPreviewButton";
import { redirect } from "next/navigation";
import { enforcePasswordChange, getSession } from "@/app/actions";
import Tabs from "@/app/components/Tabs";
import { ACTION_LABEL, LIST_STATUS_LABEL, RETENTIONS, cooperateLabel, cooperateLines, relatedBasisText, subtypeLabel, ymdDot } from "@/lib/approval";
import { loadApprovalView, resolveApprovalMe } from "@/lib/approvalServer";
import { badgeDanger, badgeNavy, badgeNeutral, badgeSuccess, badgeWarning, cardCls, noticeError } from "@/lib/ui";
import ApprovalSheet from "../ApprovalSheet";
import StampTable from "../StampTable";
import BoardActions from "./BoardActions";

// 결재판 — [결재 정보] 결재 칸·협조 의견·첨부·이력 / [문서 보기] 인쇄 모양 그대로(시행문 미리보기).
//   단추(승인·반려·전결·대결·협조·후결·회수)는 두 탭 모두 아래에 — 조건 맞을 때만.
export const dynamic = "force-dynamic";

const EVENT_LABEL: Record<string, string> = { ...ACTION_LABEL, create: "작성", resubmit: "재기안", number: "문서번호", view: "열람" };

export default async function ApprovalBoardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await enforcePasswordChange();
  const session = await getSession();
  if (!session) redirect("/");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const view = sp.view === "doc" ? "doc" : "info";
  const shell = (body: React.ReactNode) => (
    <div className="mx-auto w-full max-w-5xl space-y-4 px-4 py-6">
      <Link href="/approvals" className="text-sm text-ink-muted hover:underline">
        ← 전자결재
      </Link>
      {body}
    </div>
  );
  const me = await resolveApprovalMe();
  if (!me) return shell(<p className={noticeError}>재직 중인 직원만 볼 수 있습니다.</p>);
  const v = await loadApprovalView(id, me).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
  if (typeof v === "string") return shell(<p className={noticeError}>{v === "forbidden" ? "이 문서를 볼 권한이 없습니다." : `불러오지 못했습니다: ${v}`}</p>);
  if (!v) return shell(<p className={noticeError}>문서를 찾을 수 없습니다.</p>);
  const { doc } = v;
  // 외부수신(메일 자동 접수) — 처리 전에는 수신공문 화면에서 공람·결재를 정한다.
  if (doc.doc_type === "inbound" && doc.status === "draft") redirect(`/approvals/inbound/${doc.id}`);
  if (v.canEdit) redirect(`/approvals/new?id=${doc.id}`);
  const st = doc.status;
  const stCls = st === "approved" ? badgeSuccess : st === "rejected" ? badgeDanger : st === "pending" ? badgeNavy : st === "draft" ? badgeWarning : badgeNeutral;
  // 관련 문서가 완료 문서면 '관련근거', 반려·회수 원문서(재기안)면 '원문서'.
  const relatedIsBasis = !!v.related?.completed_at;
  const stampLines = doc.lines.map((l) => ({ ...l, stampUrl: v.stampUrls[l.id] ?? null }));
  const coops = cooperateLines(doc.lines);
  const retention = RETENTIONS.find((r) => r.value === doc.retention)?.label ?? "-";

  return shell(
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className={stCls}>{LIST_STATUS_LABEL[st]}</span>
        <span className={badgeNeutral}>
          {doc.doc_type === "inbound" ? "수신공문" : doc.doc_type === "outbound" ? "발신공문" : "기안문서"}
          {doc.doc_subtype !== "general" ? ` · ${subtypeLabel(doc.doc_subtype)}` : ""}
        </span>
        {doc.doc_type === "inbound" && (
          <Link href={`/approvals/inbound/${doc.id}`} className="rounded-md bg-navy px-2.5 py-1 text-xs font-bold text-white hover:bg-navy-strong">
            원문 보기(PDF) →
          </Link>
        )}
        {doc.visibility === "secret" && <span className={badgeWarning}>보안</span>}
        {doc.doc_no_label && <span className="text-sm font-semibold text-ink">{doc.doc_no_label}</span>}
        <span className="ml-auto flex gap-3 text-sm">
          <PrintPreviewButton href={`/approval-print/${doc.id}`} label="미리보기·인쇄(도장)" className="text-navy hover:underline" />
          <PrintPreviewButton href={`/approval-print/${doc.id}?stamp=0`} label="도장 없이" className="text-navy hover:underline" />
        </span>
      </div>
      <h1 className="text-xl font-bold text-ink">{doc.title}</h1>

      <Tabs
        ariaLabel="결재판 보기"
        variant="segment"
        value={view}
        items={[
          { key: "info", label: "결재 정보", href: `/approvals/${doc.id}` },
          { key: "doc", label: "문서 보기", href: `/approvals/${doc.id}?view=doc` },
        ]}
      />

      {view === "doc" ? (
        <div className="overflow-x-auto rounded-lg border border-line bg-white p-6 shadow-sm sm:p-10">
          <ApprovalSheet
            doc={doc}
            stampUrls={v.stampUrls}
            postStampUrls={v.postStampUrls}
            drafterEmail={v.drafterEmail}
            relatedText={relatedIsBasis && v.related && !doc.body.includes("관련근거") ? relatedBasisText(v.related) : null}
          />
        </div>
      ) : (
        <>
          <section className={`${cardCls} space-y-3`} aria-label="결재 칸">
            <div className="overflow-x-auto">
              <StampTable lines={stampLines} />
            </div>
            <dl className="grid grid-cols-[5.5rem_1fr] gap-y-1 text-sm sm:grid-cols-[5.5rem_1fr_5.5rem_1fr]">
              <dt className="text-ink-muted">기안자</dt>
              <dd>
                {doc.drafter_name}
                {doc.drafter_department ? ` (${doc.drafter_department})` : ""}
              </dd>
              <dt className="text-ink-muted">기안일</dt>
              <dd>{ymdDot(doc.submitted_at ?? doc.created_at)}</dd>
              <dt className="text-ink-muted">시행일</dt>
              <dd>{ymdDot(doc.completed_at) || "-"}</dd>
              <dt className="text-ink-muted">보존기간</dt>
              <dd>{retention}</dd>
              <dt className="text-ink-muted">수신</dt>
              <dd>{doc.recipient_text ?? "내부결재"}</dd>
              <dt className="text-ink-muted">위임전결</dt>
              <dd>{v.finalRank ?? "-"}</dd>
              {v.related && (
                <>
                  <dt className="text-ink-muted">{relatedIsBasis ? "관련근거" : "원문서"}</dt>
                  <dd className="sm:col-span-3">
                    {v.related.visible ? (
                      <Link href={`/approvals/${v.related.id}`} className="text-navy hover:underline">
                        {relatedBasisText(v.related).replace(/^관련근거 : /, "")}
                      </Link>
                    ) : (
                      relatedBasisText(v.related).replace(/^관련근거 : /, "")
                    )}
                  </dd>
                </>
              )}
              {(v.program || v.round) && (
                <>
                  <dt className="text-ink-muted">관련 사업</dt>
                  <dd className="sm:col-span-3">
                    {v.program?.name}
                    {v.round && (
                      <>
                        {" · "}
                        <Link href={`/business-years/rounds/${v.round.id}?tab=report`} className="text-navy hover:underline">
                          {v.round.title}
                        </Link>
                      </>
                    )}
                  </dd>
                </>
              )}
            </dl>
          </section>

          {/* 내용 살짝 보기(2026-12 관장) — 미리보기를 안 눌러도 본문 윗부분이 보이게. 누르면 문서 보기 탭. */}
          <Link
            href={`/approvals/${doc.id}?view=doc`}
            aria-label="문서 전체 보기"
            className="group relative block max-h-[420px] overflow-hidden rounded-lg border border-line bg-white shadow-sm"
          >
            <div className="pointer-events-none origin-top p-6 [zoom:0.72] sm:p-10">
              <ApprovalSheet doc={doc} stampUrls={v.stampUrls} postStampUrls={v.postStampUrls} drafterEmail={v.drafterEmail} />
            </div>
            <div className="absolute inset-x-0 bottom-0 flex h-28 items-end justify-center bg-gradient-to-t from-white via-white/90 to-transparent pb-3">
              <span className="rounded-full bg-navy px-4 py-1.5 text-xs font-bold text-white shadow group-hover:bg-navy-strong">문서 전체 보기 ↓</span>
            </div>
          </Link>

          {coops.length > 0 && (
            <section className={cardCls} aria-label="협조 의견">
              <h2 className="text-sm font-bold text-ink">협조 의견</h2>
              <ul className="mt-2 space-y-1 text-sm">
                {coops.map((c) => (
                  <li key={c.id}>
                    <span className="font-medium">
                      {c.approver_rank} {c.approver_name}
                    </span>
                    <span className="ml-2 text-xs text-ink-muted">[{cooperateLabel(c, doc.status)}]</span>
                    {c.comment && <span className="ml-2">{c.comment}</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <BoardActions
        docId={doc.id}
        actions={v.actions}
        canResubmit={v.canResubmit}
        attachments={doc.attachments.map((a) => ({ path: a.path, name: a.name, size: a.size }))}
        proxyFor={doc.lines.find((l) => l.role === "approve" && l.status === "pending")?.approver_name ?? null}
      />

      {view === "info" && (
        <section className={cardCls} aria-label="이력">
          <h2 className="text-sm font-bold text-ink">이력</h2>
          <ol className="mt-2 space-y-1 text-sm">
            {v.events.map((e) => (
              <li key={e.id} className="flex flex-wrap gap-x-2">
                <span className="w-32 shrink-0 text-xs text-ink-muted">
                  {new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(e.created_at))}
                </span>
                <span className="font-medium">{EVENT_LABEL[e.action] ?? e.action}</span>
                <span className="text-ink-muted">{e.actor_name}</span>
                {e.comment && e.action !== "resubmit" && <span className="text-ink-body">— {e.comment}</span>}
              </li>
            ))}
          </ol>
        </section>
      )}
    </>,
  );
}
