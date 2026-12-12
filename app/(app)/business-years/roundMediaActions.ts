"use server";

// 회차 [사진]·[만족도] 서버 액션 + 만족도 양식 편집(사업 문 '만족도 양식').
//   권한: 회차 사진·동의·양식 지정·응답 보기 — 재직 직원(resolveBusinessProgramEditor).
//         만족도 양식 만들기·고치기·복사·기본 지정 — canManageBusinessPrograms.
//   오류는 throw 하지 않고 { ok:false } 로 돌려줍니다.
import { revalidatePath } from "next/cache";
import { resolveBusinessProgramEditor } from "@/lib/businessProgramAccess";
import type { RoundPhoto, SurveyQuestion, SurveyResponseRow } from "@/lib/businessRoundOptions";
import {
  consentFileUrl,
  deleteRoundPhoto,
  finishConsentFiles,
  finishRoundPhotos,
  loadRoundPhotos,
  removeConsentFileRow,
  saveRoundConsent,
  signRoundUploads,
  updateRoundPhoto,
} from "@/lib/businessRoundPhotos";
import {
  copyTemplateRow,
  deleteSurveyResponse,
  loadSurveyResponses,
  loadTemplateVersions,
  saveTemplateRow,
  setDefaultTemplateRow,
  setRoundTemplate,
  type TemplateInput,
} from "@/lib/businessSurveyData";

type Fail = { ok: false; message: string };
type Result<T = object> = ({ ok: true } & T) | Fail;

function fail(e: unknown, fallback: string): Fail {
  return { ok: false, message: e instanceof Error ? e.message : fallback };
}

async function requireEditor() {
  const actor = await resolveBusinessProgramEditor();
  if (!actor) throw new Error("재직 중인 직원만 할 수 있습니다.");
  return actor;
}

async function requireManager() {
  const actor = await requireEditor();
  if (!actor.canManage) throw new Error("만족도 양식은 관장·부장·사업 관리 담당만 고칠 수 있습니다.");
  return actor;
}

const roundPath = (id: string) => `/business-years/rounds/${id}`;

// ---------------- 사진 ----------------
export async function getRoundPhotos(roundId: string): Promise<Result<{ photos: RoundPhoto[] }>> {
  try {
    await requireEditor();
    return { ok: true, photos: await loadRoundPhotos(String(roundId)) };
  } catch (e) {
    return fail(e, "사진을 불러오지 못했습니다.");
  }
}

export async function prepareRoundUploads(
  roundId: string,
  kind: "photo" | "consent",
  exts: string[],
): Promise<Result<{ slots: { path: string; token: string }[] }>> {
  try {
    await requireEditor();
    const res = await signRoundUploads(String(roundId), kind === "consent" ? "consent" : "photo", exts);
    if ("error" in res) return { ok: false, message: res.error };
    return { ok: true, slots: res };
  } catch (e) {
    return fail(e, "업로드를 준비하지 못했습니다.");
  }
}

export async function completeRoundPhotos(
  roundId: string,
  items: { path: string; session_id: string | null; taken_at: string | null }[],
): Promise<Result<{ count: number }>> {
  try {
    const actor = await requireEditor();
    const res = await finishRoundPhotos(actor, String(roundId), items);
    if ("error" in res) return { ok: false, message: res.error };
    revalidatePath(roundPath(String(roundId)));
    return { ok: true, count: res.count };
  } catch (e) {
    return fail(e, "사진을 저장하지 못했습니다.");
  }
}

export async function saveRoundPhoto(
  roundId: string,
  photoId: string,
  input: { session_id: string | null; caption: string | null; use_for: string },
): Promise<Result> {
  try {
    await requireEditor();
    const msg = await updateRoundPhoto(String(roundId), String(photoId), input);
    return msg ? { ok: false, message: msg } : { ok: true };
  } catch (e) {
    return fail(e, "사진 정보를 저장하지 못했습니다.");
  }
}

export async function removeRoundPhoto(roundId: string, photoId: string): Promise<Result> {
  try {
    const actor = await requireEditor();
    const msg = await deleteRoundPhoto(actor, String(roundId), String(photoId));
    if (msg) return { ok: false, message: msg };
    revalidatePath(roundPath(String(roundId)));
    return { ok: true };
  } catch (e) {
    return fail(e, "사진을 지우지 못했습니다.");
  }
}

export async function saveConsent(roundId: string, basis: string, scope: string): Promise<Result<{ snsOff: number }>> {
  try {
    const actor = await requireEditor();
    const res = await saveRoundConsent(actor, String(roundId), basis, scope);
    if ("error" in res) return { ok: false, message: res.error };
    revalidatePath(roundPath(String(roundId)));
    return { ok: true, snsOff: res.snsOff };
  } catch (e) {
    return fail(e, "사진 동의를 저장하지 못했습니다.");
  }
}

