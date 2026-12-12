// 전자결재 문서 양식(approval_doc_templates) — 서버 전용.
//   공용 양식: owner_driver_id = null, is_shared = true — 관장(직급)만 만들고 고침.
//   내 양식  : owner_driver_id = 나, is_shared = false — 본인만 보고 고치고 지움.
//   자리표시 {{연도}} {{월}} {{사업명}} {{관련근거}} {{품목}} 는 글자 그대로 저장(채우기는 작성 화면).
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { cleanHtml, isUuid, type ApprovalMe } from "@/lib/approvalServer";
import type { Retention } from "@/lib/approval";

export type DocTemplate = {
  id: string;
  name: string;
  category: string;
  title_pattern: string;
  body_html: string;
  retention: Retention | null;
  owner_driver_id: string | null;
  is_shared: boolean;
  use_count: number;
  sort_order: number;
  is_active: boolean;
};

const COLS = "id, name, category, title_pattern, body_html, retention, owner_driver_id, is_shared, use_count, sort_order, is_active";
const RETENTION_SET = new Set(["permanent", "10y", "5y", "1y"]);
type Raw = Record<string, unknown>;

function toTemplate(r: Raw): DocTemplate {
  return {
    id: String(r.id),
    name: String(r.name ?? ""),
    category: String(r.category ?? "일반") || "일반",
    title_pattern: String(r.title_pattern ?? ""),
    body_html: String(r.body_html ?? ""),
    retention: RETENTION_SET.has(String(r.retention)) ? (String(r.retention) as Retention) : null,
    owner_driver_id: r.owner_driver_id == null ? null : String(r.owner_driver_id),
    is_shared: r.is_shared === true,
    use_count: Number(r.use_count) || 0,
    sort_order: Number(r.sort_order) || 0,
    is_active: r.is_active !== false,
  };
}

// 작성 화면용 — 쓸 수 있는 공용 양식 + 내 양식. 카테고리 안에서는 많이 쓴 순.
export async function loadDocTemplatesFor(me: ApprovalMe): Promise<DocTemplate[]> {
  const [shared, mine] = await Promise.all([
    supabaseAdmin.from("approval_doc_templates").select(COLS).eq("is_active", true).is("owner_driver_id", null).eq("is_shared", true),
    supabaseAdmin.from("approval_doc_templates").select(COLS).eq("is_active", true).eq("owner_driver_id", me.driverId),
  ]);
  if (shared.error) throw new Error(shared.error.message);
  if (mine.error) throw new Error(mine.error.message);
  return sortTemplates([...((shared.data ?? []) as Raw[]), ...((mine.data ?? []) as Raw[])].map(toTemplate));
}

export function sortTemplates(list: DocTemplate[]): DocTemplate[] {
  return [...list].sort(
    (a, b) => a.category.localeCompare(b.category, "ko") || b.use_count - a.use_count || a.sort_order - b.sort_order || a.name.localeCompare(b.name, "ko"),
  );
}

// 관장 편집 화면용 — 공용 양식 전부(쓰지 않음 포함).
export async function loadSharedTemplates(): Promise<DocTemplate[]> {
  const { data, error } = await supabaseAdmin.from("approval_doc_templates").select(COLS).is("owner_driver_id", null).order("sort_order").order("name");
  if (error) throw new Error(error.message);
  return ((data ?? []) as Raw[]).map(toTemplate);
}

async function loadOne(id: string): Promise<DocTemplate | null> {
  if (!isUuid(id)) return null;
  const { data } = await supabaseAdmin.from("approval_doc_templates").select(COLS).eq("id", id).maybeSingle();
  return data ? toTemplate(data as Raw) : null;
}

const canUse = (t: DocTemplate, me: ApprovalMe) => t.is_active && (t.owner_driver_id === me.driverId || (t.owner_driver_id === null && t.is_shared));
const canEdit = (t: DocTemplate, me: ApprovalMe) => (t.owner_driver_id === null ? me.isDirector : t.owner_driver_id === me.driverId);

// 양식을 골랐을 때 — 쓴 횟수 +1.
export async function bumpTemplateUse(me: ApprovalMe, id: string): Promise<void> {
  const t = await loadOne(id);
  if (!t || !canUse(t, me)) return;
  await supabaseAdmin.from("approval_doc_templates").update({ use_count: t.use_count + 1 }).eq("id", t.id);
}

export type TemplateInput = {
  id?: string | null;
  name: string;
  category: string;
  title_pattern: string;
  body_html: string;
  retention: string | null;
  shared: boolean; // true = 공용(관장만), false = 내 양식
  sort_order?: number;
  is_active?: boolean;
};

export async function saveDocTemplate(me: ApprovalMe, input: TemplateInput): Promise<{ id: string } | { error: string }> {
  const name = String(input.name ?? "").trim().slice(0, 60);
  if (!name) return { error: "양식 이름을 입력하세요." };
  const shared = !!input.shared;
  if (shared && !me.isDirector) return { error: "공용 양식은 관장(직급)만 저장할 수 있습니다." };
  const row = {
    name,
    category: String(input.category ?? "").trim().slice(0, 20) || "일반",
    title_pattern: String(input.title_pattern ?? "").trim().slice(0, 200),
    body_html: cleanHtml(String(input.body_html ?? "")),
    retention: RETENTION_SET.has(String(input.retention)) ? String(input.retention) : null,
    owner_driver_id: shared ? null : me.driverId,
    is_shared: shared,
    sort_order: Number.isFinite(Number(input.sort_order)) ? Math.trunc(Number(input.sort_order)) : 100,
    is_active: input.is_active !== false,
    updated_at: new Date().toISOString(),
  };
  if (input.id) {
    const cur = await loadOne(String(input.id));
    if (!cur) return { error: "양식을 찾을 수 없습니다." };
    if (!canEdit(cur, me) || (cur.owner_driver_id === null) !== shared) return { error: "이 양식을 고칠 수 없습니다." };
    const { error } = await supabaseAdmin.from("approval_doc_templates").update(row).eq("id", cur.id);
    if (error) throw new Error(error.message);
    return { id: cur.id };
  }
  const { data, error } = await supabaseAdmin
    .from("approval_doc_templates")
    .insert({ ...row, created_by: me.name })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return { id: String((data as { id: string }).id) };
}

export async function deleteDocTemplate(me: ApprovalMe, id: string): Promise<string | null> {
  const t = await loadOne(String(id));
  if (!t) return "양식을 찾을 수 없습니다.";
  if (!canEdit(t, me)) return "이 양식을 지울 수 없습니다.";
  const { error } = await supabaseAdmin.from("approval_doc_templates").delete().eq("id", t.id);
  if (error) throw new Error(error.message);
  return null;
}
