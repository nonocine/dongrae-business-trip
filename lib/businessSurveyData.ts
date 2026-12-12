// 만족도 양식·응답 — 서버 전용(클라이언트 import 금지).
//   표: business_survey_templates(양식, version) · business_survey_responses(응답, template_id·template_version·channel).
//   양식 문항을 바꿔 저장하면 version+1. 이전 버전 문항은 audit_logs(양식 저장 기록의 before/after)에 남아,
//   결과 화면이 응답의 버전에 맞는 문항으로 보여 줍니다(이전 응답은 이전 버전 그대로).
//   만족도 링크 = /survey/<회차 id>?k=<키>. 키는 SESSION_SECRET 으로 만든 HMAC(회차마다 다름, 따로 저장 안 함).
import { createHmac, timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import type { BusinessProgramActor } from "@/lib/businessProgramAccess";
import { writeYearAudit } from "@/lib/businessYearData";
import { isUuid, loadRound, loadRoundOwner } from "@/lib/businessRoundData";
import {
  sanitizeAnswers,
  sanitizeQuestions,
  type SurveyAnswers,
  type SurveyChannel,
  type SurveyQuestion,
  type SurveyResponseRow,
  type SurveyTemplate,
} from "@/lib/businessRoundOptions";

const TABLE = "business_survey_templates";

function toTemplate(r: Record<string, unknown>): SurveyTemplate {
  const qs = sanitizeQuestions(r.questions);
  return {
    id: String(r.id),
    name: String(r.name ?? ""),
    version: Number(r.version ?? 1),
    questions: typeof qs === "string" ? [] : qs,
    is_default: r.is_default === true,
    is_active: r.is_active !== false,
    note: (r.note as string | null) ?? null,
    updated_at: String(r.updated_at ?? ""),
  };
}

export async function loadTemplates(): Promise<SurveyTemplate[]> {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select("id, name, version, questions, is_default, is_active, note, updated_at")
    .order("is_default", { ascending: false })
    .order("name");
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(toTemplate);
}

export async function loadTemplate(id: string): Promise<SurveyTemplate | null> {
  if (!isUuid(id)) return null;
  const { data, error } = await supabaseAdmin.from(TABLE).select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? toTemplate(data as Record<string, unknown>) : null;
}

async function defaultTemplate(): Promise<SurveyTemplate | null> {
  const { data } = await supabaseAdmin.from(TABLE).select("*").eq("is_default", true).eq("is_active", true).limit(1);
  const row = (data as Record<string, unknown>[] | null)?.[0];
  return row ? toTemplate(row) : null;
}

// 양식 id → 버전 → 문항. 현재 행 + 저장 기록(audit_logs before/after)에서 모읍니다.
export async function loadTemplateVersions(ids: string[]): Promise<Map<string, Map<number, SurveyQuestion[]>>> {
  const out = new Map<string, Map<number, SurveyQuestion[]>>();
  const list = [...new Set(ids.filter(isUuid))];
  if (list.length === 0) return out;
  const put = (id: string, row: unknown) => {
    const o = (row ?? {}) as Record<string, unknown>;
    const v = Number(o.version);
    const qs = sanitizeQuestions(o.questions);
    if (!Number.isInteger(v) || typeof qs === "string") return;
    const m = out.get(id) ?? new Map<number, SurveyQuestion[]>();
    if (!m.has(v)) m.set(v, qs);
    out.set(id, m);
  };
  const { data: cur } = await supabaseAdmin.from(TABLE).select("id, version, questions").in("id", list);
  for (const r of (cur ?? []) as Record<string, unknown>[]) put(String(r.id), r);
  const { data: logs } = await supabaseAdmin
    .from("audit_logs")
    .select("target_id, before_data, after_data")
    .eq("target_table", TABLE)
    .in("target_id", list)
    .order("created_at", { ascending: false })
    .limit(2000);
  for (const l of (logs ?? []) as { target_id: string; before_data: unknown; after_data: unknown }[]) {
    put(l.target_id, l.after_data);
    put(l.target_id, l.before_data);
  }
  return out;
}

export type TemplateInput = { name: string; questions: unknown; note: string | null; is_active: boolean };

export async function saveTemplateRow(
  actor: BusinessProgramActor,
  id: string | null,
  input: TemplateInput,
): Promise<{ id: string; version: number } | { error: string }> {
  const name = String(input.name ?? "").trim();
  if (!name) return { error: "양식 이름을 입력하세요." };
  if (name.length > 60) return { error: "양식 이름은 60자까지입니다." };
  if (id) {
    const before = await loadTemplate(id);
    if (!before) return { error: "양식을 찾을 수 없습니다." };
    const qs = sanitizeQuestions(mergeKeys(before.questions, input.questions));
    if (typeof qs === "string") return { error: qs };
    const changed = JSON.stringify(qs) !== JSON.stringify(before.questions);
    if (before.is_default && input.is_active === false) return { error: "기본 양식은 사용 중지할 수 없습니다. 다른 양식을 기본으로 정한 뒤 바꾸세요." };
    const version = changed ? before.version + 1 : before.version;
    const patch = {
      name,
      questions: qs,
      version,
      note: String(input.note ?? "").trim() || null,
      is_active: input.is_active !== false,
      updated_at: new Date().toISOString(),
    };
    const { error } = await supabaseAdmin.from(TABLE).update(patch).eq("id", id);
    if (error) throw new Error(error.message);
    await writeYearAudit({
      actor,
      action: "business_survey_template.update",
      table: TABLE,
      id,
      summary: `만족도 양식 '${name}' 저장${changed ? ` — 문항 바뀜, 버전 ${before.version} → ${version}` : ""}`,
      before: { name: before.name, version: before.version, questions: before.questions },
      after: { name, version, questions: qs },
    });
    return { id, version };
  }
  const qs = sanitizeQuestions(input.questions);
  if (typeof qs === "string") return { error: qs };
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .insert({ name, questions: qs, version: 1, note: String(input.note ?? "").trim() || null, is_active: true, is_default: false, created_by: actor.name })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  const newId = String((data as { id: string }).id);
  await writeYearAudit({
    actor,
    action: "business_survey_template.create",
    table: TABLE,
    id: newId,
    summary: `만족도 양식 '${name}' 만들기`,
    before: null,
    after: { name, version: 1, questions: qs },
  });
  return { id: newId, version: 1 };
}

// 화면이 보낸 문항의 key 를 믿되, 지워진 key 를 새 문항이 다시 쓰지 않게 — 예전 key 보다 큰 번호부터 새로.
function mergeKeys(before: SurveyQuestion[], next: unknown): unknown {
  if (!Array.isArray(next)) return next;
  const known = new Set(before.map((q) => q.key));
  let max = 0;
  for (const q of before) max = Math.max(max, Number(q.key.slice(1)) || 0);
  for (const q of next) max = Math.max(max, Number(String((q as { key?: unknown })?.key ?? "").slice(1)) || 0);
  return next.map((q) => {
    const o = { ...((q ?? {}) as Record<string, unknown>) };
    if (!known.has(String(o.key ?? ""))) o.key = `q${++max}`;
    return o;
  });
}

export async function copyTemplateRow(actor: BusinessProgramActor, id: string, name: string): Promise<{ id: string } | { error: string }> {
  const src = await loadTemplate(id);
  if (!src) return { error: "양식을 찾을 수 없습니다." };
  const res = await saveTemplateRow(actor, null, {
    name: name.trim() || `${src.name} (복사)`,
    questions: src.questions,
    note: src.note,
    is_active: true,
  });
  return "error" in res ? res : { id: res.id };
}

export async function setDefaultTemplateRow(actor: BusinessProgramActor, id: string): Promise<string | null> {
  const t = await loadTemplate(id);
  if (!t) return "양식을 찾을 수 없습니다.";
  if (!t.is_active) return "사용 중인 양식만 기본으로 정할 수 있습니다.";
  const { error: e1 } = await supabaseAdmin.from(TABLE).update({ is_default: false }).eq("is_default", true).neq("id", id);
  if (e1) throw new Error(e1.message);
  const { error: e2 } = await supabaseAdmin.from(TABLE).update({ is_default: true }).eq("id", id);
  if (e2) throw new Error(e2.message);
  await writeYearAudit({
    actor,
    action: "business_survey_template.default",
    table: TABLE,
    id,
    summary: `만족도 기본 양식 → '${t.name}'`,
    before: null,
    after: { is_default: true },
  });
  return null;
}

// ---------------------------------------------------------------------
// 회차 ↔ 양식 · 응답
// ---------------------------------------------------------------------
export async function setRoundTemplate(roundId: string, templateId: string | null): Promise<string | null> {
  const round = await loadRound(roundId);
  if (!round) return "회차를 찾을 수 없습니다.";
  if (templateId) {
    const t = await loadTemplate(templateId);
    if (!t || !t.is_active) return "사용 중인 양식을 고르세요.";
  }
  const { error } = await supabaseAdmin
    .from("business_rounds")
    .update({ survey_template_id: templateId, updated_at: new Date().toISOString() })
    .eq("id", roundId);
  if (error) throw new Error(error.message);
  return null;
}

export async function loadSurveyResponses(roundId: string): Promise<SurveyResponseRow[]> {
  const { data, error } = await supabaseAdmin
    .from("business_survey_responses")
    .select("id, template_id, template_version, answers, channel, submitted_at")
    .eq("round_id", roundId)
    .order("submitted_at", { ascending: false })
    .limit(5000);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    template_id: (r.template_id as string | null) ?? null,
    template_version: r.template_version === null ? null : Number(r.template_version),
    answers: (r.answers ?? {}) as SurveyAnswers,
    channel: (r.channel as SurveyChannel) ?? "qr",
    submitted_at: String(r.submitted_at ?? ""),
  }));
}

