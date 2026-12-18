// =====================================================================
// 수신공문 처리(2026-12) — 담당자가 [공람으로 처리] / [결재 올리기] / [담당 바꾸기] / [공문 아님].
//   * 공람으로 처리: 결재선 없이 담당 혼자 접수 완료 → 접수번호(접수 26-N) + 공람자 알림.
//   * 결재 올리기: 결재선(기본 = 직급 기준 팀장·부장·관장)으로 상신 — 일반 결재 엔진 그대로.
//   * 담당 바꾸기·공문 아님: 처리 전(draft)에만. 담당자 본인 또는 관장.
// =====================================================================
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { sendSlackDM } from "@/lib/slack";
import { APP_BASE_URL } from "@/lib/pendingDigest";
import { canViewDoc } from "@/lib/approval";
import {
  APPROVAL_FILES_BUCKET,
  composeDefaults,
  isInvolved,
  listStaff,
  loadDoc,
  relabelInbound,
  replaceLines,
  replaceViewers,
  runApprovalAction,
  type ApprovalDoc,
  type ApprovalMe,
} from "@/lib/approvalServer";

type Raw = Record<string, unknown>;

export type InboundRow = {
  id: string;
  title: string;
  sender_org: string | null;
  status: string;
  doc_no_label: string | null;
  drafter_driver_id: string | null;
  drafter_name: string | null;
  files: number;
  received_at: string | null;
  completed_at: string | null;
  via: string | null;
};

export async function listInbound(year: number): Promise<InboundRow[]> {
  const { data, error } = await supabaseAdmin
    .from("approval_documents")
    .select("id, title, sender_org, status, doc_no_label, drafter_driver_id, drafter_name, attachments, meta, completed_at, created_at")
    .eq("doc_type", "inbound")
    .eq("fiscal_year", year)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Raw[]).map((r) => {
    const meta = (r.meta ?? {}) as Raw;
    return {
      id: String(r.id),
      title: String(r.title ?? ""),
      sender_org: (r.sender_org as string | null) ?? null,
      status: String(r.status),
      doc_no_label: (r.doc_no_label as string | null) ?? null,
      drafter_driver_id: (r.drafter_driver_id as string | null) ?? null,
      drafter_name: (r.drafter_name as string | null) ?? null,
      files: Array.isArray(r.attachments) ? r.attachments.length : 0,
      received_at: (meta.received_at as string | null) ?? (r.created_at as string | null) ?? null,
      completed_at: (r.completed_at as string | null) ?? null,
      via: (meta.via as string | null) ?? null,
    };
  });
}

export function canHandle(doc: Pick<ApprovalDoc, "status" | "drafter_driver_id">, me: ApprovalMe): boolean {
  return doc.status === "draft" && (doc.drafter_driver_id === me.driverId || me.isDirector);
}

export async function loadInboundDoc(id: string, me: ApprovalMe): Promise<ApprovalDoc | "forbidden" | null> {
  const doc = await loadDoc(id);
  if (!doc || doc.doc_type !== "inbound") return null;
  if (doc.drafter_driver_id === me.driverId || me.isDirector) return doc;
  if (!canViewDoc(doc, me, isInvolved(doc, me.driverId))) return "forbidden";
  return doc;
}

export async function inboundFileUrl(me: ApprovalMe, docId: string, path: string, inline = false): Promise<string | null> {
  const doc = await loadInboundDoc(docId, me);
  if (!doc || doc === "forbidden") return null;
  const a = doc.attachments.find((x) => x.path === path);
  if (!a) return null;
  const { data } = await supabaseAdmin.storage
    .from(APPROVAL_FILES_BUCKET)
    .createSignedUrl(a.path, 300, inline ? undefined : { download: a.name });
  return data?.signedUrl ?? null;
}

// 담당자를 그 사람처럼 — 결재선 첫 줄(담당)을 그 사람으로 둘 때.
function asMe(s: { id: string; name: string; rank: string | null; department: string | null }): ApprovalMe {
  return { driverId: s.id, name: s.name, rank: s.rank, stampPath: null, department: s.department, isDirector: false };
}

async function staffMap() {
  const staff = await listStaff();
  return { staff, byId: new Map(staff.map((s) => [s.id, s])) };
}