export async function completeConsentFiles(roundId: string, files: { path: string; name: string }[]): Promise<Result> {
  try {
    const actor = await requireEditor();
    const msg = await finishConsentFiles(actor, String(roundId), files);
    if (msg) return { ok: false, message: msg };
    revalidatePath(roundPath(String(roundId)));
    return { ok: true };
  } catch (e) {
    return fail(e, "동의서를 저장하지 못했습니다.");
  }
}

export async function removeConsentFile(roundId: string, path: string): Promise<Result> {
  try {
    await requireEditor();
    const msg = await removeConsentFileRow(String(roundId), String(path));
    if (msg) return { ok: false, message: msg };
    revalidatePath(roundPath(String(roundId)));
    return { ok: true };
  } catch (e) {
    return fail(e, "동의서를 지우지 못했습니다.");
  }
}

export async function getConsentFileUrl(roundId: string, path: string): Promise<Result<{ url: string }>> {
  try {
    await requireEditor();
    const url = await consentFileUrl(String(roundId), String(path));
    return url ? { ok: true, url } : { ok: false, message: "동의서를 찾을 수 없습니다." };
  } catch (e) {
    return fail(e, "동의서를 열지 못했습니다.");
  }
}

// ---------------- 회차 만족도 ----------------
export async function chooseRoundTemplate(roundId: string, templateId: string | null): Promise<Result> {
  try {
    await requireEditor();
    const msg = await setRoundTemplate(String(roundId), templateId ? String(templateId) : null);
    if (msg) return { ok: false, message: msg };
    revalidatePath(roundPath(String(roundId)));
    return { ok: true };
  } catch (e) {
    return fail(e, "양식을 바꾸지 못했습니다.");
  }
}

export type SurveyResults = {
  responses: SurveyResponseRow[];
  // `${template_id}:${version}` → 그 버전의 문항
  versions: Record<string, SurveyQuestion[]>;
};

export async function getSurveyResults(roundId: string): Promise<Result<{ results: SurveyResults }>> {
  try {
    await requireEditor();
    const responses = await loadSurveyResponses(String(roundId));
    const vmap = await loadTemplateVersions(responses.map((r) => r.template_id ?? "").filter(Boolean));
    const versions: Record<string, SurveyQuestion[]> = {};
    for (const [id, m] of vmap) for (const [v, qs] of m) versions[`${id}:${v}`] = qs;
    return { ok: true, results: { responses, versions } };
  } catch (e) {
    return fail(e, "만족도 결과를 불러오지 못했습니다.");
  }
}

export async function removeSurveyResponse(roundId: string, responseId: string): Promise<Result> {
  try {
    const actor = await requireEditor();
    const msg = await deleteSurveyResponse(actor, String(roundId), String(responseId));
    if (msg) return { ok: false, message: msg };
    revalidatePath(roundPath(String(roundId)));
    revalidatePath("/business-years");
    return { ok: true };
  } catch (e) {
    return fail(e, "응답을 지우지 못했습니다.");
  }
}

// ---------------- 만족도 양식 편집(canManage) ----------------
export async function saveSurveyTemplate(id: string | null, input: TemplateInput): Promise<Result<{ id: string; version: number }>> {
  try {
    const actor = await requireManager();
    const res = await saveTemplateRow(actor, id ? String(id) : null, input);
    if ("error" in res) return { ok: false, message: res.error };
    revalidatePath("/business-years/surveys");
    return { ok: true, ...res };
  } catch (e) {
    return fail(e, "양식을 저장하지 못했습니다.");
  }
}

export async function copySurveyTemplate(id: string, name: string): Promise<Result<{ id: string }>> {
  try {
    const actor = await requireManager();
    const res = await copyTemplateRow(actor, String(id), String(name ?? ""));
    if ("error" in res) return { ok: false, message: res.error };
    revalidatePath("/business-years/surveys");
    return { ok: true, id: res.id };
  } catch (e) {
    return fail(e, "양식을 복사하지 못했습니다.");
  }
}

export async function makeDefaultTemplate(id: string): Promise<Result> {
  try {
    const actor = await requireManager();
    const msg = await setDefaultTemplateRow(actor, String(id));
    if (msg) return { ok: false, message: msg };
    revalidatePath("/business-years/surveys");
    return { ok: true };
  } catch (e) {
    return fail(e, "기본 양식을 바꾸지 못했습니다.");
  }
}
