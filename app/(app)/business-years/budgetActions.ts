"use server";

// 연도별 사업 > 상세 > [예산] 탭 서버 액션.
//   권한(actions.ts 와 같은 판정, lib/businessProgramAccess):
//     · 조회 · 확정 전 줄 추가·수정·삭제 · 예산 성격 — 재직 직원 누구나(resolveBusinessProgramEditor).
//     · 처음 계획 확정 · 확정 뒤 금액 변경·새 줄·줄 수정·예산 성격 —
//       canManageBusinessPrograms(관장·부장 등 M0 · master · business_admin 직무).
//   확정 전/후 규칙은 lib/businessBudgetData 가 한 번 더 막습니다. 저장·변경은 audit_logs 에 남습니다.
//   오류는 throw 하지 않고 { ok:false } 로 돌려줍니다.
import { revalidatePath } from "next/cache";
import { resolveBusinessProgramEditor } from "@/lib/businessProgramAccess";
import {
  changeBudgetAmountRow,
  createBudgetLineRow,
  deleteBudgetLineRow,
  loadProgramBudget,
  lockBudgetRow,
  saveBudgetSettingsRow,
  updateBudgetLineRow,
  type AmountChangeInput,
  type BudgetLineInput,
  type BudgetSettingsInput,
  type ChangeMeta,
  type ProgramBudget,
} from "@/lib/businessBudgetData";

type Fail = { ok: false; message: string };
type Result<T = object> = ({ ok: true } & T) | Fail;

function fail(e: unknown, fallback: string): Fail {
  return { ok: false, message: e instanceof Error ? e.message : fallback };
}

async function requireEditor() {
  const actor = await resolveBusinessProgramEditor();
  if (!actor) throw new Error("재직 중인 직원만 예산을 보고 입력할 수 있습니다.");
  return actor;
}

async function requireManager() {
  const actor = await requireEditor();
  if (!actor.canManage) throw new Error("관장·부장·사업 관리 담당만 할 수 있습니다.");
  return actor;
}

function done() {
  // 목록의 현재 예산·집행률 열과 과목 맞춤 검사가 함께 바뀝니다.
  revalidatePath("/business-years");
  revalidatePath("/business-years/budget-match");
}

export async function getProgramBudget(programYearId: string): Promise<Result<{ budget: ProgramBudget }>> {
  try {
    await requireEditor();
    const budget = await loadProgramBudget(String(programYearId));
    if (!budget) return { ok: false, message: "연도별 사업을 찾을 수 없습니다." };
    return { ok: true, budget };
  } catch (e) {
    return fail(e, "예산을 불러오지 못했습니다.");
  }
}

export async function saveBudgetSettings(programYearId: string, input: BudgetSettingsInput): Promise<Result> {
  try {
    const actor = await requireEditor();
    const msg = await saveBudgetSettingsRow(actor, String(programYearId), input);
    if (msg) return { ok: false, message: msg };
    done();
    return { ok: true };
  } catch (e) {
    return fail(e, "예산 성격을 저장하지 못했습니다.");
  }
}

export async function addBudgetLine(
  programYearId: string,
  input: BudgetLineInput,
  meta: ChangeMeta | null,
): Promise<Result<{ id: string }>> {
  try {
    const actor = await requireEditor();
    const res = await createBudgetLineRow(actor, String(programYearId), input, meta);
    if ("error" in res) return { ok: false, message: res.error };
    done();
    return { ok: true, id: res.id };
  } catch (e) {
    return fail(e, "예산 줄을 추가하지 못했습니다.");
  }
}

export async function saveBudgetLine(lineId: string, input: BudgetLineInput): Promise<Result> {
  try {
    const actor = await requireEditor();
    const msg = await updateBudgetLineRow(actor, String(lineId), input);
    if (msg) return { ok: false, message: msg };
    done();
    return { ok: true };
  } catch (e) {
    return fail(e, "예산 줄을 저장하지 못했습니다.");
  }
}

export async function removeBudgetLine(lineId: string): Promise<Result> {
  try {
    const actor = await requireEditor();
    const msg = await deleteBudgetLineRow(actor, String(lineId));
    if (msg) return { ok: false, message: msg };
    done();
    return { ok: true };
  } catch (e) {
    return fail(e, "예산 줄을 지우지 못했습니다.");
  }
}

export async function lockBudget(programYearId: string): Promise<Result> {
  try {
    const actor = await requireManager();
    const msg = await lockBudgetRow(actor, String(programYearId));
    if (msg) return { ok: false, message: msg };
    done();
    return { ok: true };
  } catch (e) {
    return fail(e, "처음 계획을 확정하지 못했습니다.");
  }
}

export async function changeBudgetAmount(lineId: string, input: AmountChangeInput): Promise<Result> {
  try {
    const actor = await requireManager();
    const msg = await changeBudgetAmountRow(actor, String(lineId), input);
    if (msg) return { ok: false, message: msg };
    done();
    return { ok: true };
  } catch (e) {
    return fail(e, "금액을 바꾸지 못했습니다.");
  }
}