// 공람으로 처리 — 결재 없이 접수 완료.
export async function circulateInbound(me: ApprovalMe, docId: string, viewerIds: string[]): Promise<string | null> {
  const doc = await loadDoc(docId);
  if (!doc || doc.doc_type !== "inbound") return "수신공문을 찾을 수 없습니다.";
  if (doc.drafter_driver_id !== me.driverId) return "담당자만 공람으로 처리할 수 있습니다(담당을 바꾸려면 [담당 바꾸기]).";
  if (doc.status !== "draft") return "이미 처리된 문서입니다.";
  const { byId } = await staffMap();
  const viewers = [...new Set(viewerIds)].filter((x) => x !== me.driverId && byId.has(x));
  await replaceLines(docId, me, [], []);
  await replaceViewers(docId, me, viewers);
  const fresh = await loadDoc(docId);
  if (!fresh) return "문서를 다시 읽지 못했습니다.";
  const dl = fresh.lines.find((l) => l.role === "draft");
  if (!dl) return "담당 줄이 없습니다.";
  const now = new Date().toISOString();
  const { data, error } = await supabaseAdmin.rpc("approval_apply", {
    p_doc: docId,
    p_version: fresh.updated_at,
    p_doc_patch: { status: "approved", submitted_at: now, completed_at: now },
    p_line_patches: [{ id: dl.id, status: "approved", decided_at: now, stamp_path: me.stampPath, acted_as: "normal" }],
    p_events: [{ action: "submit", line_id: dl.id, actor_driver_id: me.driverId, actor_name: me.name, comment: "공람으로 처리(결재 없이 접수)" }],
    p_audit: { actor_driver_id: me.driverId, actor_name: me.name, action: "approval.inbound_circulate", summary: `수신공문 공람 처리: ${doc.title}` },
    p_issue_number: true,
  });
  if (error) {
    if (/approval_conflict/.test(error.message)) return "그 사이 다른 사람이 먼저 처리했습니다. 새로 고쳐 주세요.";
    throw new Error(error.message);
  }
  const label = await relabelInbound(docId, "inbound", ((data ?? {}) as { doc_no_label?: string | null }).doc_no_label ?? null);
  if (viewers.length) {
    const { data: prof } = await supabaseAdmin.from("employee_profiles").select("driver_id, email").in("driver_id", viewers);
    await Promise.all(
      ((prof ?? []) as Raw[]).map((p) =>
        sendSlackDM(
          (p.email as string | null) ?? null,
          `👀 수신공문 공람: 「${doc.title}」${label ? ` (${label})` : ""} — ${me.name} <${APP_BASE_URL}/approvals/inbound/${docId}|열기>`
        ).catch(() => undefined)
      )
    );
  }
  return null;
}

// 결재 올리기 — 결재선·공람자를 정해 상신.
export async function submitInbound(me: ApprovalMe, docId: string, approverIds: string[], viewerIds: string[]): Promise<string | null> {
  const doc = await loadDoc(docId);
  if (!doc || doc.doc_type !== "inbound") return "수신공문을 찾을 수 없습니다.";
  if (doc.drafter_driver_id !== me.driverId) return "담당자만 결재를 올릴 수 있습니다.";
  if (doc.status !== "draft") return "이미 처리된 문서입니다.";
  const { byId } = await staffMap();
  const approvers = [...new Set(approverIds)].filter((x) => x !== me.driverId && byId.has(x));
  if (!approvers.length) return "결재자를 한 명 이상 고르세요.";
  const viewers = [...new Set(viewerIds)].filter((x) => x !== me.driverId && byId.has(x) && !approvers.includes(x));
  await replaceLines(docId, me, approvers.map((x) => byId.get(x)!), []);
  await replaceViewers(docId, me, viewers);
  const r = await runApprovalAction(me, docId, "submit");
  return r.ok ? null : r.message;
}

export async function defaultApprovers(me: ApprovalMe): Promise<string[]> {
  const d = await composeDefaults(me, null);
  return d.approvers.filter((x): x is string => !!x && x !== me.driverId);
}

export async function reassignInbound(me: ApprovalMe, docId: string, toId: string): Promise<string | null> {
  const doc = await loadDoc(docId);
  if (!doc || doc.doc_type !== "inbound") return "수신공문을 찾을 수 없습니다.";
  if (!canHandle(doc, me)) return "처리 전 문서의 담당자 본인이나 관장만 바꿀 수 있습니다.";
  const { byId } = await staffMap();
  const to = byId.get(toId);
  if (!to) return "재직 중인 직원을 고르세요.";
  if (to.id === doc.drafter_driver_id) return null;
  const { error } = await supabaseAdmin
    .from("approval_documents")
    .update({ drafter_driver_id: to.id, drafter_name: to.name, drafter_department: to.department })
    .eq("id", docId)
    .eq("status", "draft");
  if (error) throw new Error(error.message);
  await replaceLines(docId, asMe(to), [], []);
  await supabaseAdmin
    .from("approval_events")
    .insert({ document_id: docId, action: "create", actor_driver_id: me.driverId, actor_name: me.name, comment: `담당 변경 ${doc.drafter_name ?? ""} → ${to.name}` });
  const { data: p } = await supabaseAdmin.from("employee_profiles").select("email").eq("driver_id", to.id).maybeSingle();
  await sendSlackDM(
    ((p as Raw | null)?.email as string | null) ?? null,
    `📥 수신공문 담당 배정: 「${doc.title}」 — ${me.name}님이 담당으로 넘겼습니다. <${APP_BASE_URL}/approvals/inbound/${docId}|열기>`
  ).catch(() => undefined);
  return null;
}

export async function dismissInbound(me: ApprovalMe, docId: string, reason: string): Promise<string | null> {
  const doc = await loadDoc(docId);
  if (!doc || doc.doc_type !== "inbound") return "수신공문을 찾을 수 없습니다.";
  if (!canHandle(doc, me)) return "처리 전 문서의 담당자 본인이나 관장만 할 수 있습니다.";
  const why = reason.trim().slice(0, 200) || "공문 아님";
  const { error } = await supabaseAdmin.from("approval_documents").update({ status: "canceled" }).eq("id", docId).eq("status", "draft");
  if (error) throw new Error(error.message);
  await supabaseAdmin
    .from("approval_inbound_mails")
    .update({ status: "dismissed", dismissed_by: me.name, dismissed_at: new Date().toISOString(), skip_reason: why })
    .eq("document_id", docId);
  await supabaseAdmin
    .from("approval_events")
    .insert({ document_id: docId, action: "withdraw", actor_driver_id: me.driverId, actor_name: me.name, comment: `공문 아님: ${why}` });
  return null;
}
