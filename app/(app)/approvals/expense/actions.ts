"use server";

// 지출결의서 서버 액션 — 직원 누구나 작성, 지출 결재는 회계 담당.
import { revalidatePath } from "next/cache";
import { resolveApprovalMe } from "@/lib/approvalServer";
import {
  confirmExpenseAttachment,
  deleteExpenseDraft,
  dropExpenseAttachment,
  prepareExpenseAttachment,
  requestPayment,
  saveExpense,
  submitExpense,
  withdrawExpense,
  type ExpenseAttachment,
  type ExpenseInput,
} from "@/lib/financeExpense";

type R<T = object> = ({ ok: true } & T) | { ok: false; message: string };
const fail = (e: unknown): { ok: false; message: string } => ({ ok: false, message: e instanceof Error ? e.message : String(e) });
async function me() {
  const m = await resolveApprovalMe();
  if (!m) throw new Error("재직 중인 직원만 쓸 수 있습니다.");
  return m;
}
const refresh = (id?: string) => {
  revalidatePath("/approvals/expense");
  if (id) revalidatePath(`/approvals/expense/${id}`);
  revalidatePath("/approvals");
};

export async function saveExpenseAction(input: ExpenseInput): Promise<R<{ id: string; warn: string | null }>> {
  try {
    const r = await saveExpense(await me(), input);
    refresh(r.id);
    return { ok: true, ...r };
  } catch (e) {
    return fail(e);
  }
}
export async function submitExpenseAction(id: string, approvers: string[]): Promise<R<{ docId: string }>> {
  try {
    const r = await submitExpense(await me(), id, approvers);
    refresh(id);
    return { ok: true, ...r };
  } catch (e) {
    return fail(e);
  }
}
export async function requestPaymentAction(id: string): Promise<R<{ docId: string }>> {
  try {
    const r = await requestPayment(await me(), id);
    refresh(id);
    return { ok: true, ...r };
  } catch (e) {
    return fail(e);
  }
}
export async function withdrawExpenseAction(id: string): Promise<R> {
  try {
    await withdrawExpense(await me(), id);
    refresh(id);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
export async function deleteExpenseAction(id: string): Promise<R> {
  try {
    await deleteExpenseDraft(await me(), id);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
export async function prepareExpenseAttachmentAction(id: string, filename: string): Promise<R<{ path: string; token: string }>> {
  try {
    return { ok: true, ...(await prepareExpenseAttachment(await me(), id, filename)) };
  } catch (e) {
    return fail(e);
  }
}
export async function confirmExpenseAttachmentAction(id: string, meta: ExpenseAttachment): Promise<R> {
  try {
    await confirmExpenseAttachment(await me(), id, meta);
    refresh(id);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
export async function dropExpenseAttachmentAction(id: string, path: string): Promise<R> {
  try {
    await dropExpenseAttachment(await me(), id, path);
    refresh(id);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
