"use server";

// 사업 > 연도별 사업(1단계) 서버 액션.
//   권한(2026-12-10 사업실적 프로그램 관리 결정과 같음, lib/businessProgramAccess):
//     · 조회·등록·수정 — 재직 직원 누구나(resolveBusinessProgramEditor).
//     · 삭제·사용 중지·연도 복사·재원(보조사업) 추가·수정·삭제 —
//       canManageBusinessPrograms(관장·부장 등 M0 · master · business_admin 직무).
//   오류는 throw 하지 않고 { ok:false } 로 돌려줍니다.
import { revalidatePath } from "next/cache";
import { resolveBusinessProgramEditor } from "@/lib/businessProgramAccess";
import { insertProgramRow } from "@/lib/businessProgramAdmin";
import { loadProgramRow, writeProgramAudit } from "@/lib/businessProgramAudit";
import {
  createGoalRow,
  createProgramYearRow,
  createSubsidyRow,
  deleteGoalRow,
  deleteProgramYearRow,
  deleteSubsidyRow,
  goalLegacyCategory,
  previewYearCopy,
  runYearCopy,
  updateGoalRow,
  updateProgramYearRow,
  updateSubsidyRow,
  type CopyPreview,
  type GoalInput,
  type ProgramYearInput,
  type SubsidyInput,
} from "@/lib/businessYearData";

type Fail = { ok: false; message: string };
type Result<T = object> = ({ ok: true } & T) | Fail;

const PATH = "/business-years";

function fail(e: unknown, fallback: string): Fail {
  return { ok: false, message: e instanceof Error ? e.message : fallback };
}

async function requireEditor() {
  const actor = await resolveBusinessProgramEditor();
  if (!actor) throw new Error("재직 중인 직원만 연도별 사업을 조회·등록·수정할 수 있습니다.");
  return actor;
}

async function requireManager() {
  const actor = await requireEditor();
  // actor.canManage = canManageBusinessPrograms() 결과(resolveBusinessProgramEditor 가 채움).
  if (!actor.canManage)
    throw new Error("관장·부장·사업 관리 담당만 할 수 있습니다.");
  return actor;
}

function validYear(y: unknown): number {
  const n = Number(y);
  if (!Number.isInteger(n) || n < 2000 || n > 2100) throw new Error("연도가 올바르지 않습니다.");
  return n;
}

// ---------------- 연도별 사업 ----------------
// programId 가 있으면 기존 사업, 없으면 newName 으로 business_programs 에 새 행을 만든 뒤 연결합니다.
export async function addProgramYear(
  year: number,
  pick: { programId: string | null; newName: string | null },
  input: ProgramYearInput,
): Promise<Result<{ id: string }>> {
  try {
    const actor = await requireEditor();
    const y = validYear(year);
    let programId = pick.programId?.trim() || null;
    if (!programId) {
      const name = (pick.newName ?? "").trim();
      if (!name) return { ok: false, message: "기존 사업을 고르거나 새 사업 이름을 입력하세요." };
      if (!input.goal_id) return { ok: false, message: "새 사업은 분류를 먼저 골라야 합니다." };
      const cat = await goalLegacyCategory(input.goal_id, y);
      if ("error" in cat) return { ok: false, message: cat.error };
      const res = await insertProgramRow({ category_id: cat.categoryId, name });
      if ("error" in res) return { ok: false, message: res.error };
      programId = res.id;
      await writeProgramAudit({
        actor,
        action: "create",
        programId,
        before: null,
        after: await loadProgramRow(programId),
      });
    }
    const res = await createProgramYearRow(actor, y, programId, input);
    if ("error" in res) return { ok: false, message: res.error };
    revalidatePath(PATH);
    return { ok: true, id: res.id };
  } catch (e) {
    return fail(e, "사업을 추가하지 못했습니다.");
  }
}

export async function saveProgramYear(id: string, input: ProgramYearInput): Promise<Result> {
  try {
    const actor = await requireEditor();
    const msg = await updateProgramYearRow(actor, id, input);
    if (msg) return { ok: false, message: msg };
    revalidatePath(PATH);
    return { ok: true };
  } catch (e) {
    return fail(e, "저장하지 못했습니다.");
  }
}