export async function deleteSurveyResponse(actor: BusinessProgramActor, roundId: string, responseId: string): Promise<string | null> {
  if (!isUuid(responseId)) return "응답을 찾을 수 없습니다.";
  const { data, error } = await supabaseAdmin
    .from("business_survey_responses")
    .delete()
    .eq("id", responseId)
    .eq("round_id", roundId)
    .select("*");
  if (error) throw new Error(error.message);
  const row = (data as Record<string, unknown>[] | null)?.[0];
  if (!row) return "응답을 찾을 수 없습니다.";
  await writeYearAudit({
    actor,
    action: "business_survey_response.delete",
    table: "business_survey_responses",
    id: responseId,
    summary: "만족도 응답 삭제(잘못 넣은 응답)",
    before: row,
    after: null,
  });
  return null;
}

// ---------------------------------------------------------------------
// 공개 만족도(로그인 없음) — 회차 id + 키
// ---------------------------------------------------------------------
export function surveyKey(roundId: string): string {
  const secret = process.env.SESSION_SECRET ?? "";
  if (!secret) throw new Error("SESSION_SECRET 이 없어 만족도 링크를 만들 수 없습니다.");
  return createHmac("sha256", secret).update(`business-survey:${roundId}`).digest("base64url").slice(0, 22);
}

