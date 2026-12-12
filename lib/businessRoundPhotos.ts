// 연도별 사업 > 회차 [사진] — 서버 전용(클라이언트 import 금지).
//   버킷 business-photos(비공개). 업로드 흐름(Vercel 요청 본문 한도 때문에 파일은 서버 액션을 거치지 않음):
//     1) 서버가 서명 업로드 URL 발급(signRoundUploads) — 경로는 서버가 정함
//     2) 브라우저가 사진을 긴 변 1600px JPEG 로 줄여 Storage 로 직접 올림
//     3) 서버가 마무리(finishRoundPhotos·finishConsentFiles) — 경로 형식·파일 존재를 확인하고 기록
//   'SNS 사용'(use_for='sns')은 회차 사진 동의 범위가 '홍보(SNS) 가능'(public)일 때만 켭니다.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import type { BusinessProgramActor } from "@/lib/businessProgramAccess";
import { writeYearAudit } from "@/lib/businessYearData";
import { isUuid, loadRound, textOrNull, touchRound } from "@/lib/businessRoundData";
import {
  PHOTO_MAX_FILES,
  ROUND_PHOTO_BUCKET,
  isConsentBasis,
  isConsentScope,
  type ConsentFile,
  type RoundPhoto,
} from "@/lib/businessRoundOptions";

const bucket = () => supabaseAdmin.storage.from(ROUND_PHOTO_BUCKET);
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const photoRe = (roundId: string) => new RegExp(`^rounds/${roundId}/${UUID}\\.jpg$`);
const consentRe = (roundId: string) => new RegExp(`^rounds/${roundId}/consent/${UUID}\\.(jpg|png|webp|pdf)$`);

async function signedUrls(paths: string[], seconds = 3600): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (paths.length === 0) return map;
  const { data } = await bucket().createSignedUrls(paths, seconds);
  for (const d of data ?? []) if (d.path && d.signedUrl) map.set(d.path, d.signedUrl);
  return map;
}

async function exists(path: string): Promise<boolean> {
  const dir = path.slice(0, path.lastIndexOf("/"));
  const name = path.slice(path.lastIndexOf("/") + 1);
  const { data, error } = await bucket().list(dir, { search: name, limit: 5 });
  if (error) throw new Error(error.message);
  return (data ?? []).some((f) => f.name === name);
}

export async function loadRoundPhotos(roundId: string): Promise<RoundPhoto[]> {
  const { data, error } = await supabaseAdmin
    .from("business_round_photos")
    .select("id, session_id, storage_path, taken_at, uploaded_by, use_for, caption, sort_order, created_at")
    .eq("round_id", roundId)
    .order("sort_order")
    .order("created_at");
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Omit<RoundPhoto, "url">[];
  const urls = await signedUrls(rows.map((r) => r.storage_path));
  return rows.map((r) => ({ ...r, use_for: r.use_for === "sns" ? "sns" : "report", url: urls.get(r.storage_path) ?? null }));
}

// 서명 업로드 자리 — kind 'photo' 는 jpg 고정(브라우저가 JPEG 로 줄임), 'consent' 는 확장자 그대로.
export async function signRoundUploads(
  roundId: string,
  kind: "photo" | "consent",
  exts: string[],
): Promise<{ path: string; token: string }[] | { error: string }> {
  const round = await loadRound(roundId);
  if (!round) return { error: "회차를 찾을 수 없습니다." };
  if (!Array.isArray(exts) || exts.length === 0) return { error: "올릴 파일이 없습니다." };
  if (exts.length > PHOTO_MAX_FILES) return { error: `한 번에 ${PHOTO_MAX_FILES}개까지 올릴 수 있습니다.` };
  const slots: { path: string; token: string }[] = [];
  for (const raw of exts) {
    const ext = kind === "photo" ? "jpg" : String(raw).toLowerCase().replace("jpeg", "jpg");
    if (kind === "consent" && !/^(jpg|png|webp|pdf)$/.test(ext)) return { error: "동의서는 사진(JPG·PNG)이나 PDF 만 올릴 수 있습니다." };
    const path = kind === "photo" ? `rounds/${roundId}/${crypto.randomUUID()}.jpg` : `rounds/${roundId}/consent/${crypto.randomUUID()}.${ext}`;
    const { data, error } = await bucket().createSignedUploadUrl(path);
    if (error || !data) throw new Error(`업로드 준비 실패: ${error?.message ?? "알 수 없음"}`);
    slots.push({ path: data.path, token: data.token });
  }
  return slots;
}

