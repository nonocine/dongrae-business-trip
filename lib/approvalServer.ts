// =====================================================================
// 전자결재(내부기안) — 서버 전용(supabaseAdmin). 판단은 lib/approval(순수), 반영은 DB 함수 approval_apply.
//   * 사람 확인: 로그인한 재직 직원(drivers.id). 관장(관리) = 직급 '관장'(drivers.rank) — 로그인 방식과 무관.
//   * 결재 동작은 runApprovalAction 한 곳 — 최신 상태를 다시 읽고 → 판단 → 한 묶음 반영 → 슬랙 알림.
//   * 본문은 서식 있는 HTML(body_fields.html, sanitize-html 로 정리) + 검색용 글(body).
// =====================================================================
import sanitizeHtml from "sanitize-html";
import { getGoogleSession, getSession } from "@/app/actions";
import { resolveAuthContext } from "@/lib/authContext";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { currentAssignment } from "@/lib/appointments";
import { kstTodayYmd } from "@/lib/trainings";
import { sendSlackDM } from "@/lib/slack";
import { APP_BASE_URL } from "@/lib/pendingDigest";
import { loadApprovalCounts, myInboxRefs, type ApprovalCounts } from "@/lib/approvalCounts";
import { kstYm, prevYm, rollMonth, squashTitle } from "@/lib/approvalTemplate";
import {
  availableActions,
  isBudgetSubtype,
  isExpenseSubtype,
  isRevenueSubtype,
  isLinkedSubtype,
  isSealSubtype,
  normalizeSubtype,
  canViewDoc,
  planAction,
  slotLabelFor,
  suggestApprovers,
  isDirectorRank,
  textToHtml,
  type Absence,
  type ActionKind,
  type ApprovalDocState,
  type ApprovalLine,
  type DocStatus,
  type DocSubtype,
  type EngineRules,
  type InboxKey,
  YEAR_FILTERED_TABS,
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
  isDirector: boolean; // 직급 '관장'(drivers.rank) — 로그인 방식과 무관. 관리 화면·서버 액션·보안 문서 열람
};

