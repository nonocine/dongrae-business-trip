"use server";

// 회차 [결과보고서] 서버 액션 — 권한은 회차와 같음(재직 직원, resolveBusinessProgramEditor).
//   오류는 throw 하지 않고 { ok:false } 로 돌려줍니다.
import { revalidatePath } from "next/cache";
import { resolveBusinessProgramEditor } from "@/lib/businessProgramAccess";
import {
  clearRoundReportDraft,
  createReportApprovalDoc,
  loadRoundReportContext,
  markRoundReported,
  saveRoundReportDraft,
  type RoundReportContext,
} from "@/lib/roundReportData";

type Fail = { ok: false; message: string };
type Result<T = object> = ({ ok: true } & T) | Fail;
const fail = (e: unknown, fallback: string): Fail => ({ ok: false, message: e instanceof Error ? e.message : fallback });

async function requireEditor() {
  const actor = await resolveBusinessProgramEditor();
  if (!actor) throw new Error("재직 중인 직원만 할 수 있습니다.");
  return actor;
}
const roundPath = (id: string) => `/business-years/rounds/${id}`;

export async function getRoundReport(roundId: string): Promise<Result<{ report: RoundReportContext }>> {
  try {
    await requireEditor();
    const report = await loadRoundReportContext(String(roundId));
    if (!report) return { ok: false, message: "회차를 찾을 수 없습니다." };
    return { ok: true, report };
  } catch (e) {
    return fail(e, "결과보고서를 불러오지 못했습니다.");
  }
}

export async function saveRoundReport(roundId: string, text: unknown): Promise<Result> {
  try {
    const actor = await requireEditor();
    const msg = await saveRoundReportDraft(actor, String(roundId), text);
    return msg ? { ok: false, message: msg } : { ok: true };
  } catch (e) {
    return fail(e, "저장하지 못했습니다.");
  }
}

export async function resetRoundReport(roundId: string): Promise<Result> {
  try {
    await requireEditor();
    await clearRoundReportDraft(String(roundId));
    return { ok: true };
  } catch (e) {
    return fail(e, "되돌리지 못했습니다.");
  }
}

export async function makeReportApproval(roundId: string): Promise<Result<{ id: string }>> {
  try {
    const actor = await requireEditor();
    const r = await createReportApprovalDoc(actor, String(roundId));
    if ("error" in r) return { ok: false, message: r.error };
    revalidatePath(roundPath(String(roundId)));
    return { ok: true, id: r.id };
  } catch (e) {
    return fail(e, "결재 문서를 만들지 못했습니다.");
  }
}

export async function setRoundReported(roundId: string): Promise<Result> {
  try {
    const actor = await requireEditor();
    const msg = await markRoundReported(actor, String(roundId));
    if (msg) return { ok: false, message: msg };
    revalidatePath(roundPath(String(roundId)));
    revalidatePath("/business-years");
    return { ok: true };
  } catch (e) {
    return fail(e, "상태를 바꾸지 못했습니다.");
  }
}