export async function removeProgramYear(id: string): Promise<Result> {
  try {
    const actor = await requireManager();
    const msg = await deleteProgramYearRow(actor, id);
    if (msg) return { ok: false, message: msg };
    revalidatePath(PATH);
    return { ok: true };
  } catch (e) {
    return fail(e, "삭제하지 못했습니다.");
  }
}

// ---------------- 분류 ----------------
export async function addGoal(year: number, input: GoalInput): Promise<Result<{ id: string }>> {
  try {
    const actor = await requireEditor();
    const res = await createGoalRow(actor, validYear(year), input);
    if ("error" in res) return { ok: false, message: res.error };
    revalidatePath(PATH);
    return { ok: true, id: res.id };
  } catch (e) {
    return fail(e, "분류를 추가하지 못했습니다.");
  }
}

export async function saveGoal(id: string, input: GoalInput): Promise<Result> {
  try {
    const actor = await requireEditor();
    // 사용 여부는 여기서 바꾸지 않습니다(setGoalActive — 관리자만).
    const msg = await updateGoalRow(actor, id, {
      name: input.name,
      goal_kind: input.goal_kind,
      sort_order: input.sort_order,
      note: input.note,
    });
    if (msg) return { ok: false, message: msg };
    revalidatePath(PATH);
    return { ok: true };
  } catch (e) {
    return fail(e, "분류를 저장하지 못했습니다.");
  }
}

export async function setGoalActive(id: string, isActive: boolean): Promise<Result> {
  try {
    const actor = await requireManager();
    const msg = await updateGoalRow(actor, id, { is_active: isActive === true });
    if (msg) return { ok: false, message: msg };
    revalidatePath(PATH);
    return { ok: true };
  } catch (e) {
    return fail(e, "사용 여부를 바꾸지 못했습니다.");
  }
}

export async function removeGoal(id: string): Promise<Result> {
  try {
    const actor = await requireManager();
    const msg = await deleteGoalRow(actor, id);
    if (msg) return { ok: false, message: msg };
    revalidatePath(PATH);
    return { ok: true };
  } catch (e) {
    return fail(e, "분류를 삭제하지 못했습니다.");
  }
}

// ---------------- 재원·보조사업(관리자만) ----------------
export async function addSubsidy(year: number, input: SubsidyInput): Promise<Result<{ id: string }>> {
  try {
    const actor = await requireManager();
    const res = await createSubsidyRow(actor, validYear(year), input);
    if ("error" in res) return { ok: false, message: res.error };
    revalidatePath(PATH);
    return { ok: true, id: res.id };
  } catch (e) {
    return fail(e, "재원을 추가하지 못했습니다.");
  }
}

export async function saveSubsidy(id: string, input: SubsidyInput): Promise<Result> {
  try {
    const actor = await requireManager();
    const msg = await updateSubsidyRow(actor, id, input);
    if (msg) return { ok: false, message: msg };
    revalidatePath(PATH);
    return { ok: true };
  } catch (e) {
    return fail(e, "재원을 저장하지 못했습니다.");
  }
}

export async function removeSubsidy(id: string): Promise<Result> {
  try {
    const actor = await requireManager();
    const msg = await deleteSubsidyRow(actor, id);
    if (msg) return { ok: false, message: msg };
    revalidatePath(PATH);
    return { ok: true };
  } catch (e) {
    return fail(e, "재원을 삭제하지 못했습니다.");
  }
}

// ---------------- 연도 복사(관리자만) ----------------
export async function getYearCopyPreview(
  toYear: number,
  includeSubsidies: boolean,
): Promise<Result<{ preview: CopyPreview }>> {
  try {
    await requireManager();
    return { ok: true, preview: await previewYearCopy(validYear(toYear), includeSubsidies === true) };
  } catch (e) {
    return fail(e, "복사 미리보기를 만들지 못했습니다.");
  }
}

export async function copyFromPreviousYear(
  toYear: number,
  includeSubsidies: boolean,
): Promise<Result<{ result: CopyPreview }>> {
  try {
    const actor = await requireManager();
    const result = await runYearCopy(actor, validYear(toYear), includeSubsidies === true);
    revalidatePath(PATH);
    return { ok: true, result };
  } catch (e) {
    return fail(e, "복사하지 못했습니다.");
  }
}
