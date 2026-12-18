"use server";

// 수신공문 서버 액션 — 재직 직원만. 오류는 { ok:false, message }.
import { revalidatePath } from "next/cache";
import { resolveApprovalMe } from "@/lib/approvalServer";
import { runInboundIntake, type IntakeResult } from "@/lib/inboundMail";
import { circulateInbound, dismissInbound, inboundFileUrl, reassignInbound, submitInbound } from "@/lib/inboundServer";

type Fail = { ok: false; message: string };
const NO_ME: Fail = { ok: false, message: "재직 중인 직원만 할 수 있습니다." };
const fail = (e: unknown): Fail => ({ ok: false, message: e instanceof Error ? e.message : String(e) });
const YMD = /^\d{4}-\d{2}-\d{2}$/;

function refresh(id?: string) {
  revalidatePath("/approvals/inbound");
  revalidatePath("/approvals");
  if (id) revalidatePath(`/approvals/inbound/${id}`);
}

// 메일에서 접수 실행 — 관장만(시험 단계). 기간·알림 여부를 고른다.
export async function runIntakeAction(input: { from: string; to: string; notify: boolean }): Promise<({ ok: true } & IntakeResult) | Fail> {
  try {
    const me = await resolveApprovalMe();
    if (!me) return NO_ME;
    if (!me.isDirector) return { ok: false, message: "지금은 관장만 접수를 실행할 수 있습니다(시험 단계)." };
    if (!YMD.test(input.from) || !YMD.test(input.to) || input.from > input.to) return { ok: false, message: "기간을 확인하세요." };
    const r = await runInboundIntake({ from: input.from, to: input.to, notify: !!input.notify, actorName: me.name });
    refresh();
    return { ok: true, ...r };
  } catch (e) {
    return fail(e);
  }
}

async function withMe(fn: (me: NonNullable<Awaited<ReturnType<typeof resolveApprovalMe>>>) => Promise<string | null>, id: string) {
  try {
    const me = await resolveApprovalMe();
    if (!me) return NO_ME;
    const err = await fn(me);
    if (err) return { ok: false as const, message: err };
    refresh(id);
    return { ok: true as const };
  } catch (e) {
    return fail(e);
  }
}

export async function circulateAction(id: string, viewers: string[]) {
  return withMe((me) => circulateInbound(me, id, viewers), id);
}
export async function submitAction(id: string, approvers: string[], viewers: string[]) {
  return withMe((me) => submitInbound(me, id, approvers, viewers), id);
}
export async function reassignAction(id: string, to: string) {
  return withMe((me) => reassignInbound(me, id, to), id);
}
export async function dismissAction(id: string, reason: string) {
  return withMe((me) => dismissInbound(me, id, reason), id);
}
export async function fileUrlAction(id: string, path: string, inline = false): Promise<{ ok: true; url: string } | Fail> {
  try {
    const me = await resolveApprovalMe();
    if (!me) return NO_ME;
    const url = await inboundFileUrl(me, id, path, inline);
    return url ? { ok: true, url } : { ok: false, message: "파일을 열 수 없습니다." };
  } catch (e) {
    return fail(e);
  }
}
