"use server";

// 수입결의서 서버 액션 — 직원 누구나 작성, 예치 확인은 회계 담당.
import { revalidatePath } from "next/cache";
import { resolveApprovalMe } from "@/lib/approvalServer";
import { deleteBatch, markDeposited, saveBatch, submitBatch, withdrawBatch, type BatchInput } from "@/lib/financeRevenue";

type R<T = object> = ({ ok: true } & T) | { ok: false; message: string };
const fail = (e: unknown): { ok: false; message: string } => ({ ok: false, message: e instanceof Error ? e.message : String(e) });
async function me() {
  const m = await resolveApprovalMe();
  if (!m) throw new Error("재직 중인 직원만 쓸 수 있습니다.");
  return m;
}
const refresh = () => {
  revalidatePath("/approvals/revenue", "layout");
  revalidatePath("/finance/budget");
};

export async function saveBatchAction(input: BatchInput): Promise<R<{ batchId: string }>> {
  try {
    const r = await saveBatch(await me(), input);
    refresh();
    return { ok: true, ...r };
  } catch (e) {
    return fail(e);
  }
}
export async function submitBatchAction(batchId: string, approvers: string[]): Promise<R<{ docId: string }>> {
  try {
    const r = await submitBatch(await me(), batchId, approvers);
    refresh();
    return { ok: true, ...r };
  } catch (e) {
    return fail(e);
  }
}
export async function withdrawBatchAction(batchId: string): Promise<R> {
  try {
    await withdrawBatch(await me(), batchId);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
export async function deleteBatchAction(batchId: string): Promise<R> {
  try {
    await deleteBatch(await me(), batchId);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
export async function markDepositedAction(ids: string[], ymd: string | null, undo = false): Promise<R> {
  try {
    await markDeposited(await me(), ids, ymd, undo);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
