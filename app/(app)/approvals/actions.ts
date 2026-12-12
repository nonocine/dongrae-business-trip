"use server";

// 전자결재(결재·문서 문) 서버 액션 — 로그인한 재직 직원만. 오류는 throw 하지 않고 { ok:false }.
//   결재 판단은 lib/approval(순수), 반영은 lib/approvalServer.runApprovalAction(DB 함수 한 묶음).
import { revalidatePath } from "next/cache";
import type { ActionKind } from "@/lib/approval";
import {
  addAbsence,
  attachmentUrl,
  deleteDraft,
  deleteTemplate,
  finishAttachment,
  loadRoundOptions,
  removeAbsence,
  removeAttachment,
  resolveApprovalMe,
  resubmitCopy,
  runApprovalAction,
  saveDraft,
  saveRule,
  saveTemplate,
  searchRelatedDocs,
  signAttachmentUpload,
  listCopySources,
  loadCopySource,
  type CopySource,
  type RelatedPick,
  type DraftInput,
  type SourcePick,
} from "@/lib/approvalServer";
import { bumpTemplateUse, deleteDocTemplate, saveDocTemplate, type TemplateInput } from "@/lib/approvalDocTemplates";

type Fail = { ok: false; message: string };
type Result<T = object> = ({ ok: true } & T) | Fail;
const fail = (e: unknown, fallback: string): Fail => ({ ok: false, message: e instanceof Error ? e.message : fallback });
const NO_ME: Fail = { ok: false, message: "재직 중인 직원만 할 수 있습니다." };
const ACTIONS = new Set<ActionKind>(["submit", "approve", "final", "proxy", "reject", "cooperate", "withdraw", "post_confirm"]);

function refresh(id?: string) {
  revalidatePath("/approvals");
  if (id) revalidatePath(`/approvals/${id}`);
  revalidatePath("/", "layout"); // 문 배지·첫 화면 확인할 일
}

export async function saveApprovalDraft(input: DraftInput): Promise<Result<{ id: string; warn: string | null }>> {
  try {
    const me = await resolveApprovalMe();
    if (!me) return NO_ME;
    const r = await saveDraft(me, input);
    if ("error" in r) return { ok: false, message: r.error };
    refresh(r.id);
    return { ok: true, id: r.id, warn: r.warn ?? null };
  } catch (e) {
    return fail(e, "저장하지 못했습니다.");
  }
}

// 저장 후 바로 상신.
export async function submitApprovalDraft(input: DraftInput): Promise<Result<{ id: string }>> {
  try {
    const me = await resolveApprovalMe();
    if (!me) return NO_ME;
    const r = await saveDraft(me, input);
    if ("error" in r) return { ok: false, message: r.error };
    const a = await runApprovalAction(me, r.id, "submit");
    refresh(r.id);
    if (!a.ok) return { ok: false, message: `임시저장은 했지만 상신하지 못했습니다: ${a.message}` };
    return { ok: true, id: r.id };
  } catch (e) {
    return fail(e, "상신하지 못했습니다.");
  }
}

export async function actOnApproval(docId: string, action: string, comment?: string | null): Promise<Result<{ docNoLabel: string | null }>> {
  try {
    const me = await resolveApprovalMe();
    if (!me) return NO_ME;
    if (!ACTIONS.has(action as ActionKind)) return { ok: false, message: "알 수 없는 동작입니다." };
    const r = await runApprovalAction(me, String(docId), action as ActionKind, { comment: comment ?? null });
    refresh(String(docId));
    return r.ok ? { ok: true, docNoLabel: r.docNoLabel } : r;
  } catch (e) {
    return fail(e, "처리하지 못했습니다.");
  }
}

export async function deleteApprovalDraft(docId: string): Promise<Result> {
  try {
    const me = await resolveApprovalMe();
    if (!me) return NO_ME;
    const msg = await deleteDraft(me, String(docId));
    refresh();
    return msg ? { ok: false, message: msg } : { ok: true };
  } catch (e) {
    return fail(e, "지우지 못했습니다.");
  }
}

