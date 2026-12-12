"use server";

// 연도별 사업 > 회차 서버 액션.
//   권한(연도별 사업과 같음, lib/businessProgramAccess):
//     · 조회·등록·수정(회차·일정·문서 연결) — 재직 직원 누구나(resolveBusinessProgramEditor).
//     · 회차 삭제 — canManageBusinessPrograms(관장·부장 등 M0 · master · business_admin 직무).
//   오류는 throw 하지 않고 { ok:false } 로 돌려줍니다.
import { revalidatePath } from "next/cache";
import { resolveBusinessProgramEditor } from "@/lib/businessProgramAccess";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { ROUND_PHOTO_BUCKET, type PartnerOption, type RoundBrief, type RoundInput, type SessionInput } from "@/lib/businessRoundOptions";
import {
  createRoundRow,
  createSessionRow,
  deleteRoundRow,
  deleteSessionRow,
  isRoundDocKind,
  isUuid,
  loadPartnerOptions,
  loadRound,
  loadRoundBriefs,
  loadRoundDocs,
  loadRoundOwner,
  setRoundDocLink,
  updateRoundRow,
  updateSessionRow,
  type RoundDocs,
} from "@/lib/businessRoundData";

type Fail = { ok: false; message: string };
type Result<T = object> = ({ ok: true } & T) | Fail;

function fail(e: unknown, fallback: string): Fail {
  return { ok: false, message: e instanceof Error ? e.message : fallback };
}

async function requireEditor() {
  const actor = await resolveBusinessProgramEditor();
  if (!actor) throw new Error("재직 중인 직원만 회차를 보고 입력할 수 있습니다.");
  return actor;
}

async function requireManager() {
  const actor = await requireEditor();
  if (!actor.canManage) throw new Error("회차 삭제는 관장·부장·사업 관리 담당만 할 수 있습니다.");
  return actor;
}

function done(roundId?: string) {
  revalidatePath("/business-years");
  if (roundId) revalidatePath(`/business-years/rounds/${roundId}`);
}

// ---------------- 회차 ----------------
export async function getRoundBriefs(programYearId: string): Promise<Result<{ rounds: RoundBrief[] }>> {
  try {
    await requireEditor();
    return { ok: true, rounds: await loadRoundBriefs(String(programYearId)) };
  } catch (e) {
    return fail(e, "회차 목록을 불러오지 못했습니다.");
  }
}

export async function getPartnerOptions(): Promise<Result<{ partners: PartnerOption[] }>> {
  try {
    await requireEditor();
    return { ok: true, partners: await loadPartnerOptions() };
  } catch (e) {
    return fail(e, "기관 목록을 불러오지 못했습니다.");
  }
}

export async function addRound(programYearId: string, input: RoundInput): Promise<Result<{ id: string }>> {
  try {
    const actor = await requireEditor();
    const res = await createRoundRow(actor, String(programYearId), input);
    if ("error" in res) return { ok: false, message: res.error };
    done(res.id);
    return { ok: true, id: res.id };
  } catch (e) {
    return fail(e, "회차를 만들지 못했습니다.");
  }
}

export async function saveRound(id: string, input: RoundInput): Promise<Result> {
  try {
    const actor = await requireEditor();
    const msg = await updateRoundRow(actor, String(id), input);
    if (msg) return { ok: false, message: msg };
    done(String(id));
    return { ok: true };
  } catch (e) {
    return fail(e, "회차를 저장하지 못했습니다.");
  }
}

export async function removeRound(id: string): Promise<Result<{ programYearId: string }>> {
  try {
    const actor = await requireManager();
    const round = await loadRound(String(id));
    if (!round) return { ok: false, message: "회차를 찾을 수 없습니다." };
    const res = await deleteRoundRow(actor, round.id);
    if ("error" in res) return { ok: false, message: res.error };
    // 사진·동의서 파일 — 기록은 이미 지워졌으므로 실패해도 막지 않습니다.
    if (res.photoPaths.length > 0) {
      try {
        await supabaseAdmin.storage.from(ROUND_PHOTO_BUCKET).remove(res.photoPaths);
      } catch (e) {
        console.error("[business_round] 사진 파일 삭제 실패(기록은 삭제됨)", round.id, e);
      }
    }
    done(round.id);
    return { ok: true, programYearId: round.program_year_id };
  } catch (e) {
    return fail(e, "회차를 지우지 못했습니다.");
  }
}

// ---------------- 세부 일정 ----------------
export async function addSession(roundId: string, input: SessionInput): Promise<Result<{ id: string }>> {
  try {
    await requireEditor();
    const res = await createSessionRow(String(roundId), input);
    if ("error" in res) return { ok: false, message: res.error };
    done(String(roundId));
    return { ok: true, id: res.id };
  } catch (e) {
    return fail(e, "일정을 추가하지 못했습니다.");
  }
}

export async function saveSession(roundId: string, sessionId: string, input: SessionInput): Promise<Result> {
  try {
    await requireEditor();
    if (!isUuid(sessionId)) return { ok: false, message: "일정을 찾을 수 없습니다." };
    const msg = await updateSessionRow(String(roundId), sessionId, input);
    if (msg) return { ok: false, message: msg };
    done(String(roundId));
    return { ok: true };
  } catch (e) {
    return fail(e, "일정을 저장하지 못했습니다.");
  }
}

export async function removeSession(roundId: string, sessionId: string): Promise<Result> {
  try {
    const actor = await requireEditor();
    const msg = await deleteSessionRow(actor, String(roundId), String(sessionId));
    if (msg) return { ok: false, message: msg };
    done(String(roundId));
    return { ok: true };
  } catch (e) {
    return fail(e, "일정을 지우지 못했습니다.");
  }
}

// ---------------- 돈·문서 ----------------
async function roundAndOwner(roundId: string) {
  const round = await loadRound(String(roundId));
  if (!round) throw new Error("회차를 찾을 수 없습니다.");
  const owner = await loadRoundOwner(round.program_year_id);
  if (!owner) throw new Error("연도별 사업을 찾을 수 없습니다.");
  return { round, owner };
}

export async function getRoundDocs(roundId: string): Promise<Result<{ docs: RoundDocs }>> {
  try {
    await requireEditor();
    const { round, owner } = await roundAndOwner(roundId);
    return { ok: true, docs: await loadRoundDocs(round, owner) };
  } catch (e) {
    return fail(e, "문서를 불러오지 못했습니다.");
  }
}

export async function linkRoundDoc(roundId: string, kind: string, docId: string, link: boolean): Promise<Result> {
  try {
    const actor = await requireEditor();
    if (!isRoundDocKind(kind)) return { ok: false, message: "문서 종류가 올바르지 않습니다." };
    const { round, owner } = await roundAndOwner(roundId);
    const msg = await setRoundDocLink(actor, round, owner, kind, String(docId), !!link);
    if (msg) return { ok: false, message: msg };
    done(round.id);
    return { ok: true };
  } catch (e) {
    return fail(e, "문서 연결을 바꾸지 못했습니다.");
  }
}
