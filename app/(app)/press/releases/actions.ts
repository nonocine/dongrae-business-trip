"use server";

// 보도자료 작성·발송 서버 액션 — 관장 전용(보도자료 기자 화면과 같은 가드).
import { revalidatePath } from "next/cache";
import { getSession, isManagerAdmin } from "@/app/actions";
import { isValidEmail, type PressRecipientFilter, type PressReleaseAttachment } from "@/lib/press";
import {
  aiDraft,
  confirmReleaseAttachment,
  copyRelease,
  deleteDraftRelease,
  dropReleaseAttachment,
  prepareReleaseAttachment,
  retryFailed,
  saveRelease,
  sendBatch,
  sendTest,
  startSend,
} from "@/lib/pressRelease";

type R<T = object> = ({ ok: true } & T) | { ok: false; message: string };
const DENIED = "보도자료 발송은 관장만 사용할 수 있습니다.";

async function guard(): Promise<string> {
  if (!(await isManagerAdmin())) throw new Error(DENIED);
  return (await getSession())?.name ?? "관장";
}
const fail = (e: unknown): { ok: false; message: string } => ({ ok: false, message: e instanceof Error ? e.message : String(e) });
const refresh = (id?: string) => {
  revalidatePath("/press/releases");
  if (id) revalidatePath(`/press/releases/${id}`);
};

export async function saveReleaseAction(input: {
  id: string | null;
  title: string;
  subject: string;
  html: string;
  greeting: boolean;
  filter: PressRecipientFilter;
}): Promise<R<{ id: string }>> {
  try {
    const by = await guard();
    const id = await saveRelease(input, by);
    refresh(id);
    return { ok: true, id };
  } catch (e) {
    return fail(e);
  }
}

export async function copyReleaseAction(id: string): Promise<R<{ id: string }>> {
  try {
    const by = await guard();
    const nid = await copyRelease(id, by);
    refresh();
    return { ok: true, id: nid };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteReleaseAction(id: string): Promise<R> {
  try {
    await guard();
    await deleteDraftRelease(id);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function prepareReleaseAttachmentAction(id: string, filename: string): Promise<R<{ path: string; token: string }>> {
  try {
    await guard();
    return { ok: true, ...(await prepareReleaseAttachment(id, filename)) };
  } catch (e) {
    return fail(e);
  }
}

export async function confirmReleaseAttachmentAction(id: string, meta: PressReleaseAttachment): Promise<R> {
  try {
    await guard();
    await confirmReleaseAttachment(id, meta);
    refresh(id);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function dropReleaseAttachmentAction(id: string, path: string): Promise<R> {
  try {
    await guard();
    await dropReleaseAttachment(id, path);
    refresh(id);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function sendTestAction(id: string, to: string): Promise<R> {
  try {
    await guard();
    const addr = to.trim().toLowerCase();
    if (!isValidEmail(addr)) return { ok: false, message: "시험으로 받을 이메일 주소를 확인해 주세요." };
    await sendTest(id, addr);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function startSendAction(id: string): Promise<R<{ queued: number }>> {
  try {
    const by = await guard();
    const r = await startSend(id, by);
    refresh(id);
    return { ok: true, ...r };
  } catch (e) {
    return fail(e);
  }
}

export async function sendBatchAction(id: string): Promise<R<{ sent: number; failed: number; left: number }>> {
  try {
    await guard();
    const r = await sendBatch(id, 8);
    if (r.left === 0) refresh(id);
    return { ok: true, ...r };
  } catch (e) {
    return fail(e);
  }
}

export async function retryFailedAction(id: string): Promise<R<{ count: number }>> {
  try {
    await guard();
    const count = await retryFailed(id);
    refresh(id);
    return { ok: true, count };
  } catch (e) {
    return fail(e);
  }
}

export async function aiDraftAction(memo: string): Promise<R<{ title: string; html: string }>> {
  try {
    await guard();
    return { ok: true, ...(await aiDraft(memo)) };
  } catch (e) {
    return fail(e);
  }
}