export async function resubmitApproval(docId: string): Promise<Result<{ id: string }>> {
  try {
    const me = await resolveApprovalMe();
    if (!me) return NO_ME;
    const r = await resubmitCopy(me, String(docId));
    if ("error" in r) return { ok: false, message: r.error };
    refresh(r.id);
    return { ok: true, id: r.id };
  } catch (e) {
    return fail(e, "재기안 문서를 만들지 못했습니다.");
  }
}

// 첨부 — 서명 URL 받기 → 브라우저가 Storage 로 직접 올림 → 마무리.
export async function prepareAttachment(docId: string, name: string): Promise<Result<{ path: string; token: string }>> {
  try {
    const me = await resolveApprovalMe();
    if (!me) return NO_ME;
    const r = await signAttachmentUpload(me, String(docId), String(name));
    return "error" in r ? { ok: false, message: r.error } : { ok: true, ...r };
  } catch (e) {
    return fail(e, "첨부를 준비하지 못했습니다.");
  }
}
export async function confirmAttachment(docId: string, file: { path: string; name: string; size: number; mime: string | null }): Promise<Result> {
  try {
    const me = await resolveApprovalMe();
    if (!me) return NO_ME;
    const msg = await finishAttachment(me, String(docId), file);
    return msg ? { ok: false, message: msg } : { ok: true };
  } catch (e) {
    return fail(e, "첨부를 저장하지 못했습니다.");
  }
}
export async function dropAttachment(docId: string, path: string): Promise<Result> {
  try {
    const me = await resolveApprovalMe();
    if (!me) return NO_ME;
    const msg = await removeAttachment(me, String(docId), String(path));
    return msg ? { ok: false, message: msg } : { ok: true };
  } catch (e) {
    return fail(e, "첨부를 빼지 못했습니다.");
  }
}
export async function openAttachment(docId: string, path: string): Promise<Result<{ url: string }>> {
  try {
    const me = await resolveApprovalMe();
    if (!me) return NO_ME;
    const url = await attachmentUrl(me, String(docId), String(path));
    return url ? { ok: true, url } : { ok: false, message: "첨부를 열 수 없습니다." };
  } catch (e) {
    return fail(e, "첨부를 열지 못했습니다.");
  }
}

// 관련근거 고르기 — 내가 볼 수 있는 완료 문서(제목·번호·기안자 검색).
export async function findRelatedDocs(text: string): Promise<Result<{ docs: RelatedPick[] }>> {
  try {
    const me = await resolveApprovalMe();
    if (!me) return NO_ME;
    return { ok: true, docs: await searchRelatedDocs(me, String(text ?? "").slice(0, 60)) };
  } catch (e) {
    return fail(e, "문서를 찾지 못했습니다.");
  }
}

export async function getRoundOptions(programId: string): Promise<Result<{ rounds: { id: string; label: string }[] }>> {
  try {
    const me = await resolveApprovalMe();
    if (!me) return NO_ME;
    return { ok: true, rounds: await loadRoundOptions(String(programId)) };
  } catch (e) {
    return fail(e, "회차를 불러오지 못했습니다.");
  }
}

// ---------------- 관리(직급 관장 — 메뉴·화면 가드와 같은 판정) ----------------
async function requireDirector() {
  const me = await resolveApprovalMe();
  if (!me || !me.isDirector) return null;
  return me;
}
const NO_DIRECTOR: Fail = { ok: false, message: "관장(직급)만 할 수 있습니다." };

