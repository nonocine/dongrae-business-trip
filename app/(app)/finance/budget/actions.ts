"use server";

// 예산 서버 액션 — 고치기는 관장·회계 직무(canEditBudget).
import { revalidatePath } from "next/cache";
import { composeDefaults, resolveApprovalMe } from "@/lib/approvalServer";
import {
  canEditBudget,
  confirmVersion,
  copyFundingSources,
  createVersion,
  deleteVersion,
  saveBankAccount,
  saveFundingSource,
  saveVersionLines,
  setBoardDate,
  submitChange,
  submitVersion,
  type ChangeRowInput,
  type VersionLine,
} from "@/lib/financeBudget";
import type { OrgUnit, RequestKind } from "@/lib/financeBudget.shared";

type R<T = object> = ({ ok: true } & T) | { ok: false; message: string };
const fail = (e: unknown): { ok: false; message: string } => ({ ok: false, message: e instanceof Error ? e.message : String(e) });
async function editor() {
  const me = await resolveApprovalMe();
  if (!me) throw new Error("재직 중인 직원만 쓸 수 있습니다.");
  if (!(await canEditBudget(me))) throw new Error("예산은 관장·부장·회계 담당만 고칠 수 있습니다.");
  return me;
}
const refresh = () => revalidatePath("/finance/budget", "layout");

export async function saveFundingSourceAction(input: Parameters<typeof saveFundingSource>[0]): Promise<R> {
  try {
    await editor();
    await saveFundingSource(input);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
export async function copyFundingSourcesAction(fromYear: number, toYear: number): Promise<R<{ n: number }>> {
  try {
    await editor();
    const n = await copyFundingSources(fromYear, toYear);
    refresh();
    return { ok: true, n };
  } catch (e) {
    return fail(e);
  }
}
export async function saveBankAccountAction(input: Parameters<typeof saveBankAccount>[0]): Promise<R> {
  try {
    await editor();
    await saveBankAccount(input);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
export async function createVersionAction(year: number, org: OrgUnit, kind: "original" | "supplementary"): Promise<R<{ id: string }>> {
  try {
    const me = await editor();
    const id = await createVersion(me, year, org, kind);
    refresh();
    return { ok: true, id };
  } catch (e) {
    return fail(e);
  }
}
export async function saveVersionLinesAction(id: string, lines: VersionLine[], memo: string): Promise<R> {
  try {
    await editor();
    await saveVersionLines(id, lines, memo);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
export async function submitVersionAction(id: string): Promise<R<{ docId: string }>> {
  try {
    const me = await editor();
    const d = await composeDefaults(me, null);
    const docId = await submitVersion(me, id, d.approvers.filter(Boolean));
    refresh();
    return { ok: true, docId };
  } catch (e) {
    return fail(e);
  }
}
export async function setBoardDateAction(id: string, ymd: string | null): Promise<R> {
  try {
    await editor();
    await setBoardDate(id, ymd);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
export async function confirmVersionAction(id: string): Promise<R> {
  try {
    const me = await editor();
    await confirmVersion(me, id);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
export async function deleteVersionAction(id: string): Promise<R> {
  try {
    await editor();
    await deleteVersion(id);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
export async function submitChangeAction(input: { year: number; org: OrgUnit; kind: RequestKind; reason: string; basis: string; rows: ChangeRowInput[] }): Promise<R<{ docId: string }>> {
  try {
    const me = await editor();
    const d = await composeDefaults(me, null);
    const docId = await submitChange(me, { ...input, approvers: d.approvers.filter(Boolean) });
    refresh();
    return { ok: true, docId };
  } catch (e) {
    return fail(e);
  }
}
