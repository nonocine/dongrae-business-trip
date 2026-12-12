import Link from "next/link";
import { redirect } from "next/navigation";
import { enforcePasswordChange, getSession } from "@/app/actions";
import { composeDefaults, isUuid, loadActiveTemplates, loadDoc, loadDriverEmail, loadProgramOptions, loadRoundOptions, resolveApprovalMe, suggestContinue } from "@/lib/approvalServer";
import { loadDocTemplatesFor } from "@/lib/approvalDocTemplates";
import { kstTodayYmd } from "@/lib/trainings";
import { noticeError } from "@/lib/ui";
import ComposeClient from "./ComposeClient";

// 결재·문서 > 내부기안 작성 — 새 문서, 또는 ?id= 임시저장 문서 이어 쓰기(기안자만).
export const dynamic = "force-dynamic";

export default async function NewApprovalPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await enforcePasswordChange();
  const session = await getSession();
  if (!session) redirect("/");
  const sp = await searchParams;
  const id = typeof sp.id === "string" ? sp.id : "";
  const shell = (body: React.ReactNode) => (
    <div className="mx-auto w-full max-w-[1400px] space-y-4 px-3 py-6 sm:px-4">
      <Link href="/approvals" className="text-sm text-ink-muted hover:underline">
        ← 결재함
      </Link>
      {body}
    </div>
  );
  const me = await resolveApprovalMe();
  if (!me) return shell(<p className={noticeError}>재직 중인 직원만 쓸 수 있습니다.</p>);

  const doc = id && isUuid(id) ? await loadDoc(id) : null;
  if (id && !doc) return shell(<p className={noticeError}>문서를 찾을 수 없습니다.</p>);
  if (doc && (doc.drafter_driver_id !== me.driverId || doc.status !== "draft")) redirect(`/approvals/${doc.id}`);

  const [defaults, templates, programs, rounds, rel, docTemplates, suggestions, email] = await Promise.all([
    composeDefaults(me, doc),
    loadActiveTemplates(),
    loadProgramOptions(),
    doc?.business_program_id ? loadRoundOptions(doc.business_program_id) : Promise.resolve([]),
    doc?.related_document_id ? loadDoc(doc.related_document_id).catch(() => null) : Promise.resolve(null),
    loadDocTemplatesFor(me).catch(() => []),
    doc ? Promise.resolve([]) : suggestContinue(me).catch(() => []),
    loadDriverEmail(me.driverId).catch(() => null),
  ]);

  return shell(
    <ComposeClient
      me={{ id: me.driverId, name: me.name, rank: me.rank, department: me.department, hasStamp: !!me.stampPath, email, isDirector: me.isDirector }}
      today={kstTodayYmd()}
      doc={
        doc
          ? {
              id: doc.id,
              title: doc.title,
              html: doc.html,
              visibility: doc.visibility,
              retention: doc.retention ?? "5y",
              org_unit: doc.org_unit,
              subtype: doc.doc_subtype,
              business_program_id: doc.business_program_id,
              round_id: doc.round_id,
              attachments: doc.attachments,
              related_document_id: doc.related_document_id,
              recipient_text: doc.recipient_text ?? null,
              via_text: doc.via_text ?? null,
              related: rel
                ? { id: rel.id, doc_no_label: rel.doc_no_label, title: rel.title, completed_at: rel.completed_at, drafter_name: rel.drafter_name, approved: rel.status === "approved" }
                : null,
            }
          : null
      }
      staff={defaults.staff}
      initialApprovers={defaults.approvers}
      initialCooperators={defaults.cooperators}
      initialViewers={defaults.viewers}
      missingTeamLead={defaults.missingTeamLead}
      templates={templates}
      docTemplates={docTemplates}
      suggestions={suggestions}
      programs={programs}
      initialRounds={rounds}
    />,
  );
}
