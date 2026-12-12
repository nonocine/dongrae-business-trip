// =====================================================================
// 전자결재(내부기안) — 서버 전용(supabaseAdmin). 판단은 lib/approval(순수), 반영은 DB 함수 approval_apply.
//   * 사람 확인: 로그인한 재직 직원(drivers.id). 관장(관리) = 직급 관장 또는 isManagerAdmin.
//   * 결재 동작은 runApprovalAction 한 곳 — 최신 상태를 다시 읽고 → 판단 → 한 묶음 반영 → 슬랙 알림.
//   * 본문은 서식 있는 HTML(body_fields.html, sanitize-html 로 정리) + 검색용 글(body).
// =====================================================================
import sanitizeHtml from "sanitize-html";
import { getGoogleSession, getSession, isManagerAdmin } from "@/app/actions";
import { resolveAuthContext } from "@/lib/authContext";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { currentAssignment } from "@/lib/appointments";
import { kstTodayYmd } from "@/lib/trainings";
import { sendSlackDM } from "@/lib/slack";
import { APP_BASE_URL } from "@/lib/pendingDigest";
import {
  availableActions,
  canViewDoc,
  planAction,
  slotLabelFor,
  suggestApprovers,
  type Absence,
  type ActionKind,
  type ApprovalDocState,
  type ApprovalLine,
  type DocStatus,
  type DocSubtype,
  type EngineRules,
  type InboxKey,
  type Notify,
  type OrgUnit,
  type Retention,
  type StaffRef,
} from "@/lib/approval";

export const APPROVAL_FILES_BUCKET = "approval-files";
const HR_BUCKET = "hr-documents";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);
type Raw = Record<string, unknown>;
const str = (v: unknown) => (v == null ? null : String(v));

export const ENGINE_MISSING =
  "결재 엔진(DB 함수 approval_apply)이 아직 적용되지 않았습니다. 관리자에게 supabase/migrations/approval_engine_apply.sql 적용을 요청하세요.";

// ---------------------------------------------------------------------
// 사람
// ---------------------------------------------------------------------
export type ApprovalMe = {
  driverId: string;
  name: string;
  rank: string | null;
  stampPath: string | null;
  department: string | null;
  isDirector: boolean; // 관장(직급) 또는 관리자(isManagerAdmin) — 관리 화면·보안 문서 열람
};

export async function resolveApprovalMe(): Promise<ApprovalMe | null> {
  const [g, s] = await Promise.all([getGoogleSession(), getSession()]);
  const ctx = await resolveAuthContext(g, s && s.kind === "employee" ? { name: s.name } : null);
  if (!ctx?.driverId) return null;
  const [{ data: drv }, { data: prof }, admin] = await Promise.all([
    supabaseAdmin.from("drivers").select("id, name, rank, is_active").eq("id", ctx.driverId).maybeSingle(),
    supabaseAdmin.from("employee_profiles").select("stamp_path, appointments").eq("driver_id", ctx.driverId).maybeSingle(),
    isManagerAdmin().catch(() => false),
  ]);
  const d = drv as { id: string; name: string; rank: string | null; is_active: boolean | null } | null;
  if (!d || d.is_active !== true) return null;
  const p = prof as { stamp_path: string | null; appointments: unknown } | null;
  return {
    driverId: d.id,
    name: d.name,
    rank: d.rank,
    stampPath: p?.stamp_path ?? null,
    department: currentAssignment(p?.appointments ?? [], kstTodayYmd()).current?.department ?? null,
    isDirector: d.rank === "관장" || admin,
  };
}

export async function listStaff(): Promise<(StaffRef & { hasStamp: boolean })[]> {
  const [{ data: drv, error }, { data: prof }] = await Promise.all([
    supabaseAdmin.from("drivers").select("id, name, rank, is_active").eq("is_active", true).order("name"),
    supabaseAdmin.from("employee_profiles").select("driver_id, appointments, stamp_path"),
  ]);
  if (error) throw new Error(error.message);
  const today = kstTodayYmd();
  const byDriver = new Map(((prof ?? []) as Raw[]).map((p) => [String(p.driver_id), p]));
  const order = ["관장", "부장", "팀장", "팀원"];
  return ((drv ?? []) as Raw[])
    .map((d) => {
      const p = byDriver.get(String(d.id));
      return {
        id: String(d.id),
        name: String(d.name ?? ""),
        rank: str(d.rank),
        department: currentAssignment(p?.appointments ?? [], today).current?.department ?? null,
        hasStamp: !!p?.stamp_path,
      };
    })
    .sort((a, b) => (order.indexOf(a.rank ?? "") + 1 || 9) - (order.indexOf(b.rank ?? "") + 1 || 9) || a.name.localeCompare(b.name, "ko"));
}