export async function finishRoundPhotos(
  actor: BusinessProgramActor,
  roundId: string,
  items: { path: string; session_id: string | null; taken_at: string | null }[],
): Promise<{ count: number } | { error: string }> {
  const round = await loadRound(roundId);
  if (!round) return { error: "회차를 찾을 수 없습니다." };
  const re = photoRe(roundId);
  const { data: ss } = await supabaseAdmin.from("business_round_sessions").select("id").eq("round_id", roundId);
  const sessionIds = new Set(((ss ?? []) as { id: string }[]).map((s) => s.id));
  const { data: last } = await supabaseAdmin
    .from("business_round_photos")
    .select("sort_order")
    .eq("round_id", roundId)
    .order("sort_order", { ascending: false })
    .limit(1);
  let order = Number((last as { sort_order: number }[] | null)?.[0]?.sort_order ?? 0);
  const rows: Record<string, unknown>[] = [];
  for (const it of Array.isArray(items) ? items.slice(0, PHOTO_MAX_FILES) : []) {
    if (!re.test(String(it.path))) return { error: "사진 경로가 올바르지 않습니다." };
    if (!(await exists(it.path))) return { error: "올린 사진을 찾지 못했습니다. 다시 올려 주세요." };
    const taken = it.taken_at && !Number.isNaN(Date.parse(it.taken_at)) ? new Date(it.taken_at).toISOString() : null;
    rows.push({
      round_id: roundId,
      session_id: it.session_id && sessionIds.has(it.session_id) ? it.session_id : null,
      storage_path: it.path,
      taken_at: taken,
      uploaded_by: actor.name,
      use_for: "report",
      sort_order: ++order,
    });
  }
  if (rows.length === 0) return { error: "올린 사진이 없습니다." };
  const { error } = await supabaseAdmin.from("business_round_photos").insert(rows);
  if (error) throw new Error(error.message);
  await touchRound(roundId);
  return { count: rows.length };
}

export async function updateRoundPhoto(
  roundId: string,
  photoId: string,
  input: { session_id: string | null; caption: string | null; use_for: string },
): Promise<string | null> {
  const round = await loadRound(roundId);
  if (!round) return "회차를 찾을 수 없습니다.";
  if (!isUuid(photoId)) return "사진을 찾을 수 없습니다.";
  const useFor = input.use_for === "sns" ? "sns" : "report";
  if (useFor === "sns" && round.photo_consent_scope !== "public")
    return "회차의 사진 동의 범위가 '홍보(SNS) 가능'일 때만 SNS 사용을 켤 수 있습니다.";
  let sessionId: string | null = null;
  if (input.session_id && isUuid(input.session_id)) {
    const { data } = await supabaseAdmin
      .from("business_round_sessions")
      .select("id")
      .eq("id", input.session_id)
      .eq("round_id", roundId)
      .maybeSingle();
    if (!data) return "일정을 찾을 수 없습니다.";
    sessionId = input.session_id;
  }
  const { data, error } = await supabaseAdmin
    .from("business_round_photos")
    .update({ session_id: sessionId, caption: textOrNull(input.caption)?.slice(0, 200) ?? null, use_for: useFor })
    .eq("id", photoId)
    .eq("round_id", roundId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) return "사진을 찾을 수 없습니다.";
  return null;
}

export async function deleteRoundPhoto(actor: BusinessProgramActor, roundId: string, photoId: string): Promise<string | null> {
  if (!isUuid(photoId)) return "사진을 찾을 수 없습니다.";
  const { data, error } = await supabaseAdmin
    .from("business_round_photos")
    .delete()
    .eq("id", photoId)
    .eq("round_id", roundId)
    .select("storage_path");
  if (error) throw new Error(error.message);
  const row = (data as { storage_path: string }[] | null)?.[0];
  if (!row) return "사진을 찾을 수 없습니다.";
  try {
    await bucket().remove([row.storage_path]);
  } catch (e) {
    console.error("[business_round] 사진 파일 삭제 실패(기록은 삭제됨)", photoId, e);
  }
  void actor;
  await touchRound(roundId);
  return null;
}