export async function updateDelegationRule(id: string, finalRank: string, isActive: boolean): Promise<Result> {
  try {
    const me = await requireDirector();
    if (!me) return NO_DIRECTOR;
    const msg = await saveRule(me, String(id), String(finalRank), !!isActive);
    revalidatePath("/approvals/admin");
    return msg ? { ok: false, message: msg } : { ok: true };
  } catch (e) {
    return fail(e, "저장하지 못했습니다.");
  }
}
export async function createAbsence(input: { absent: string; delegate: string; start: string; end: string; reason: string }): Promise<Result> {
  try {
    const me = await requireDirector();
    if (!me) return NO_DIRECTOR;
    const msg = await addAbsence(me, input);
    refresh();
    revalidatePath("/approvals/admin");
    return msg ? { ok: false, message: msg } : { ok: true };
  } catch (e) {
    return fail(e, "등록하지 못했습니다.");
  }
}
export async function deleteAbsence(id: string): Promise<Result> {
  try {
    const me = await requireDirector();
    if (!me) return NO_DIRECTOR;
    const msg = await removeAbsence(me, String(id));
    refresh();
    revalidatePath("/approvals/admin");
    return msg ? { ok: false, message: msg } : { ok: true };
  } catch (e) {
    return fail(e, "지우지 못했습니다.");
  }
}
export async function upsertLineTemplate(input: { id?: string | null; name: string; org_unit: string | null; steps: { role: string; driver_id: string }[]; is_active: boolean }): Promise<Result> {
  try {
    const me = await requireDirector();
    if (!me) return NO_DIRECTOR;
    const msg = await saveTemplate(me, input);
    revalidatePath("/approvals/admin");
    return msg ? { ok: false, message: msg } : { ok: true };
  } catch (e) {
    return fail(e, "저장하지 못했습니다.");
  }
}
export async function removeLineTemplate(id: string): Promise<Result> {
  try {
    const me = await requireDirector();
    if (!me) return NO_DIRECTOR;
    const msg = await deleteTemplate(me, String(id));
    revalidatePath("/approvals/admin");
    return msg ? { ok: false, message: msg } : { ok: true };
  } catch (e) {
    return fail(e, "지우지 못했습니다.");
  }
}

// ---------------- 작성 시작(양식 · 이전 문서) ----------------
export async function pickDocTemplate(id: string): Promise<Result> {
  try {
    const me = await resolveApprovalMe();
    if (!me) return NO_ME;
    await bumpTemplateUse(me, String(id));
    return { ok: true };
  } catch (e) {
    return fail(e, "양식을 고르지 못했습니다.");
  }
}

export async function findCopySources(text: string): Promise<Result<{ docs: SourcePick[] }>> {
  try {
    const me = await resolveApprovalMe();
    if (!me) return NO_ME;
    return { ok: true, docs: await listCopySources(me, String(text ?? "").slice(0, 60)) };
  } catch (e) {
    return fail(e, "문서를 찾지 못했습니다.");
  }
}

export async function getCopySource(id: string): Promise<Result<{ source: CopySource }>> {
  try {
    const me = await resolveApprovalMe();
    if (!me) return NO_ME;
    const source = await loadCopySource(me, String(id));
    return source ? { ok: true, source } : { ok: false, message: "문서를 볼 수 없습니다." };
  } catch (e) {
    return fail(e, "문서를 불러오지 못했습니다.");
  }
}

// 내 양식으로 저장(누구나) · 공용 양식 저장·편집(관장 — saveDocTemplate 안에서 직급 확인).
export async function saveDocTemplateAction(input: TemplateInput): Promise<Result<{ id: string }>> {
  try {
    const me = await resolveApprovalMe();
    if (!me) return NO_ME;
    const r = await saveDocTemplate(me, input);
    if ("error" in r) return { ok: false, message: r.error };
    revalidatePath("/approvals/new");
    revalidatePath("/approvals/templates");
    return { ok: true, id: r.id };
  } catch (e) {
    return fail(e, "양식을 저장하지 못했습니다.");
  }
}

export async function removeDocTemplate(id: string): Promise<Result> {
  try {
    const me = await resolveApprovalMe();
    if (!me) return NO_ME;
    const msg = await deleteDocTemplate(me, String(id));
    revalidatePath("/approvals/new");
    revalidatePath("/approvals/templates");
    return msg ? { ok: false, message: msg } : { ok: true };
  } catch (e) {
    return fail(e, "양식을 지우지 못했습니다.");
  }
}