// ---------------------------------------------------------------------
// 본문
// ---------------------------------------------------------------------
const ALIGN = [/^left$/, /^right$/, /^center$/, /^justify$/];
export function cleanHtml(html: string): string {
  return sanitizeHtml(String(html ?? "").slice(0, 200_000), {
    allowedTags: ["p", "br", "strong", "b", "em", "i", "u", "s", "h2", "h3", "h4", "ul", "ol", "li", "blockquote", "hr", "table", "thead", "tbody", "tr", "th", "td", "colgroup", "col"],
    allowedAttributes: { p: ["style"], h2: ["style"], h3: ["style"], h4: ["style"], td: ["colspan", "rowspan", "style"], th: ["colspan", "rowspan", "style"], col: ["style"] },
    allowedStyles: { "*": { "text-align": ALIGN } },
  });
}
export function htmlToText(html: string): string {
  const withBreaks = html.replace(/<\/(p|h[1-6]|li|tr|blockquote)>/gi, "\n").replace(/<br\s*\/?>/gi, "\n").replace(/<\/t[dh]>/gi, "\t");
  return sanitizeHtml(withBreaks, { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export function textToHtml(text: string): string {
  return text
    .split(/\n/)
    .map((l) => `<p>${escapeHtml(l) || "<br>"}</p>`)
    .join("");
}

// ---------------------------------------------------------------------
// 문서 읽기
// ---------------------------------------------------------------------
export type Attachment = { path: string; name: string; size: number; mime: string | null; uploaded_at: string };
export type ApprovalDoc = {
  id: string;
  org_unit: OrgUnit;
  fiscal_year: number;
  doc_type: string;
  doc_subtype: DocSubtype;
  title: string;
  html: string;
  body: string;
  visibility: "public" | "secret";
  retention: Retention | null;
  status: DocStatus;
  doc_no_label: string | null;
  drafter_driver_id: string | null;
  drafter_name: string | null;
  drafter_department: string | null;
  related_document_id: string | null;
  business_program_id: string | null;
  round_id: string | null;
  attachments: Attachment[];
  submitted_at: string | null;
  completed_at: string | null;
  withdrawn_at: string | null;
  created_at: string;
  updated_at: string;
  lines: ApprovalLine[];
  viewers: { driver_id: string; name: string; read_at: string | null }[];
};
const DOC_COLS =
  "id, org_unit, fiscal_year, doc_type, doc_subtype, title, body, body_fields, visibility, retention, status, doc_no_label, drafter_driver_id, drafter_name, drafter_department, related_document_id, business_program_id, round_id, attachments, submitted_at, completed_at, withdrawn_at, created_at, updated_at";
const LINE_COLS =
  "id, seq, role, slot_label, approver_driver_id, approver_name, approver_rank, status, acted_as, decided_at, comment, stamp_path, proxy_for_driver_id, proxy_for_name, post_confirmed_at, skip_reason";

function toDoc(r: Raw, lines: ApprovalLine[], viewers: ApprovalDoc["viewers"]): ApprovalDoc {
  const bf = (r.body_fields ?? {}) as Raw;
  const body = String(r.body ?? "");
  return {
    id: String(r.id),
    org_unit: (r.org_unit === "G3" ? "G3" : "G1") as OrgUnit,
    fiscal_year: Number(r.fiscal_year),
    doc_type: String(r.doc_type),
    doc_subtype: (r.doc_subtype === "round_report" ? "round_report" : "general") as DocSubtype,
    title: String(r.title ?? ""),
    html: typeof bf.html === "string" ? cleanHtml(bf.html) : textToHtml(body),
    body,
    visibility: r.visibility === "secret" ? "secret" : "public",
    retention: (str(r.retention) as Retention | null) ?? null,
    status: String(r.status) as DocStatus,
    doc_no_label: str(r.doc_no_label),
    drafter_driver_id: str(r.drafter_driver_id),
    drafter_name: str(r.drafter_name),
    drafter_department: str(r.drafter_department),
    related_document_id: str(r.related_document_id),
    business_program_id: str(r.business_program_id),
    round_id: str(r.round_id),
    attachments: Array.isArray(r.attachments) ? (r.attachments as Attachment[]) : [],
    submitted_at: str(r.submitted_at),
    completed_at: str(r.completed_at),
    withdrawn_at: str(r.withdrawn_at),
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
    lines,
    viewers,
  };
}

export async function loadDoc(id: string): Promise<ApprovalDoc | null> {
  if (!isUuid(id)) return null;
  const [{ data: d, error }, { data: lines, error: le }, { data: vw }] = await Promise.all([
    supabaseAdmin.from("approval_documents").select(DOC_COLS).eq("id", id).maybeSingle(),
    supabaseAdmin.from("approval_lines").select(LINE_COLS).eq("target_kind", "document").eq("target_id", id).eq("phase", "main").order("seq"),
    supabaseAdmin.from("approval_viewers").select("driver_id, read_at").eq("document_id", id),
  ]);
  if (error) throw new Error(error.message);
  if (le) throw new Error(le.message);
  if (!d) return null;
  const viewerRows = (vw ?? []) as { driver_id: string; read_at: string | null }[];
  const names = await driverNames(viewerRows.map((v) => v.driver_id));
  return toDoc(
    d as Raw,
    (lines ?? []) as ApprovalLine[],
    viewerRows.map((v) => ({ driver_id: v.driver_id, name: names.get(v.driver_id) ?? "(이름 없음)", read_at: v.read_at })),
  );
}

async function driverNames(ids: string[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return new Map();
  const { data } = await supabaseAdmin.from("drivers").select("id, name").in("id", uniq);
  return new Map(((data ?? []) as Raw[]).map((d) => [String(d.id), String(d.name ?? "")]));
}

export function isInvolved(doc: Pick<ApprovalDoc, "lines" | "viewers" | "drafter_driver_id">, driverId: string): boolean {
  return (
    doc.drafter_driver_id === driverId ||
    doc.lines.some((l) => l.approver_driver_id === driverId || l.proxy_for_driver_id === driverId) ||
    doc.viewers.some((v) => v.driver_id === driverId)
  );
}

export async function engineRules(doc: Pick<ApprovalDoc, "org_unit" | "doc_type" | "doc_subtype">): Promise<EngineRules> {
  const nowIso = new Date().toISOString();
  const [{ data: rule }, { data: abs }] = await Promise.all([
    supabaseAdmin
      .from("approval_delegation_rules")
      .select("final_rank")
      .eq("org_unit", doc.org_unit)
      .eq("doc_type", doc.doc_type)
      .eq("doc_subtype", doc.doc_subtype)
      .eq("is_active", true)
      .maybeSingle(),
    supabaseAdmin.from("approval_absences").select("absent_driver_id, delegate_driver_id, start_at, end_at").lte("start_at", nowIso).gt("end_at", nowIso),
  ]);
  return { now: nowIso, finalRank: (rule as { final_rank?: string } | null)?.final_rank ?? null, absences: (abs ?? []) as Absence[] };
}

const stateOf = (doc: ApprovalDoc): ApprovalDocState => ({
  id: doc.id,
  status: doc.status,
  drafter_driver_id: doc.drafter_driver_id,
  updated_at: doc.updated_at,
  lines: doc.lines,
  viewerIds: doc.viewers.map((v) => v.driver_id),
});

export type ApprovalEvent = { id: string; action: string; actor_name: string | null; comment: string | null; created_at: string };
export async function loadEvents(docId: string): Promise<ApprovalEvent[]> {
  const { data } = await supabaseAdmin
    .from("approval_events")
    .select("id, action, actor_name, comment, created_at")
    .eq("document_id", docId)
    .order("created_at");
  return (data ?? []) as ApprovalEvent[];
}

// 결재판 보기 — 권한 확인 + 단추 + 도장 이미지(짧은 서명 URL) + 첨부 링크.
export type ApprovalView = {
  doc: ApprovalDoc;
  events: ApprovalEvent[];
  actions: ActionKind[];
  stampUrls: Record<string, string>; // line id → URL
  finalRank: string | null;
  canEdit: boolean; // 임시저장 문서의 기안자
  canResubmit: boolean;
  round: { id: string; title: string } | null;
  program: { id: string; name: string } | null;
};

export async function loadApprovalView(id: string, me: ApprovalMe): Promise<ApprovalView | null | "forbidden"> {
  const doc = await loadDoc(id);
  if (!doc) return null;
  if (!canViewDoc(doc, me, isInvolved(doc, me.driverId))) return "forbidden";
  const [events, rules] = await Promise.all([loadEvents(doc.id), engineRules(doc)]);
  const actor = { driverId: me.driverId, name: me.name, rank: me.rank, stampPath: me.stampPath };
  const stampPaths = doc.lines.filter((l) => l.stamp_path && (l.status === "approved")).map((l) => [l.id, l.stamp_path!] as const);
  const stampUrls: Record<string, string> = {};
  if (stampPaths.length) {
    const { data } = await supabaseAdmin.storage.from(HR_BUCKET).createSignedUrls([...new Set(stampPaths.map((x) => x[1]))], 600);
    const byPath = new Map((data ?? []).filter((x) => x.signedUrl && x.path).map((x) => [x.path!, x.signedUrl]));
    for (const [lineId, p] of stampPaths) if (byPath.get(p)) stampUrls[lineId] = byPath.get(p)!;
  }
  // 공람자가 열면 읽음 표시(완료 문서).
  if (doc.status === "approved" && doc.viewers.some((v) => v.driver_id === me.driverId && !v.read_at)) {
    await supabaseAdmin.from("approval_viewers").update({ read_at: new Date().toISOString() }).eq("document_id", doc.id).eq("driver_id", me.driverId);
  }
  const [round, program] = await Promise.all([
    doc.round_id ? supabaseAdmin.from("business_rounds").select("id, title").eq("id", doc.round_id).maybeSingle() : Promise.resolve({ data: null }),
    doc.business_program_id ? supabaseAdmin.from("business_programs").select("id, name").eq("id", doc.business_program_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  return {
    doc,
    events,
    actions: availableActions(stateOf(doc), actor, rules),
    stampUrls,
    finalRank: rules.finalRank,
    canEdit: doc.status === "draft" && doc.drafter_driver_id === me.driverId,
    canResubmit: (doc.status === "rejected" || doc.status === "withdrawn") && doc.drafter_driver_id === me.driverId,
    round: (round.data as { id: string; title: string } | null) ?? null,
    program: (program.data as { id: string; name: string } | null) ?? null,
  };
}

// ---------------------------------------------------------------------
// 결재 동작 — 판단 → 한 묶음 반영(approval_apply) → 알림
// ---------------------------------------------------------------------
export async function runApprovalAction(
  me: ApprovalMe,
  docId: string,
  action: ActionKind,
  opts: { comment?: string | null; lineId?: string } = {},
): Promise<{ ok: true; docNoLabel: string | null } | { ok: false; message: string }> {
  const doc = await loadDoc(docId);
  if (!doc) return { ok: false, message: "문서를 찾을 수 없습니다." };
  const rules = await engineRules(doc);
  const actor = { driverId: me.driverId, name: me.name, rank: me.rank, stampPath: me.stampPath };
  const res = planAction(stateOf(doc), actor, action, rules, opts);
  if (!res.ok) return res;
  const plan = res.plan;
  const { data, error } = await supabaseAdmin.rpc("approval_apply", {
    p_doc: doc.id,
    p_version: doc.updated_at,
    p_doc_patch: plan.docPatch,
    p_line_patches: plan.linePatches,
    p_events: plan.events,
    p_audit: { actor_driver_id: me.driverId, actor_name: me.name, action: `approval.${action}`, summary: `${plan.summary}: ${doc.title}` },
    p_issue_number: plan.issueNumber,
  });
  if (error) {
    const msg = `${error.message} ${error.code ?? ""}`;
    if (/approval_apply|PGRST202|42883|Could not find the function/i.test(msg)) return { ok: false, message: ENGINE_MISSING };
    if (/approval_conflict/.test(msg)) return { ok: false, message: "그 사이 다른 사람이 먼저 처리했습니다. 화면을 새로 고쳐 다시 확인하세요." };
    if (/locked/.test(msg)) return { ok: false, message: "완료된 문서는 바꿀 수 없습니다." };
    throw new Error(error.message);
  }
  const docNoLabel = ((data ?? {}) as { doc_no_label?: string | null }).doc_no_label ?? doc.doc_no_label;
  await notifyAll(plan.notify, { ...doc, doc_no_label: docNoLabel }, me, opts.comment ?? null).catch(() => undefined);
  return { ok: true, docNoLabel };
}

// 슬랙 DM — 내 차례·협조·반려·완료·공람·후결. 실패해도 결재는 그대로(throw 안 함).
async function notifyAll(list: Notify[], doc: ApprovalDoc, me: ApprovalMe, comment: string | null) {
  const ids = [...new Set(list.flatMap((n) => n.driverIds))].filter((id) => id !== me.driverId);
  if (!ids.length) return;
  const { data } = await supabaseAdmin.from("employee_profiles").select("driver_id, email").in("driver_id", ids);
  const email = new Map(((data ?? []) as Raw[]).map((r) => [String(r.driver_id), str(r.email)]));
  const link = `<${APP_BASE_URL}/approvals/${doc.id}|결재판 열기>`;
  const t = `「${doc.title}」`;
  const text: Record<Notify["kind"], string> = {
    turn: `📝 결재 차례입니다: ${t} (기안 ${doc.drafter_name ?? ""}) ${link}`,
    cooperate: `🤝 협조 요청: ${t} (기안 ${doc.drafter_name ?? ""}) ${link}`,
    rejected: `↩️ 반려되었습니다: ${t} — ${me.name}: ${comment ?? ""} ${link}`,
    completed: `✅ 결재 완료: ${t}${doc.doc_no_label ? ` (${doc.doc_no_label})` : ""} ${link}`,
    viewer: `👀 공람: ${t}${doc.doc_no_label ? ` (${doc.doc_no_label})` : ""} ${link}`,
    post_confirm: `🕒 후결 확인 요청: ${t} — ${me.name} 대결 ${link}`,
  };
  await Promise.all(
    list.flatMap((n) => n.driverIds.filter((id) => id !== me.driverId).map((id) => sendSlackDM(email.get(id) ?? null, text[n.kind]))),
  );
}

// ---------------------------------------------------------------------
// 작성·임시저장·재기안
// ---------------------------------------------------------------------
export type DraftInput = {
  id?: string | null;
  title: string;
  html: string;
  visibility: "public" | "secret";
  retention: Retention;
  org_unit: OrgUnit;
  business_program_id: string | null;
  round_id: string | null;
  approvers: string[]; // 결재 순서대로(drivers.id)
  cooperators: string[];
  viewers: string[];
};

const RETENTION_SET = new Set(["permanent", "10y", "5y", "1y"]);

export async function saveDraft(me: ApprovalMe, input: DraftInput): Promise<{ id: string } | { error: string }> {
  const title = String(input.title ?? "").trim().slice(0, 200);
  if (!title) return { error: "제목을 입력하세요." };
  if (!RETENTION_SET.has(input.retention)) return { error: "보존기간을 고르세요." };
  const html = cleanHtml(input.html ?? "");
  const ids = (xs: unknown) => (Array.isArray(xs) ? [...new Set(xs.filter(isUuid))] : []);
  const approvers = ids(input.approvers).filter((x) => x !== me.driverId);
  const cooperators = ids(input.cooperators).filter((x) => x !== me.driverId && !approvers.includes(x));
  const viewers = ids(input.viewers).filter((x) => x !== me.driverId);
  const staff = await listStaff();
  const known = new Map(staff.map((s) => [s.id, s]));
  for (const x of [...approvers, ...cooperators, ...viewers]) if (!known.has(x)) return { error: "재직 중이 아닌 사람이 결재선에 있습니다." };

  let docId = input.id && isUuid(input.id) ? input.id : null;
  const fields = {
    title,
    body: htmlToText(html),
    visibility: input.visibility === "secret" ? "secret" : "public",
    retention: input.retention,
    org_unit: input.org_unit === "G3" ? "G3" : "G1",
    business_program_id: isUuid(input.business_program_id) ? input.business_program_id : null,
    round_id: isUuid(input.round_id) ? input.round_id : null,
    drafter_department: me.department,
    updated_at: new Date().toISOString(),
  };
  if (docId) {
    const cur = await loadDoc(docId);
    if (!cur) return { error: "문서를 찾을 수 없습니다." };
    if (cur.drafter_driver_id !== me.driverId) return { error: "기안자만 고칠 수 있습니다." };
    if (cur.status !== "draft") return { error: "임시저장 문서만 고칠 수 있습니다." };
    const { data: raw } = await supabaseAdmin.from("approval_documents").select("body_fields").eq("id", docId).maybeSingle();
    const bf = { ...(((raw as Raw | null)?.body_fields ?? {}) as Raw), html };
    const { error } = await supabaseAdmin.from("approval_documents").update({ ...fields, body_fields: bf }).eq("id", docId).eq("status", "draft");
    if (error) throw new Error(error.message);
  } else {
    const { data, error } = await supabaseAdmin
      .from("approval_documents")
      .insert({
        ...fields,
        fiscal_year: Number(kstTodayYmd().slice(0, 4)),
        doc_type: "draft",
        doc_subtype: "general",
        status: "draft",
        body_fields: { html },
        drafter_driver_id: me.driverId,
        drafter_name: me.name,
        meta: { source: "approval_board" },
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    docId = String((data as { id: string }).id);
    await supabaseAdmin.from("approval_events").insert({ document_id: docId, action: "create", actor_driver_id: me.driverId, actor_name: me.name });
  }
  await replaceLines(docId, me, approvers.map((x) => known.get(x)!), cooperators.map((x) => known.get(x)!));
  await replaceViewers(docId, me, viewers);
  return { id: docId };
}

async function replaceLines(docId: string, me: ApprovalMe, approvers: StaffRef[], cooperators: StaffRef[]) {
  const del = await supabaseAdmin.from("approval_lines").delete().eq("target_kind", "document").eq("target_id", docId).eq("phase", "main");
  if (del.error) throw new Error(del.error.message);
  const base = { target_kind: "document", target_id: docId, phase: "main", status: "waiting" };
  const rows = [
    { ...base, seq: 1, role: "draft", slot_label: slotLabelFor("draft", me.rank), approver_driver_id: me.driverId, approver_name: me.name, approver_rank: me.rank },
    ...approvers.map((s, i) => ({ ...base, seq: 2 + i, role: "approve", slot_label: slotLabelFor("approve", s.rank), approver_driver_id: s.id, approver_name: s.name, approver_rank: s.rank })),
    ...cooperators.map((s, i) => ({ ...base, seq: 100 + i, role: "cooperate", slot_label: "협조", approver_driver_id: s.id, approver_name: s.name, approver_rank: s.rank })),
  ];
  const { error } = await supabaseAdmin.from("approval_lines").insert(rows);
  if (error) throw new Error(error.message);
}

async function replaceViewers(docId: string, me: ApprovalMe, ids: string[]) {
  const del = await supabaseAdmin.from("approval_viewers").delete().eq("document_id", docId);
  if (del.error) throw new Error(del.error.message);
  if (!ids.length) return;
  const { error } = await supabaseAdmin.from("approval_viewers").insert(ids.map((driver_id) => ({ document_id: docId, driver_id, added_by: me.name })));
  if (error) throw new Error(error.message);
}

export async function deleteDraft(me: ApprovalMe, id: string): Promise<string | null> {
  const doc = await loadDoc(id);
  if (!doc) return "문서를 찾을 수 없습니다.";
  if (doc.drafter_driver_id !== me.driverId || doc.status !== "draft") return "내 임시저장 문서만 지울 수 있습니다.";
  if (doc.round_id && doc.doc_subtype === "round_report") {
    await supabaseAdmin.from("business_rounds").update({ result_doc_id: null }).eq("result_doc_id", doc.id);
  }
  await supabaseAdmin.from("approval_lines").delete().eq("target_kind", "document").eq("target_id", doc.id);
  await supabaseAdmin.from("approval_viewers").delete().eq("document_id", doc.id);
  await supabaseAdmin.from("approval_events").delete().eq("document_id", doc.id);
  const { error } = await supabaseAdmin.from("approval_documents").delete().eq("id", doc.id).eq("status", "draft");
  if (error) throw new Error(error.message);
  return null;
}

// 재기안 — 반려·회수 문서를 새 임시저장 문서로 복사(related_document_id). 결재선·공람자도 그대로.
export async function resubmitCopy(me: ApprovalMe, id: string): Promise<{ id: string } | { error: string }> {
  const doc = await loadDoc(id);
  if (!doc) return { error: "문서를 찾을 수 없습니다." };
  if (doc.drafter_driver_id !== me.driverId) return { error: "기안자만 재기안할 수 있습니다." };
  if (doc.status !== "rejected" && doc.status !== "withdrawn") return { error: "반려·회수된 문서만 재기안할 수 있습니다." };
  const { data: raw } = await supabaseAdmin.from("approval_documents").select("body_fields, meta").eq("id", doc.id).maybeSingle();
  const { data, error } = await supabaseAdmin
    .from("approval_documents")
    .insert({
      org_unit: doc.org_unit,
      fiscal_year: Number(kstTodayYmd().slice(0, 4)),
      doc_type: doc.doc_type,
      doc_subtype: doc.doc_subtype,
      title: doc.title,
      body: doc.body,
      body_fields: (raw as Raw | null)?.body_fields ?? {},
      visibility: doc.visibility,
      retention: doc.retention,
      status: "draft",
      drafter_driver_id: me.driverId,
      drafter_name: me.name,
      drafter_department: me.department,
      related_document_id: doc.id,
      business_program_id: doc.business_program_id,
      round_id: doc.round_id,
      attachments: doc.attachments,
      meta: { ...(((raw as Raw | null)?.meta ?? {}) as Raw), resubmit_of: doc.id },
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  const newId = String((data as { id: string }).id);
  const staff = new Map((await listStaff()).map((s) => [s.id, s]));
  const pick = (role: string) =>
    doc.lines
      .filter((l) => l.role === role)
      .map((l) => (l.acted_as === "proxy" ? l.proxy_for_driver_id : l.approver_driver_id))
      .map((x) => (x ? staff.get(x) : undefined))
      .filter((x): x is NonNullable<typeof x> => !!x);
  await replaceLines(newId, me, pick("approve"), pick("cooperate"));
  await replaceViewers(newId, me, doc.viewers.map((v) => v.driver_id).filter((x) => staff.has(x)));
  await supabaseAdmin.from("approval_events").insert([
    { document_id: newId, action: "resubmit", actor_driver_id: me.driverId, actor_name: me.name, comment: `원문서 ${doc.id}` },
  ]);
  if (doc.doc_subtype === "round_report" && doc.round_id) {
    await supabaseAdmin.from("business_rounds").update({ result_doc_id: newId }).eq("id", doc.round_id);
  }
  return { id: newId };
}

// 작성 화면 기본 결재선 — 문서에 줄이 있으면 그대로, 없으면 자동 제안.
export async function composeDefaults(me: ApprovalMe, doc: ApprovalDoc | null) {
  const staff = await listStaff();
  const meRef = { id: me.driverId, name: me.name, rank: me.rank, department: me.department };
  const suggested = suggestApprovers(meRef, staff);
  const fromDoc = doc && doc.lines.some((l) => l.role === "approve");
  return {
    staff,
    approvers: fromDoc ? doc!.lines.filter((l) => l.role === "approve").map((l) => l.approver_driver_id ?? "") : suggested.approvers.map((s) => s?.id ?? ""),
    cooperators: doc ? doc.lines.filter((l) => l.role === "cooperate").map((l) => l.approver_driver_id ?? "") : [],
    viewers: doc ? doc.viewers.map((v) => v.driver_id) : [],
    missingTeamLead: !fromDoc && suggested.missingTeamLead,
  };
}

// ---------------------------------------------------------------------
// 첨부 — 서명 업로드(브라우저 → Storage 직접) · 마무리 · 받기
// ---------------------------------------------------------------------
const ATTACH_MAX = 20;
export async function signAttachmentUpload(me: ApprovalMe, docId: string, name: string): Promise<{ path: string; token: string } | { error: string }> {
  const doc = await loadDoc(docId);
  if (!doc || doc.drafter_driver_id !== me.driverId || doc.status !== "draft") return { error: "임시저장한 내 문서에만 첨부할 수 있습니다." };
  if (doc.attachments.length >= ATTACH_MAX) return { error: `첨부는 ${ATTACH_MAX}개까지입니다.` };
  const ext = (String(name).match(/\.([A-Za-z0-9]{1,8})$/)?.[1] ?? "bin").toLowerCase();
  const path = `docs/${doc.id}/${crypto.randomUUID()}.${ext}`;
  const { data, error } = await supabaseAdmin.storage.from(APPROVAL_FILES_BUCKET).createSignedUploadUrl(path);
  if (error || !data) {
    if (/bucket/i.test(error?.message ?? "")) return { error: "첨부 저장소(approval-files)가 아직 없습니다 — " + ENGINE_MISSING };
    throw new Error(error?.message ?? "업로드 준비 실패");
  }
  return { path: data.path, token: data.token };
}

export async function finishAttachment(me: ApprovalMe, docId: string, file: { path: string; name: string; size: number; mime: string | null }): Promise<string | null> {
  const doc = await loadDoc(docId);
  if (!doc || doc.drafter_driver_id !== me.driverId || doc.status !== "draft") return "임시저장한 내 문서에만 첨부할 수 있습니다.";
  if (!new RegExp(`^docs/${doc.id}/[0-9a-f-]{36}\\.[a-z0-9]{1,8}$`).test(file.path)) return "파일 경로가 올바르지 않습니다.";
  const list = [...doc.attachments, { path: file.path, name: String(file.name).slice(0, 200), size: Number(file.size) || 0, mime: file.mime, uploaded_at: new Date().toISOString() }];
  const { error } = await supabaseAdmin.from("approval_documents").update({ attachments: list }).eq("id", doc.id).eq("status", "draft");
  if (error) throw new Error(error.message);
  return null;
}

export async function removeAttachment(me: ApprovalMe, docId: string, path: string): Promise<string | null> {
  const doc = await loadDoc(docId);
  if (!doc || doc.drafter_driver_id !== me.driverId || doc.status !== "draft") return "임시저장한 내 문서에서만 뺄 수 있습니다.";
  const list = doc.attachments.filter((a) => a.path !== path);
  const { error } = await supabaseAdmin.from("approval_documents").update({ attachments: list }).eq("id", doc.id).eq("status", "draft");
  if (error) throw new Error(error.message);
  await supabaseAdmin.storage.from(APPROVAL_FILES_BUCKET).remove([path]);
  return null;
}

export async function attachmentUrl(me: ApprovalMe, docId: string, path: string): Promise<string | null> {
  const doc = await loadDoc(docId);
  if (!doc || !canViewDoc(doc, me, isInvolved(doc, me.driverId))) return null;
  const a = doc.attachments.find((x) => x.path === path);
  if (!a) return null;
  const { data } = await supabaseAdmin.storage.from(APPROVAL_FILES_BUCKET).createSignedUrl(a.path, 300, { download: a.name });
  return data?.signedUrl ?? null;
}

// ---------------------------------------------------------------------
// 결재함
// ---------------------------------------------------------------------
export type InboxRow = {
  id: string;
  title: string;
  subtype: DocSubtype;
  status: DocStatus;
  doc_no_label: string | null;
  drafter_name: string | null;
  date: string | null;
  current: string | null; // 지금 결재할 사람
  tag: string | null; // 대결 가능 · 읽지 않음 등
};
export type InboxCounts = Record<InboxKey, number> & { rejectedMine: number };

type LineRef = { target_id: string; approver_driver_id: string | null; approver_name: string | null; role: string; status: string; acted_as: string; proxy_for_driver_id: string | null; post_confirmed_at: string | null };

async function myInboxRefs(me: ApprovalMe) {
  const nowIso = new Date().toISOString();
  const { data: abs } = await supabaseAdmin.from("approval_absences").select("absent_driver_id").eq("delegate_driver_id", me.driverId).lte("start_at", nowIso).gt("end_at", nowIso);
  const absentIds = ((abs ?? []) as { absent_driver_id: string }[]).map((a) => a.absent_driver_id);
  const sel = "target_id, approver_driver_id, approver_name, role, status, acted_as, proxy_for_driver_id, post_confirmed_at";
  const [mine, proxy, post, viewers] = await Promise.all([
    supabaseAdmin.from("approval_lines").select(sel).eq("target_kind", "document").eq("approver_driver_id", me.driverId).eq("status", "pending"),
    absentIds.length
      ? supabaseAdmin.from("approval_lines").select(sel).eq("target_kind", "document").eq("role", "approve").eq("status", "pending").in("approver_driver_id", absentIds)
      : Promise.resolve({ data: [] as LineRef[] }),
    supabaseAdmin.from("approval_lines").select(sel).eq("target_kind", "document").eq("acted_as", "proxy").eq("proxy_for_driver_id", me.driverId).is("post_confirmed_at", null),
    supabaseAdmin.from("approval_viewers").select("document_id, read_at").eq("driver_id", me.driverId),
  ]);
  const m = (mine.data ?? []) as LineRef[];
  return {
    turn: m.filter((l) => l.role === "approve").map((l) => l.target_id),
    proxy: ((proxy.data ?? []) as LineRef[]).map((l) => l.target_id),
    cooperate: m.filter((l) => l.role === "cooperate").map((l) => l.target_id),
    post: ((post.data ?? []) as LineRef[]).map((l) => l.target_id),
    viewers: (viewers.data ?? []) as { document_id: string; read_at: string | null }[],
  };
}

const LIST_COLS = "id, title, doc_subtype, status, doc_no_label, drafter_name, submitted_at, completed_at, updated_at, visibility, drafter_driver_id, fiscal_year";

async function docsByIds(ids: string[], status?: DocStatus): Promise<Raw[]> {
  const uniq = [...new Set(ids)];
  if (!uniq.length) return [];
  let q = supabaseAdmin.from("approval_documents").select(LIST_COLS).in("id", uniq);
  if (status) q = q.eq("status", status);
  const { data, error } = await q.order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Raw[];
}

async function currentApprovers(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const { data } = await supabaseAdmin.from("approval_lines").select("target_id, approver_name").eq("target_kind", "document").eq("role", "approve").eq("status", "pending").in("target_id", ids);
  return new Map(((data ?? []) as Raw[]).map((r) => [String(r.target_id), String(r.approver_name ?? "")]));
}

function row(r: Raw, cur: Map<string, string>, tag: string | null = null): InboxRow {
  return {
    id: String(r.id),
    title: String(r.title ?? ""),
    subtype: r.doc_subtype === "round_report" ? "round_report" : "general",
    status: String(r.status) as DocStatus,
    doc_no_label: str(r.doc_no_label),
    drafter_name: str(r.drafter_name),
    date: str(r.completed_at) ?? str(r.submitted_at) ?? str(r.updated_at),
    current: cur.get(String(r.id)) ?? null,
    tag,
  };
}

export async function loadInbox(
  me: ApprovalMe,
  tab: InboxKey,
  f: { year?: number; subtype?: string; q?: string; mineStatus?: string } = {},
): Promise<InboxRow[]> {
  const refs = await myInboxRefs(me);
  if (tab === "turn") {
    const rows = await docsByIds([...refs.turn, ...refs.proxy], "pending");
    const cur = await currentApprovers(rows.map((r) => String(r.id)));
    return rows.map((r) => row(r, cur, refs.turn.includes(String(r.id)) ? null : "대결 가능"));
  }
  if (tab === "cooperate") {
    const rows = await docsByIds(refs.cooperate, "pending");
    return rows.map((r) => row(r, new Map(), "협조"));
  }
  if (tab === "viewer") {
    const unread = new Set(refs.viewers.filter((v) => !v.read_at).map((v) => v.document_id));
    const rows = await docsByIds(refs.viewers.map((v) => v.document_id), "approved");
    return rows.map((r) => row(r, new Map(), unread.has(String(r.id)) ? "읽지 않음" : null)).sort((a, b) => Number(!!b.tag) - Number(!!a.tag));
  }
  if (tab === "postConfirm") {
    const rows = await docsByIds(refs.post);
    return rows.map((r) => row(r, new Map(), "후결 대기"));
  }
  if (tab === "mine") {
    let q = supabaseAdmin.from("approval_documents").select(LIST_COLS).eq("drafter_driver_id", me.driverId);
    if (f.mineStatus && ["draft", "pending", "approved", "rejected", "withdrawn"].includes(f.mineStatus)) q = q.eq("status", f.mineStatus);
    const { data, error } = await q.order("updated_at", { ascending: false }).limit(300);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Raw[];
    const cur = await currentApprovers(rows.filter((r) => r.status === "pending").map((r) => String(r.id)));
    return rows.map((r) => row(r, cur));
  }
  // 완료 보관함 — 공개 문서 + 내가 관여한 보안 문서(관장은 전부).
  let q = supabaseAdmin.from("approval_documents").select(LIST_COLS).eq("status", "approved");
  if (f.year) q = q.eq("fiscal_year", f.year);
  if (f.subtype === "general" || f.subtype === "round_report") q = q.eq("doc_subtype", f.subtype);
  if (f.q?.trim()) q = q.ilike("title", `%${f.q.trim().replace(/[%_,()]/g, " ")}%`);
  const { data, error } = await q.order("completed_at", { ascending: false }).limit(300);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Raw[];
  const secret = rows.filter((r) => r.visibility === "secret" && r.drafter_driver_id !== me.driverId).map((r) => String(r.id));
  let allowed = new Set<string>();
  if (secret.length && !me.isDirector) {
    const [{ data: ls }, { data: vs }] = await Promise.all([
      supabaseAdmin.from("approval_lines").select("target_id").eq("target_kind", "document").in("target_id", secret).or(`approver_driver_id.eq.${me.driverId},proxy_for_driver_id.eq.${me.driverId}`),
      supabaseAdmin.from("approval_viewers").select("document_id").eq("driver_id", me.driverId).in("document_id", secret),
    ]);
    allowed = new Set([...((ls ?? []) as Raw[]).map((x) => String(x.target_id)), ...((vs ?? []) as Raw[]).map((x) => String(x.document_id))]);
  }
  return rows
    .filter((r) => r.visibility !== "secret" || me.isDirector || r.drafter_driver_id === me.driverId || allowed.has(String(r.id)))
    .map((r) => row(r, new Map(), r.visibility === "secret" ? "보안" : null));
}

// 배지 — 결재할(대결 가능 포함)·협조·안 읽은 공람·후결 대기 + 최근 30일 내 반려된 내 문서.
export async function loadInboxCounts(me: ApprovalMe): Promise<InboxCounts> {
  const refs = await myInboxRefs(me);
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const [turnDocs, coopDocs, viewDocs, rej] = await Promise.all([
    docsByIds([...refs.turn, ...refs.proxy], "pending"),
    docsByIds(refs.cooperate, "pending"),
    docsByIds(refs.viewers.filter((v) => !v.read_at).map((v) => v.document_id), "approved"),
    supabaseAdmin.from("approval_documents").select("id").eq("drafter_driver_id", me.driverId).eq("status", "rejected").gte("updated_at", since),
  ]);
  const rejIds = ((rej.data ?? []) as Raw[]).map((r) => String(r.id));
  let rejectedMine = rejIds.length;
  if (rejIds.length) {
    const { data: re } = await supabaseAdmin.from("approval_documents").select("related_document_id").in("related_document_id", rejIds);
    rejectedMine -= new Set(((re ?? []) as Raw[]).map((r) => String(r.related_document_id))).size;
  }
  return {
    turn: turnDocs.length,
    cooperate: coopDocs.length,
    viewer: viewDocs.length,
    postConfirm: new Set(refs.post).size,
    mine: 0,
    archive: 0,
    rejectedMine,
  };
}

// 결재 대기 숫자(메뉴 배지·첫 화면) — driverId 만으로(세션 없이도).
export async function approvalCountsForDriver(driverId: string): Promise<InboxCounts | null> {
  const { data } = await supabaseAdmin.from("drivers").select("id, name, rank").eq("id", driverId).maybeSingle();
  const d = data as { id: string; name: string; rank: string | null } | null;
  if (!d) return null;
  return loadInboxCounts({ driverId: d.id, name: d.name, rank: d.rank, stampPath: null, department: null, isDirector: d.rank === "관장" });
}

// ---------------------------------------------------------------------
// 관리(관장) — 위임전결 표 · 부재(대결) · 결재선 틀
// ---------------------------------------------------------------------
export type DelegationRule = { id: string; org_unit: string; doc_type: string; doc_subtype: string; final_rank: string; note: string | null; is_active: boolean };
export type AbsenceRow = { id: string; absent_driver_id: string; delegate_driver_id: string; start_at: string; end_at: string; reason: string | null; absent_name: string; delegate_name: string };
export type LineTemplate = { id: string; name: string; org_unit: string | null; steps: { role: "approve" | "cooperate"; driver_id: string }[]; is_active: boolean };

export async function loadAdminData() {
  const [rules, abs, tpl] = await Promise.all([
    supabaseAdmin.from("approval_delegation_rules").select("id, org_unit, doc_type, doc_subtype, final_rank, note, is_active").order("org_unit").order("doc_subtype"),
    supabaseAdmin.from("approval_absences").select("id, absent_driver_id, delegate_driver_id, start_at, end_at, reason").order("start_at", { ascending: false }).limit(50),
    supabaseAdmin.from("approval_line_templates").select("id, name, org_unit, steps, is_active").eq("target_kind", "document").order("sort_order").order("name"),
  ]);
  for (const q of [rules, abs, tpl]) if (q.error) throw new Error(q.error.message);
  const absRows = (abs.data ?? []) as Omit<AbsenceRow, "absent_name" | "delegate_name">[];
  const names = await driverNames(absRows.flatMap((a) => [a.absent_driver_id, a.delegate_driver_id]));
  return {
    rules: (rules.data ?? []) as DelegationRule[],
    absences: absRows.map((a) => ({ ...a, absent_name: names.get(a.absent_driver_id) ?? "?", delegate_name: names.get(a.delegate_driver_id) ?? "?" })),
    templates: ((tpl.data ?? []) as LineTemplate[]).map((t) => ({ ...t, steps: Array.isArray(t.steps) ? t.steps : [] })),
  };
}

export async function loadActiveTemplates(): Promise<LineTemplate[]> {
  const { data } = await supabaseAdmin.from("approval_line_templates").select("id, name, org_unit, steps, is_active").eq("target_kind", "document").eq("is_active", true).order("sort_order").order("name");
  return ((data ?? []) as LineTemplate[]).map((t) => ({ ...t, steps: Array.isArray(t.steps) ? t.steps : [] }));
}

async function audit(me: ApprovalMe, action: string, table: string, id: string, summary: string, after: unknown) {
  await supabaseAdmin.from("audit_logs").insert({ actor_driver_id: me.driverId, actor_name: me.name, action, target_table: table, target_id: id, summary, after_data: after });
}

export async function saveRule(me: ApprovalMe, id: string, finalRank: string, isActive: boolean): Promise<string | null> {
  if (!["팀장", "부장", "관장"].includes(finalRank)) return "전결 직급은 팀장·부장·관장 중 하나입니다.";
  const { error } = await supabaseAdmin.from("approval_delegation_rules").update({ final_rank: finalRank, is_active: isActive, updated_by: me.name, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(error.message);
  await audit(me, "approval.rule", "approval_delegation_rules", id, `위임전결 ${finalRank}${isActive ? "" : "(사용 안 함)"}`, { final_rank: finalRank, is_active: isActive });
  return null;
}

export async function addAbsence(me: ApprovalMe, input: { absent: string; delegate: string; start: string; end: string; reason: string }): Promise<string | null> {
  if (!isUuid(input.absent) || !isUuid(input.delegate)) return "부재자·대결자를 고르세요.";
  if (input.absent === input.delegate) return "부재자와 대결자가 같습니다.";
  const s = Date.parse(input.start);
  const e = Date.parse(input.end);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return "기간을 확인하세요(끝이 시작보다 뒤).";
  const { data, error } = await supabaseAdmin
    .from("approval_absences")
    .insert({ absent_driver_id: input.absent, delegate_driver_id: input.delegate, start_at: new Date(s).toISOString(), end_at: new Date(e).toISOString(), reason: input.reason.trim() || null, created_by: me.name })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  await audit(me, "approval.absence.add", "approval_absences", String((data as { id: string }).id), "결재 부재(대결) 기간 등록", input);
  return null;
}

export async function removeAbsence(me: ApprovalMe, id: string): Promise<string | null> {
  const { error } = await supabaseAdmin.from("approval_absences").delete().eq("id", id);
  if (error) throw new Error(error.message);
  await audit(me, "approval.absence.remove", "approval_absences", id, "결재 부재(대결) 기간 삭제", null);
  return null;
}

export async function saveTemplate(me: ApprovalMe, input: { id?: string | null; name: string; org_unit: string | null; steps: { role: string; driver_id: string }[]; is_active: boolean }): Promise<string | null> {
  const name = input.name.trim().slice(0, 60);
  if (!name) return "틀 이름을 입력하세요.";
  const steps = (input.steps ?? [])
    .filter((s) => (s.role === "approve" || s.role === "cooperate") && isUuid(s.driver_id))
    .map((s) => ({ role: s.role, driver_id: s.driver_id }));
  if (!steps.some((s) => s.role === "approve")) return "결재자를 한 명 이상 넣으세요.";
  const row = { name, org_unit: input.org_unit === "G3" ? "G3" : input.org_unit === "G1" ? "G1" : null, target_kind: "document", doc_type: "draft", phase: "main", steps, is_active: input.is_active, updated_at: new Date().toISOString() };
  const q = input.id && isUuid(input.id) ? supabaseAdmin.from("approval_line_templates").update(row).eq("id", input.id) : supabaseAdmin.from("approval_line_templates").insert(row);
  const { error } = await q;
  if (error) throw new Error(error.message);
  await audit(me, "approval.template", "approval_line_templates", input.id ?? "new", `결재선 틀 '${name}' 저장`, row);
  return null;
}

export async function deleteTemplate(me: ApprovalMe, id: string): Promise<string | null> {
  const { error } = await supabaseAdmin.from("approval_line_templates").delete().eq("id", id);
  if (error) throw new Error(error.message);
  await audit(me, "approval.template.remove", "approval_line_templates", id, "결재선 틀 삭제", null);
  return null;
}

// 관련 사업·회차 고르기용.
export async function loadProgramOptions(): Promise<{ id: string; name: string }[]> {
  const { data } = await supabaseAdmin.from("business_programs").select("id, name").eq("is_active", true).order("name");
  return (data ?? []) as { id: string; name: string }[];
}
export async function loadRoundOptions(programId: string): Promise<{ id: string; label: string }[]> {
  if (!isUuid(programId)) return [];
  const { data: years } = await supabaseAdmin.from("business_program_years").select("id, fiscal_year").eq("program_id", programId);
  const ys = (years ?? []) as { id: string; fiscal_year: number }[];
  if (!ys.length) return [];
  const { data } = await supabaseAdmin.from("business_rounds").select("id, title, round_no, program_year_id").in("program_year_id", ys.map((y) => y.id)).order("round_no");
  const fy = new Map(ys.map((y) => [y.id, y.fiscal_year]));
  return ((data ?? []) as Raw[]).map((r) => ({ id: String(r.id), label: `${fy.get(String(r.program_year_id)) ?? ""} ${r.round_no ? `${r.round_no}회차 ` : ""}${r.title}` }));
}