// 사진 동의 근거·범위. 범위가 '홍보(SNS) 가능'이 아니게 되면 SNS 표시를 모두 끕니다.
export async function saveRoundConsent(
  actor: BusinessProgramActor,
  roundId: string,
  basis: string,
  scope: string,
): Promise<{ snsOff: number } | { error: string }> {
  const round = await loadRound(roundId);
  if (!round) return { error: "회차를 찾을 수 없습니다." };
  if (!isConsentBasis(basis) || !isConsentScope(scope)) return { error: "동의 근거·범위를 고르세요." };
  if (basis === "none" && scope !== "none") return { error: "동의 근거가 없으면 사진 사용 범위는 '사용 안 함'이어야 합니다." };
  const { error } = await supabaseAdmin
    .from("business_rounds")
    .update({ photo_consent_basis: basis, photo_consent_scope: scope, updated_at: new Date().toISOString() })
    .eq("id", roundId);
  if (error) throw new Error(error.message);
  let snsOff = 0;
  if (scope !== "public") {
    const { data, error: e2 } = await supabaseAdmin
      .from("business_round_photos")
      .update({ use_for: "report" })
      .eq("round_id", roundId)
      .eq("use_for", "sns")
      .select("id");
    if (e2) throw new Error(e2.message);
    snsOff = (data ?? []).length;
  }
  await writeYearAudit({
    actor,
    action: "business_round.photo_consent",
    table: "business_rounds",
    id: roundId,
    summary: `회차 '${round.title}' 사진 동의 ${round.photo_consent_basis}/${round.photo_consent_scope} → ${basis}/${scope}${snsOff ? ` (SNS 표시 ${snsOff}장 끔)` : ""}`,
    before: { basis: round.photo_consent_basis, scope: round.photo_consent_scope },
    after: { basis, scope },
  });
  return { snsOff };
}

export async function finishConsentFiles(
  actor: BusinessProgramActor,
  roundId: string,
  files: { path: string; name: string }[],
): Promise<string | null> {
  const round = await loadRound(roundId);
  if (!round) return "회차를 찾을 수 없습니다.";
  const re = consentRe(roundId);
  const add: ConsentFile[] = [];
  const now = new Date().toISOString();
  for (const f of Array.isArray(files) ? files.slice(0, PHOTO_MAX_FILES) : []) {
    if (!re.test(String(f.path))) return "동의서 경로가 올바르지 않습니다.";
    if (!(await exists(f.path))) return "올린 동의서를 찾지 못했습니다. 다시 올려 주세요.";
    add.push({ path: f.path, name: String(f.name ?? "동의서").slice(0, 120), uploaded_at: now, uploaded_by: actor.name });
  }
  if (add.length === 0) return "올린 동의서가 없습니다.";
  const { error } = await supabaseAdmin
    .from("business_rounds")
    .update({ photo_consent_files: [...round.photo_consent_files, ...add], updated_at: now })
    .eq("id", roundId);
  if (error) throw new Error(error.message);
  return null;
}

export async function removeConsentFileRow(roundId: string, path: string): Promise<string | null> {
  const round = await loadRound(roundId);
  if (!round) return "회차를 찾을 수 없습니다.";
  if (!round.photo_consent_files.some((f) => f.path === path)) return "동의서를 찾을 수 없습니다.";
  const { error } = await supabaseAdmin
    .from("business_rounds")
    .update({ photo_consent_files: round.photo_consent_files.filter((f) => f.path !== path), updated_at: new Date().toISOString() })
    .eq("id", roundId);
  if (error) throw new Error(error.message);
  try {
    await bucket().remove([path]);
  } catch (e) {
    console.error("[business_round] 동의서 파일 삭제 실패(목록에서는 뺌)", roundId, e);
  }
  return null;
}

export async function consentFileUrl(roundId: string, path: string): Promise<string | null> {
  const round = await loadRound(roundId);
  if (!round || !round.photo_consent_files.some((f) => f.path === path)) return null;
  const { data } = await bucket().createSignedUrl(path, 300);
  return data?.signedUrl ?? null;
}