function keyOk(roundId: string, key: string): boolean {
  const want = Buffer.from(surveyKey(roundId));
  const got = Buffer.from(String(key ?? ""));
  return want.length === got.length && timingSafeEqual(want, got);
}

export type PublicSurvey =
  | { ok: false; reason: string }
  | { ok: true; roundTitle: string; programName: string; templateId: string; version: number; questions: SurveyQuestion[] };

async function surveyFor(roundId: string, key: string) {
  if (!isUuid(roundId) || !keyOk(roundId, key)) return null;
  const round = await loadRound(roundId);
  if (!round) return null;
  const tpl = (round.survey_template_id ? await loadTemplate(round.survey_template_id) : null) ?? (await defaultTemplate());
  return { round, tpl };
}

export async function loadPublicSurvey(roundId: string, key: string): Promise<PublicSurvey> {
  const s = await surveyFor(roundId, key);
  if (!s) return { ok: false, reason: "설문 주소가 올바르지 않습니다. 담당 선생님께 QR·링크를 다시 받아 주세요." };
  if (s.round.status === "cancelled") return { ok: false, reason: "운영하지 않는 회차입니다." };
  if (!s.tpl || s.tpl.questions.length === 0) return { ok: false, reason: "아직 설문 양식이 정해지지 않았습니다." };
  const owner = await loadRoundOwner(s.round.program_year_id);
  return {
    ok: true,
    roundTitle: s.round.title,
    programName: owner?.program_name ?? "",
    templateId: s.tpl.id,
    version: s.tpl.version,
    questions: s.tpl.questions,
  };
}

export async function submitPublicSurvey(
  roundId: string,
  key: string,
  channel: SurveyChannel,
  templateId: string,
  version: number,
  answers: unknown,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const s = await surveyFor(roundId, key);
  if (!s || !s.tpl) return { ok: false, reason: "설문 주소가 올바르지 않습니다." };
  if (s.round.status === "cancelled") return { ok: false, reason: "운영하지 않는 회차입니다." };
  // 화면을 연 사이 양식이 바뀌었으면 새로 열게 합니다(다른 버전 문항으로 저장되지 않게).
  if (s.tpl.id !== templateId || s.tpl.version !== Number(version))
    return { ok: false, reason: "설문 문항이 바뀌었습니다. 화면을 새로 고친 뒤 다시 답해 주세요." };
  const clean = sanitizeAnswers(s.tpl.questions, answers);
  if (typeof clean === "string") return { ok: false, reason: clean };
  const { error } = await supabaseAdmin.from("business_survey_responses").insert({
    round_id: s.round.id,
    template_id: s.tpl.id,
    template_version: s.tpl.version,
    answers: clean,
    channel,
  });
  if (error) throw new Error(error.message);
  return { ok: true };
}
