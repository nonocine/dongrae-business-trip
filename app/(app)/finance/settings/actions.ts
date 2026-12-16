"use server";

import { revalidatePath } from "next/cache";
import { resolveApprovalMe } from "@/lib/approvalServer";
import { canEditBudget } from "@/lib/financeBudget";
import { saveFinanceSettings, saveOrgUnit, type OrgUnitRow, type SettingsInput } from "@/lib/financeSettings";

type R = { ok: true } | { ok: false; message: string };
const fail = (e: unknown): R => ({ ok: false, message: e instanceof Error ? e.message : String(e) });
async function editor() {
  const me = await resolveApprovalMe();
  if (!me) throw new Error("재직 중인 직원만 쓸 수 있습니다.");
  if (!(await canEditBudget(me))) throw new Error("회계 설정은 관장·부장·회계 담당만 고칠 수 있습니다.");
  return me;
}
const refresh = () => {
  revalidatePath("/finance", "layout");
  revalidatePath("/approvals", "layout");
};

export async function saveSettingsAction(input: SettingsInput): Promise<R> {
  try {
    await saveFinanceSettings(await editor(), input);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
export async function saveOrgUnitAction(input: OrgUnitRow): Promise<R> {
  try {
    await saveOrgUnit(await editor(), input);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