export async function resolveApprovalMe(): Promise<ApprovalMe | null> {
  const [g, s] = await Promise.all([getGoogleSession(), getSession()]);
  const ctx = await resolveAuthContext(g, s && s.kind === "employee" ? { name: s.name } : null);
  if (!ctx?.driverId) return null;
  const [{ data: drv }, { data: prof }] = await Promise.all([
    supabaseAdmin.from("drivers").select("id, name, rank, is_active").eq("id", ctx.driverId).maybeSingle(),
    supabaseAdmin.from("employee_profiles").select("stamp_path, appointments").eq("driver_id", ctx.driverId).maybeSingle(),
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
    isDirector: isDirectorRank(d.rank),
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
    allowedAttributes: { p: ["style", "data-indent"], h2: ["style"], h3: ["style"], h4: ["style"], td: ["colspan", "rowspan", "style"], th: ["colspan", "rowspan", "style"], col: ["style"] },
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
  is_electronic: boolean;
  recipient_text: string | null; // 수신(비면 '내부결재')
  via_text: string | null; // (경유)
  sender_org: string | null; // 외부수신 — 보낸 기관
  submitted_at: string | null;
  completed_at: string | null;
  withdrawn_at: string | null;
  created_at: string;
  updated_at: string;
  lines: ApprovalLine[];
  viewers: { driver_id: string; name: string; read_at: string | null }[];
};
const DOC_COLS =
  "id, org_unit, fiscal_year, doc_type, doc_subtype, title, body, body_fields, visibility, retention, status, doc_no_label, drafter_driver_id, drafter_name, drafter_department, related_document_id, business_program_id, round_id, attachments, is_electronic, recipient_text, via_text, sender_org, submitted_at, completed_at, withdrawn_at, created_at, updated_at";
const LINE_COLS =
  "id, seq, role, slot_label, approver_driver_id, approver_name, approver_rank, status, acted_as, decided_at, comment, stamp_path, proxy_for_driver_id, proxy_for_name, post_confirmed_at, skip_reason";

function toDoc(r: Raw, lines: ApprovalLine[], viewers: ApprovalDoc["viewers"]): ApprovalDoc {
  const bf = (r.body_fields ?? {}) as Raw;
  const body = String(r.body ?? "");
  return {
    id: String(r.id),
    org_unit: (r.org_unit === "G3" || r.org_unit === "G2" ? r.org_unit : "G1") as OrgUnit,
    fiscal_year: Number(r.fiscal_year),
    doc_type: String(r.doc_type),
    doc_subtype: normalizeSubtype(r.doc_subtype),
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
    is_electronic: r.is_electronic !== false,
    recipient_text: str(r.recipient_text)?.trim() || null,
    via_text: str(r.via_text)?.trim() || null,
    sender_org: str(r.sender_org)?.trim() || null,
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
  // 대결된 줄의 원 결재자가 후결 확인했으면 그 사람 도장(line id → URL).
  postStampUrls: Record<string, string>;
  drafterEmail: string | null; // 시행문 맨 아래 — 기안자 이메일
  related: (RelatedPick & { visible: boolean }) | null; // 관련근거 문서
  finalRank: string | null;
  canEdit: boolean; // 임시저장 문서의 기안자
  canResubmit: boolean;
  round: { id: string; title: string } | null;
  program: { id: string; name: string } | null;
};

// 목록에서 바로 결재(2026-12) — 진행 중 문서마다 '지금 내가 할 수 있는 동작'(승인·전결·대결·협조·후결).
const QUICK: ActionKind[] = ["approve", "final", "proxy", "cooperate", "post_confirm"];
export async function quickActionsFor(me: ApprovalMe, ids: string[]): Promise<Record<string, ActionKind[]>> {
  const out: Record<string, ActionKind[]> = {};
  const actor = { driverId: me.driverId, name: me.name, rank: me.rank, stampPath: me.stampPath };
  await Promise.all(
    ids.slice(0, 40).map(async (id) => {
      const doc = await loadDoc(id).catch(() => null);
      if (!doc || (doc.status !== "pending" && doc.status !== "approved")) return;
      const rules = await engineRules(doc);
      const acts = availableActions(stateOf(doc), actor, rules).filter((a) => QUICK.includes(a));
      if (acts.length) out[id] = acts;
    })
  );
  return out;
}

export async function loadApprovalView(id: string, me: ApprovalMe): Promise<ApprovalView | null | "forbidden"> {
  const doc = await loadDoc(id);
  if (!doc) return null;
  if (!canViewDoc(doc, me, isInvolved(doc, me.driverId))) return "forbidden";
  const [events, rules] = await Promise.all([loadEvents(doc.id), engineRules(doc)]);
  const actor = { driverId: me.driverId, name: me.name, rank: me.rank, stampPath: me.stampPath };
  const stampPaths = doc.lines.filter((l) => l.stamp_path && l.status === "approved").map((l) => [l.id, l.stamp_path!] as const);
  // 후결 — 원 결재자(proxy_for)의 지금 도장.
  const postIds = doc.lines.filter((l) => l.acted_as === "proxy" && l.post_confirmed_at && l.proxy_for_driver_id).map((l) => l.proxy_for_driver_id!);
  const peopleIds = [...new Set([...postIds, ...(doc.drafter_driver_id ? [doc.drafter_driver_id] : [])])];
  const { data: profs } = peopleIds.length
    ? await supabaseAdmin.from("employee_profiles").select("driver_id, stamp_path, email").in("driver_id", peopleIds)
    : { data: [] as Raw[] };
  const prof = new Map(((profs ?? []) as Raw[]).map((p) => [String(p.driver_id), p]));
  const postPaths = doc.lines
    .filter((l) => l.acted_as === "proxy" && l.post_confirmed_at && l.proxy_for_driver_id)
    .map((l) => [l.id, str(prof.get(l.proxy_for_driver_id!)?.stamp_path)] as const);
  const signed = await signStamps([...stampPaths.map((x) => x[1]), ...postPaths.map((x) => x[1])]);
  const stampUrls: Record<string, string> = {};
  for (const [lineId, p] of stampPaths) if (signed.get(p)) stampUrls[lineId] = signed.get(p)!;
  const postStampUrls: Record<string, string> = {};
  for (const [lineId, p] of postPaths) if (p && signed.get(p)) postStampUrls[lineId] = signed.get(p)!;
  // 공람자가 열면 읽음 표시(완료 문서).
  if (doc.status === "approved" && doc.viewers.some((v) => v.driver_id === me.driverId && !v.read_at)) {
    await supabaseAdmin.from("approval_viewers").update({ read_at: new Date().toISOString() }).eq("document_id", doc.id).eq("driver_id", me.driverId);
  }
  const [round, program, rel] = await Promise.all([
    doc.round_id ? supabaseAdmin.from("business_rounds").select("id, title").eq("id", doc.round_id).maybeSingle() : Promise.resolve({ data: null }),
    doc.business_program_id ? supabaseAdmin.from("business_programs").select("id, name").eq("id", doc.business_program_id).maybeSingle() : Promise.resolve({ data: null }),
    doc.related_document_id ? loadDoc(doc.related_document_id).catch(() => null) : Promise.resolve(null),
  ]);
  return {
    doc,
    events,
    actions: availableActions(stateOf(doc), actor, rules),
    stampUrls,
    postStampUrls,
    drafterEmail: doc.drafter_driver_id ? (str(prof.get(doc.drafter_driver_id)?.email) ?? null) : null,
    related: rel
      ? {
          id: rel.id,
          doc_no_label: rel.doc_no_label,
          title: rel.title,
          completed_at: rel.completed_at,
          drafter_name: rel.drafter_name,
          visible: canViewDoc(rel, me, isInvolved(rel, me.driverId)),
        }
      : null,
    finalRank: rules.finalRank,
    canEdit: doc.status === "draft" && doc.drafter_driver_id === me.driverId,
    // 직인 발급 문서는 직인사용대장에서 고쳐 다시 올립니다(신청과 짝이 맞아야 함).
    canResubmit: (doc.status === "rejected" || doc.status === "withdrawn") && doc.drafter_driver_id === me.driverId && !isLinkedSubtype(doc.doc_subtype),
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
  let docNoLabel = ((data ?? {}) as { doc_no_label?: string | null }).doc_no_label ?? doc.doc_no_label;
  // 외부수신 — 완료 때 나온 번호를 '접수 26-N'으로(ERP 외부수신: 완료 시 접수번호). 번호 자체(doc_no)는 그대로.
  docNoLabel = await relabelInbound(doc.id, doc.doc_type, docNoLabel);
  // 직인 발급 문서 — 결재 결과를 직인 신청에 바로 반영(완료 = 번호 발급). 실패해도 결재는 그대로이고,
  //   직인 신청 화면을 열 때 다시 맞춥니다(seal_sync_approval 은 여러 번 불러도 같음).
  if (isSealSubtype(doc.doc_subtype)) await syncSealForDoc(doc.id).catch(() => undefined);
  // 지출결의 — 원인행위 승인 → 결의 번호, 지출 승인 → 지급명령 번호(finance_expense_sync).
  if (isExpenseSubtype(doc.doc_subtype)) {
    const { data: ex } = await supabaseAdmin
      .from("finance_expenditures")
      .select("id")
      .or(`cause_document_id.eq.${doc.id},payment_document_id.eq.${doc.id}`);
    for (const x of (ex ?? []) as { id: string }[]) await supabaseAdmin.rpc("finance_expense_sync", { p_id: x.id });
  }
  // 예산 — 수시 변경은 승인되면 바로 반영, 예산안은 결재 상태만(확정은 회계 담당이 이사회 승인일 입력 뒤).
  if (doc.doc_subtype === "budget_change") await supabaseAdmin.rpc("finance_budget_change_sync", { p_doc: doc.id });
  if (doc.doc_subtype === "budget_version") await supabaseAdmin.rpc("finance_budget_version_sync", { p_doc: doc.id });
  // 수입결의 — 승인되면 건마다 결의 번호.
  if (isRevenueSubtype(doc.doc_subtype)) await supabaseAdmin.rpc("finance_revenue_sync", { p_doc: doc.id });
  await notifyAll(plan.notify, { ...doc, doc_no_label: docNoLabel }, me, opts.comment ?? null).catch(() => undefined);
  return { ok: true, docNoLabel };
}

export async function relabelInbound(docId: string, docType: string, label: string | null): Promise<string | null> {
  if (docType !== "inbound" || !label || !label.startsWith("동래")) return label;
  const next = `접수 ${label.slice(2)}`;
  const { error } = await supabaseAdmin.from("approval_documents").update({ doc_no_label: next }).eq("id", docId);
  return error ? label : next;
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
  related_document_id?: string | null; // 관련근거(완료 문서)
  recipient_text?: string | null; // 수신(비우면 '내부결재')
  via_text?: string | null; // (경유)
  copy_attachments_from?: string | null; // 이전 문서에서 복사해 처음 저장할 때 — 그 문서의 첨부를 함께 복사
  approvers: string[]; // 결재 순서대로(drivers.id)
  cooperators: string[];
  viewers: string[];
};

const RETENTION_SET = new Set(["permanent", "10y", "5y", "1y"]);

export async function saveDraft(me: ApprovalMe, input: DraftInput): Promise<{ id: string; warn?: string } | { error: string }> {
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
  let copied: { ok: number; failed: number } | null = null;
  // 관련근거 — 내가 볼 수 있는 완료 문서만.
  let relatedId: string | null = null;
  if (isUuid(input.related_document_id) && input.related_document_id !== docId) {
    const rel = await loadDoc(input.related_document_id);
    // 재기안 문서는 원문서(반려·회수)를 이미 관련 문서로 들고 있어 그대로 둡니다.
    const { data: curRel } = docId ? await supabaseAdmin.from("approval_documents").select("related_document_id").eq("id", docId).maybeSingle() : { data: null };
    const keep = !!rel && (curRel as { related_document_id?: string | null } | null)?.related_document_id === rel.id;
    if (!rel || (!keep && (rel.status !== "approved" || !canViewDoc(rel, me, isInvolved(rel, me.driverId)))))
      return { error: "관련근거 문서를 볼 수 없거나 완료되지 않았습니다." };
    relatedId = rel.id;
  }
  const fields = {
    title,
    body: htmlToText(html),
    visibility: input.visibility === "secret" ? "secret" : "public",
    retention: input.retention,
    org_unit: input.org_unit === "G3" ? "G3" : "G1",
    business_program_id: isUuid(input.business_program_id) ? input.business_program_id : null,
    round_id: isUuid(input.round_id) ? input.round_id : null,
    related_document_id: relatedId,
    recipient_text: String(input.recipient_text ?? "").trim().slice(0, 200) || null,
    via_text: String(input.via_text ?? "").trim().slice(0, 200) || null,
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
    if (isUuid(input.copy_attachments_from)) copied = await copyAttachments(me, input.copy_attachments_from, docId);
  }
  await replaceLines(docId, me, approvers.map((x) => known.get(x)!), cooperators.map((x) => known.get(x)!));
  await replaceViewers(docId, me, viewers);
  return copied && copied.failed > 0 ? { id: docId, warn: `원문서 첨부 ${copied.failed}개는 복사하지 못했습니다.` } : { id: docId };
}

// 이전 문서 첨부를 새 문서로 복사(볼 수 있는 문서만, 저장소 안에서 파일 복사).
async function copyAttachments(me: ApprovalMe, srcId: string, docId: string): Promise<{ ok: number; failed: number }> {
  const src = await loadDoc(srcId);
  if (!src || !(src.drafter_driver_id === me.driverId || canViewDoc(src, me, isInvolved(src, me.driverId)))) return { ok: 0, failed: 0 };
  const list: Attachment[] = [];
  let failed = 0;
  for (const a of src.attachments.slice(0, ATTACH_MAX)) {
    const ext = (a.path.match(/\.([a-z0-9]{1,8})$/)?.[1] ?? "bin").toLowerCase();
    const to = `docs/${docId}/${crypto.randomUUID()}.${ext}`;
    const { error } = await supabaseAdmin.storage.from(APPROVAL_FILES_BUCKET).copy(a.path, to);
    if (error) failed++;
    else list.push({ ...a, path: to, uploaded_at: new Date().toISOString() });
  }
  if (list.length) {
    const { error } = await supabaseAdmin.from("approval_documents").update({ attachments: list }).eq("id", docId).eq("status", "draft");
    if (error) throw new Error(error.message);
  }
  return { ok: list.length, failed };
}

export async function replaceLines(docId: string, me: ApprovalMe, approvers: StaffRef[], cooperators: StaffRef[]) {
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

export async function replaceViewers(docId: string, me: ApprovalMe, ids: string[]) {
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
  if (isSealSubtype(doc.doc_subtype)) return { error: "직인 발급 문서는 직인사용대장의 신청에서 고쳐 다시 올리세요." };
  if (isExpenseSubtype(doc.doc_subtype)) return { error: "지출결의 문서는 지출결의서 화면에서 고쳐 다시 올리세요." };
  if (isBudgetSubtype(doc.doc_subtype)) return { error: "예산 문서는 예산 화면에서 고쳐 다시 올리세요." };
  if (isRevenueSubtype(doc.doc_subtype)) return { error: "수입결의 문서는 수입결의서 화면에서 고쳐 다시 올리세요." };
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
export type ListLine = Pick<
  ApprovalLine,
  "id" | "seq" | "role" | "slot_label" | "approver_name" | "approver_rank" | "status" | "acted_as" | "decided_at" | "proxy_for_name" | "post_confirmed_at" | "skip_reason"
> & { stampUrl: string | null };
export type InboxRow = {
  id: string;
  doc_type: string; // draft 내부기안 · inbound 수신공문 · outbound 발신공문

  title: string;
  subtype: DocSubtype;
  status: DocStatus;
  doc_no_label: string | null;
  drafter_name: string | null;
  date: string | null; // 기안일(상신, 없으면 작성)
  completed_at: string | null;
  electronic: boolean;
  secret: boolean;
  external: boolean; // 수신처가 있으면 외부(대외) 문서, 없으면 내부결재
  retention: string | null;
  tag: string | null; // 대결 가능 · 읽지 않음 · 후결 대기
  lines: ListLine[];
};

const ROW_COLS =
  "id, doc_type, title, doc_subtype, status, doc_no_label, drafter_name, drafter_driver_id, submitted_at, completed_at, created_at, updated_at, visibility, fiscal_year, is_electronic, recipient_text, retention, business_program_id";
const LIST_LINE_COLS = "id, target_id, seq, role, slot_label, approver_name, approver_rank, status, acted_as, decided_at, proxy_for_name, post_confirmed_at, skip_reason, stamp_path";
const LIST_MAX = 500;

// 도장 이미지 — 경로 묶음을 한 번에 짧은 서명 URL 로(같은 도장은 한 번만).
async function signStamps(paths: (string | null | undefined)[]): Promise<Map<string, string>> {
  const uniq = [...new Set(paths.filter((p): p is string => !!p))];
  if (!uniq.length) return new Map();
  const { data } = await supabaseAdmin.storage.from(HR_BUCKET).createSignedUrls(uniq, 1800);
  const out = new Map<string, string>();
  for (const x of data ?? []) if (x.path && x.signedUrl) out.set(x.path, x.signedUrl);
  return out;
}

async function withLines(raws: Raw[], tags: Map<string, string>): Promise<InboxRow[]> {
  const ids = raws.map((r) => String(r.id));
  const lineRows: Raw[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await supabaseAdmin
      .from("approval_lines")
      .select(LIST_LINE_COLS)
      .eq("target_kind", "document")
      .eq("phase", "main")
      .in("target_id", ids.slice(i, i + 150))
      .order("seq");
    if (error) throw new Error(error.message);
    lineRows.push(...((data ?? []) as Raw[]));
  }
  const stamps = await signStamps(lineRows.filter((l) => l.status === "approved").map((l) => str(l.stamp_path)));
  const byDoc = new Map<string, ListLine[]>();
  for (const l of lineRows) {
    const key = String(l.target_id);
    const path = str(l.stamp_path);
    const { target_id: _t, stamp_path: _s, ...rest } = l;
    void _t;
    void _s;
    const ll = { ...(rest as unknown as Omit<ListLine, "stampUrl">), stampUrl: l.status === "approved" && path ? (stamps.get(path) ?? null) : null };
    (byDoc.get(key) ?? byDoc.set(key, []).get(key)!).push(ll);
  }
  return raws.map((r) => ({
    id: String(r.id),
    doc_type: String(r.doc_type ?? "draft"),
    title: String(r.title ?? ""),
    subtype: normalizeSubtype(r.doc_subtype),
    status: String(r.status) as DocStatus,
    doc_no_label: str(r.doc_no_label),
    drafter_name: str(r.drafter_name),
    date: str(r.submitted_at) ?? str(r.created_at),
    completed_at: str(r.completed_at),
    electronic: r.is_electronic !== false,
    secret: r.visibility === "secret",
    external: !!String(r.recipient_text ?? "").trim(),
    retention: str(r.retention),
    tag: tags.get(String(r.id)) ?? null,
    lines: byDoc.get(String(r.id)) ?? [],
  }));
}

async function rowsByIds(ids: string[], status?: DocStatus): Promise<Raw[]> {
  const uniq = [...new Set(ids)];
  const out: Raw[] = [];
  for (let i = 0; i < uniq.length; i += 150) {
    let q = supabaseAdmin.from("approval_documents").select(ROW_COLS).in("id", uniq.slice(i, i + 150));
    if (status) q = q.eq("status", status);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as Raw[]));
  }
  return out;
}

// 내가 결재선(결재·협조·기안·대결된 원 결재자)·공람에 든 문서 id.
async function involvedIds(driverId: string): Promise<{ lines: Set<string>; viewers: Set<string> }> {
  const [l1, l2, v] = await Promise.all([
    supabaseAdmin.from("approval_lines").select("target_id").eq("target_kind", "document").eq("approver_driver_id", driverId).limit(5000),
    supabaseAdmin.from("approval_lines").select("target_id").eq("target_kind", "document").eq("proxy_for_driver_id", driverId).limit(5000),
    supabaseAdmin.from("approval_viewers").select("document_id").eq("driver_id", driverId).limit(5000),
  ]);
  for (const q of [l1, l2, v]) if (q.error) throw new Error(q.error.message);
  return {
    lines: new Set([...((l1.data ?? []) as Raw[]), ...((l2.data ?? []) as Raw[])].map((x) => String(x.target_id))),
    viewers: new Set(((v.data ?? []) as Raw[]).map((x) => String(x.document_id))),
  };
}

const byNewest = (a: Raw, b: Raw) =>
  String(b.submitted_at ?? b.created_at ?? "").localeCompare(String(a.submitted_at ?? a.created_at ?? ""));

export type InboxFilters = { year?: number; q?: string };

// 결재함 한 갈래의 목록(최근 것부터). 연도는 all·mine·rejected·done 에만, 검색(제목·번호·기안자)은 모든 갈래에.
export async function loadInbox(me: ApprovalMe, tab: InboxKey, f: InboxFilters = {}): Promise<InboxRow[]> {
  const tags = new Map<string, string>();
  let raws: Raw[] = [];
  const year = f.year && YEAR_FILTERED_TABS.has(tab) ? f.year : undefined;

  if (tab === "turn" || tab === "cooperate" || tab === "viewer" || tab === "postConfirm") {
    const refs = await myInboxRefs(me.driverId);
    if (tab === "turn") {
      raws = await rowsByIds([...refs.turn, ...refs.proxy], "pending");
      const mine = new Set(refs.turn);
      for (const r of raws) if (!mine.has(String(r.id))) tags.set(String(r.id), "대결 가능");
    } else if (tab === "cooperate") {
      raws = await rowsByIds(refs.cooperate, "pending");
    } else if (tab === "viewer") {
      raws = await rowsByIds(refs.viewers.map((v) => v.document_id), "approved");
      for (const v of refs.viewers) if (!v.read_at) tags.set(v.document_id, "읽지 않음");
    } else {
      raws = await rowsByIds(refs.post);
      for (const r of raws) tags.set(String(r.id), "후결 대기");
    }
  } else if (tab === "mine" || tab === "rejected") {
    let q = supabaseAdmin.from("approval_documents").select(ROW_COLS).eq("drafter_driver_id", me.driverId);
    if (tab === "rejected") q = q.eq("status", "rejected");
    if (year) q = q.eq("fiscal_year", year);
    const { data, error } = await q.order("updated_at", { ascending: false }).limit(LIST_MAX);
    if (error) throw new Error(error.message);
    raws = (data ?? []) as Raw[];
  } else {
    // all · done — 내가 기안했거나 결재선·공람에 든 문서 + (all 이면) 공개 완료 문서. 관장은 임시저장 말고 전부.
    const inv = await involvedIds(me.driverId);
    const ids = [...new Set([...inv.lines, ...(tab === "all" ? inv.viewers : [])])];
    const [own, linked, open] = await Promise.all([
      (async () => {
        let q = supabaseAdmin.from("approval_documents").select(ROW_COLS).eq("drafter_driver_id", me.driverId);
        if (tab === "done") q = q.eq("status", "approved");
        if (year) q = q.eq("fiscal_year", year);
        const { data, error } = await q.limit(LIST_MAX);
        if (error) throw new Error(error.message);
        return (data ?? []) as Raw[];
      })(),
      rowsByIds(ids, tab === "done" ? "approved" : undefined),
      (async () => {
        if (tab !== "all") return [] as Raw[];
        let q = supabaseAdmin.from("approval_documents").select(ROW_COLS);
        q = me.isDirector ? q.neq("status", "draft") : q.eq("status", "approved").eq("visibility", "public");
        if (year) q = q.eq("fiscal_year", year);
        const { data, error } = await q.order("updated_at", { ascending: false }).limit(LIST_MAX);
        if (error) throw new Error(error.message);
        return (data ?? []) as Raw[];
      })(),
    ]);
    const seen = new Map<string, Raw>();
    for (const r of [...own, ...linked, ...open]) {
      // 남의 임시저장은 결재선에 들어 있어도 안 보임.
      if (r.status === "draft" && r.drafter_driver_id !== me.driverId) continue;
      if (year && Number(r.fiscal_year) !== year) continue;
      seen.set(String(r.id), r);
    }
    raws = [...seen.values()];
  }

  const q = (f.q ?? "").trim().toLowerCase();
  if (q) raws = raws.filter((r) => [r.title, r.doc_no_label, r.drafter_name].some((v) => String(v ?? "").toLowerCase().includes(q)));
  raws.sort(byNewest);
  return withLines(raws.slice(0, LIST_MAX), tags);
}

// 관련근거 고르기 — 내가 볼 수 있는 완료 문서를 제목·번호로 찾기(최근 것부터 20건).
export type RelatedPick = { id: string; doc_no_label: string | null; title: string; completed_at: string | null; drafter_name: string | null };
export async function searchRelatedDocs(me: ApprovalMe, text: string): Promise<RelatedPick[]> {
  const rows = await loadInbox(me, "all", { q: text });
  return rows
    .filter((r) => r.status === "approved")
    .slice(0, 20)
    .map((r) => ({ id: r.id, doc_no_label: r.doc_no_label, title: r.title, completed_at: r.completed_at, drafter_name: r.drafter_name }));
}

// ---------------------------------------------------------------------
// 관리(관장) — 위임전결 표 · 부재(대결) · 결재선 틀
// ---------------------------------------------------------------------
export type DelegationRule = { id: string; org_unit: string; doc_type: string; doc_subtype: string; final_rank: string; note: string | null; is_active: boolean };
export type AbsenceRow = { id: string; absent_driver_id: string; delegate_driver_id: string; start_at: string; end_at: string; reason: string | null; absent_name: string; delegate_name: string; active: boolean };
export type LineTemplate = { id: string; name: string; org_unit: string | null; steps: { role: "approve" | "cooperate"; driver_id: string }[]; is_active: boolean };

export async function loadAdminData() {
  const [rules, abs, tpl] = await Promise.all([
    supabaseAdmin.from("approval_delegation_rules").select("id, org_unit, doc_type, doc_subtype, final_rank, note, is_active").order("org_unit").order("doc_subtype"),
    supabaseAdmin.from("approval_absences").select("id, absent_driver_id, delegate_driver_id, start_at, end_at, reason").order("start_at", { ascending: false }).limit(50),
    supabaseAdmin.from("approval_line_templates").select("id, name, org_unit, steps, is_active").eq("target_kind", "document").order("sort_order").order("name"),
  ]);
  for (const q of [rules, abs, tpl]) if (q.error) throw new Error(q.error.message);
  const absRows = (abs.data ?? []) as Omit<AbsenceRow, "absent_name" | "delegate_name" | "active">[];
  const now = Date.now();
  const names = await driverNames(absRows.flatMap((a) => [a.absent_driver_id, a.delegate_driver_id]));
  return {
    rules: (rules.data ?? []) as DelegationRule[],
    absences: absRows.map((a) => ({
      ...a,
      absent_name: names.get(a.absent_driver_id) ?? "?",
      delegate_name: names.get(a.delegate_driver_id) ?? "?",
      active: Date.parse(a.start_at) <= now && now < Date.parse(a.end_at),
    })),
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

// 결재함 탭 배지 — 메뉴 배지·첫 화면 확인할 일과 같은 숫자(lib/approvalCounts, 요청마다 한 번).
export async function loadInboxCounts(me: ApprovalMe): Promise<ApprovalCounts> {
  return loadApprovalCounts(me.driverId);
}

// ---------------------------------------------------------------------
// 작성 시작 — 이전 문서로 · 지난달 문서 이어 쓰기
// ---------------------------------------------------------------------
export type SourcePick = {
  id: string;
  title: string;
  doc_no_label: string | null;
  status: DocStatus;
  date: string | null; // 상신(없으면 작성)
  completed_at: string | null;
  drafter_name: string | null;
  program_name: string | null;
  mine: boolean;
};

async function programNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  if (!uniq.length) return new Map();
  const { data } = await supabaseAdmin.from("business_programs").select("id, name").in("id", uniq);
  return new Map(((data ?? []) as Raw[]).map((r) => [String(r.id), String(r.name ?? "")]));
}

function toSource(r: Raw, me: ApprovalMe, names: Map<string, string>): SourcePick {
  return {
    id: String(r.id),
    title: String(r.title ?? ""),
    doc_no_label: str(r.doc_no_label),
    status: String(r.status) as DocStatus,
    date: str(r.submitted_at) ?? str(r.created_at),
    completed_at: str(r.completed_at),
    drafter_name: str(r.drafter_name),
    program_name: r.business_program_id ? (names.get(String(r.business_program_id)) ?? null) : null,
    mine: r.drafter_driver_id === me.driverId,
  };
}

async function ownRows(me: ApprovalMe, limit = 300): Promise<Raw[]> {
  const { data, error } = await supabaseAdmin
    .from("approval_documents")
    .select(ROW_COLS)
    .eq("drafter_driver_id", me.driverId)
    .neq("status", "canceled")
    .order("updated_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []) as Raw[];
}

// 이전 문서로 — 내 문서(임시저장 포함) + 내가 볼 수 있는 완료 문서. 제목·번호·사업으로 찾기(최근 30건).
export async function listCopySources(me: ApprovalMe, text: string): Promise<SourcePick[]> {
  const inv = await involvedIds(me.driverId);
  const [own, linked, open] = await Promise.all([
    ownRows(me),
    rowsByIds([...inv.lines, ...inv.viewers], "approved"),
    (async () => {
      let q = supabaseAdmin.from("approval_documents").select(ROW_COLS).eq("status", "approved");
      if (!me.isDirector) q = q.eq("visibility", "public");
      const { data, error } = await q.order("completed_at", { ascending: false }).limit(300);
      if (error) throw new Error(error.message);
      return (data ?? []) as Raw[];
    })(),
  ]);
  const seen = new Map<string, Raw>();
  for (const r of [...own, ...linked, ...open]) seen.set(String(r.id), r);
  const rows = [...seen.values()];
  const names = await programNames(rows.map((r) => str(r.business_program_id)));
  const q = text.trim().toLowerCase();
  return rows
    .map((r) => toSource(r, me, names))
    .filter((s) => !q || [s.title, s.doc_no_label, s.program_name].some((v) => String(v ?? "").toLowerCase().includes(q)))
    .sort((a, b) => Number(b.mine) - Number(a.mine) || String(b.date ?? "").localeCompare(String(a.date ?? "")))
    .slice(0, 30);
}

// 지난달 문서 이어 쓰기 추천 — 지난달(한국 시간)에 내가 올린 문서 중, 이번 달에 같은 제목(달 넘김 뒤)이 아직 없는 것.
//   'N월'이 든 제목 → 관련 사업이 있는 것 → 최근 것 순으로 3건.
export async function suggestContinue(me: ApprovalMe): Promise<(SourcePick & { rolledTitle: string })[]> {
  const today = kstTodayYmd();
  const cur = { y: Number(today.slice(0, 4)), m: Number(today.slice(5, 7)) };
  const last = prevYm(cur);
  const rows = await ownRows(me);
  const ymOf = (r: Raw) => kstYm(str(r.submitted_at) ?? str(r.created_at));
  const thisMonth = new Set(
    rows.filter((r) => { const k = ymOf(r); return k && k.y === cur.y && k.m === cur.m; }).map((r) => squashTitle(String(r.title ?? ""))),
  );
  const cands = rows.filter((r) => {
    if (r.status !== "pending" && r.status !== "approved") return false;
    const k = ymOf(r);
    return !!k && k.y === last.y && k.m === last.m;
  });
  const names = await programNames(cands.map((r) => str(r.business_program_id)));
  const monthRe = new RegExp(`(?<![\\d.])${last.m}\\s*월`);
  return cands
    .map((r) => ({ ...toSource(r, me, names), rolledTitle: rollMonth(String(r.title ?? ""), last).text }))
    .filter((s) => !thisMonth.has(squashTitle(s.rolledTitle)))
    .sort(
      (a, b) =>
        Number(monthRe.test(b.title)) - Number(monthRe.test(a.title)) ||
        Number(!!b.program_name) - Number(!!a.program_name) ||
        String(b.date ?? "").localeCompare(String(a.date ?? "")),
    )
    .slice(0, 3);
}

// 고른 문서를 작성 화면에 옮길 내용 — 제목·본문·결재선·협조·공람·관련 사업(첨부는 저장 때 선택 복사).
export type CopySource = {
  id: string;
  title: string;
  html: string;
  retention: Retention | null;
  visibility: "public" | "secret";
  org_unit: OrgUnit;
  business_program_id: string | null;
  program_name: string | null;
  approvers: string[];
  cooperators: string[];
  viewers: string[];
  attachmentCount: number;
  baseIso: string; // 달 넘김 기준(상신, 없으면 작성)
  related: RelatedPick | null; // 완료 문서면 관련근거로 쓸 수 있음
};

export async function loadCopySource(me: ApprovalMe, id: string): Promise<CopySource | null> {
  const doc = await loadDoc(id);
  if (!doc) return null;
  if (!(doc.drafter_driver_id === me.driverId || canViewDoc(doc, me, isInvolved(doc, me.driverId)))) return null;
  const staff = new Set((await listStaff()).map((s) => s.id));
  const who = (role: string) =>
    doc.lines
      .filter((l) => l.role === role)
      .map((l) => (l.acted_as === "proxy" ? l.proxy_for_driver_id : l.approver_driver_id))
      .filter((x): x is string => !!x && staff.has(x) && x !== me.driverId);
  const names = await programNames([doc.business_program_id]);
  return {
    id: doc.id,
    title: doc.title,
    html: doc.html,
    retention: doc.retention,
    visibility: doc.visibility,
    org_unit: doc.org_unit,
    business_program_id: doc.business_program_id,
    program_name: doc.business_program_id ? (names.get(doc.business_program_id) ?? null) : null,
    approvers: who("approve"),
    cooperators: who("cooperate"),
    viewers: doc.viewers.map((v) => v.driver_id).filter((x) => staff.has(x) && x !== me.driverId),
    attachmentCount: doc.attachments.length,
    baseIso: doc.submitted_at ?? doc.created_at,
    related:
      doc.status === "approved"
        ? { id: doc.id, doc_no_label: doc.doc_no_label, title: doc.title, completed_at: doc.completed_at, drafter_name: doc.drafter_name }
        : null,
  };
}

// 시행문 바닥줄의 기안자 이메일(작성 미리보기).
export async function loadDriverEmail(driverId: string): Promise<string | null> {
  const { data } = await supabaseAdmin.from("employee_profiles").select("email").eq("driver_id", driverId).maybeSingle();
  return str((data as Raw | null)?.email)?.trim() || null;
}

// ---------------------------------------------------------------------
// 다른 기능이 만드는 결재 문서(직인 발급 등) — 만들고 바로 상신
// ---------------------------------------------------------------------
export async function syncSealForDoc(docId: string): Promise<void> {
  const { data } = await supabaseAdmin.from("seal_requests").select("id").eq("approval_document_id", docId);
  for (const r of (data ?? []) as { id: string }[]) {
    const { error } = await supabaseAdmin.rpc("seal_sync_approval", { p_request_id: r.id });
    if (error) throw new Error(error.message);
  }
}

export type LinkedDocInput = {
  title: string;
  html: string;
  subtype: DocSubtype;
  org_unit: OrgUnit;
  retention: Retention;
  meta: Record<string, unknown>;
  approvers?: string[]; // 비우면 자동 제안(팀장 → 부장 → 관장, 전결은 엔진이 처리)
};

export async function createAndSubmitLinkedDoc(me: ApprovalMe, input: LinkedDocInput): Promise<{ id: string } | { error: string }> {
  const html = cleanHtml(input.html);
  const staff = await listStaff();
  const known = new Map(staff.map((s) => [s.id, s]));
  let approverIds = (input.approvers ?? []).filter((x) => isUuid(x) && x !== me.driverId && known.has(x));
  if (!approverIds.length) {
    const d = await composeDefaults(me, null);
    approverIds = d.approvers.filter((x) => !!x && x !== me.driverId && known.has(x));
  }
  if (!approverIds.length) return { error: "결재선을 정하지 못했습니다(소속 팀장·부장을 찾지 못함). 관리자에게 직급·부서 등록을 확인해 주세요." };
  const { data, error } = await supabaseAdmin
    .from("approval_documents")
    .insert({
      fiscal_year: Number(kstTodayYmd().slice(0, 4)),
      doc_type: "draft",
      doc_subtype: input.subtype,
      org_unit: input.org_unit,
      retention: input.retention,
      visibility: "public",
      title: input.title.trim().slice(0, 200),
      body: htmlToText(html),
      body_fields: { html },
      status: "draft",
      drafter_driver_id: me.driverId,
      drafter_name: me.name,
      drafter_department: me.department,
      meta: input.meta,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  const id = String((data as { id: string }).id);
  await supabaseAdmin.from("approval_events").insert({ document_id: id, action: "create", actor_driver_id: me.driverId, actor_name: me.name });
  await replaceLines(id, me, approverIds.map((x) => known.get(x)!), []);
  const r = await runApprovalAction(me, id, "submit");
  if (!r.ok) {
    await deleteDraft(me, id).catch(() => null);
    return { error: r.message };
  }
  return { id };
}
