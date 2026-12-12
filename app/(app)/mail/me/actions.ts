"use server";

// 내 메일(본인만) 액션 — 계정은 언제나 세션에서 찾습니다(lib/personalMail.myMailAccount).
import { revalidatePath } from "next/cache";
import { GmailAuthError } from "@/lib/gmailApi";
import { forwardMyMailToShared, myMailAccount, summarizeMyMail } from "@/lib/personalMail";

type Result<T = object> = ({ ok: true } & T) | { ok: false; message: string; mailId?: string };

function fail(e: unknown, fallback: string): { ok: false; message: string } {
  if (e instanceof GmailAuthError) return { ok: false, message: e.message };
  console.warn("[my-mail]", e instanceof Error ? e.message : e);
  return { ok: false, message: fallback };
}

export async function summarizeMine(id: string): Promise<Result<{ summary: string }>> {
  try {
    const st = await myMailAccount();
    if (st.kind !== "ok") return { ok: false, message: "연결된 내 메일이 없습니다." };
    return await summarizeMyMail(st.acc, String(id));
  } catch (e) {
    return fail(e, "요약하지 못했습니다.");
  }
}

export async function forwardMine(id: string, assignee: string, note: string): Promise<Result<{ mailId: string }>> {
  try {
    const st = await myMailAccount();
    if (st.kind !== "ok") return { ok: false, message: "연결된 내 메일이 없습니다." };
    const r = await forwardMyMailToShared(st.acc, st.me, String(id), { assignee: String(assignee ?? ""), note: String(note ?? "") });
    if (r.ok) revalidatePath("/mail");
    return r;
  } catch (e) {
    return fail(e, "공용 메일함으로 넘기지 못했습니다.");
  }
}
