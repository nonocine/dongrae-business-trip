// 회차 결과보고서 — 서버 전용(supabaseAdmin). 자료 모으기·초안 저장·결재 문서 만들기·보고 완료.
//   이름·명단은 밖으로 내보내지 않습니다(명단은 성별·학교급 숫자 세기에만 씀).
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { textToHtml } from "@/lib/approval";
import type { BusinessProgramActor } from "@/lib/businessProgramAccess";
import { writeYearAudit } from "@/lib/businessYearData";
import { isUuid, loadParticipants, loadRound, loadRoundBriefs, loadRoundOwner, loadSessions } from "@/lib/businessRoundData";
import { loadRoundPhotos } from "@/lib/businessRoundPhotos";
import { loadSurveyResponses, loadTemplateVersions } from "@/lib/businessSurveyData";
import { ROUND_PHOTO_BUCKET, roundLabel, type Round, type RoundOwner, type RoundPhoto, type SurveyQuestion } from "@/lib/businessRoundOptions";
import {
  autoReportText,
  budgetFigures,
  mergeReportText,
  participationFigures,
  pickQuotes,
  reportPlainText,
  sanitizeReportText,
  surveyFigures,
  type ReportFigures,
  type ReportText,
} from "@/lib/roundReport";

export type ReportPhoto = Pick<RoundPhoto, "id" | "caption" | "storage_path" | "url" | "session_id">;
export type ReportApprovalDoc = { id: string; title: string; status: string; doc_no_label: string | null; created_at: string };
export type RoundReportContext = {
  round: Round;
  owner: RoundOwner;
  text: ReportText; // 저장본(있으면) 또는 자동 초안
  auto: ReportText; // '자동 내용으로 다시 채우기'용
  saved: { at: string; by: string | null } | null;
  figures: ReportFigures;
  photos: ReportPhoto[]; // 보고서에 쓸 수 있는 사진(동의 범위가 '사용 안 함'이면 빈 목록)
  photoBlocked: boolean;
  approvals: ReportApprovalDoc[]; // 이 회차에 연결된 결재 문서(취소·회수 제외)
  resultDocId: string | null;
};

const DEAD_DOC = new Set(["canceled", "withdrawn"]);

export async function loadRoundReportContext(roundId: string): Promise<RoundReportContext | null> {
  const round = await loadRound(roundId);
  if (!round) return null;
  const owner = await loadRoundOwner(round.program_year_id);
  if (!owner) return null;
  const [sessions, participants, briefs, photosAll, responses, rev, exp, docs, extra] = await Promise.all([
    loadSessions(round.id),
    loadParticipants(round.id),
    loadRoundBriefs(round.program_year_id),
    loadRoundPhotos(round.id),
    loadSurveyResponses(round.id),
    supabaseAdmin.from("finance_revenues").select("amount, status").eq("round_id", round.id),
    supabaseAdmin.from("finance_expenditures").select("amount, status").eq("round_id", round.id),
    supabaseAdmin
      .from("approval_documents")
      .select("id, title, status, doc_no_label, created_at")
      .eq("round_id", round.id)
      .order("created_at", { ascending: false }),
    supabaseAdmin.from("business_rounds").select("report_draft, result_doc_id").eq("id", round.id).maybeSingle(),
  ]);
  for (const q of [rev, exp, docs, extra]) if (q.error) throw new Error(q.error.message);

  const vmap = await loadTemplateVersions(responses.map((r) => r.template_id ?? "").filter(Boolean));
  const versions: Record<string, SurveyQuestion[]> = {};
  for (const [id, m] of vmap) for (const [v, qs] of m) versions[`${id}:${v}`] = qs;
  const survey = surveyFigures(responses, versions);

  const photoBlocked = round.photo_consent_scope === "none";
  const photos: ReportPhoto[] = photoBlocked
    ? []
    : photosAll.map((p) => ({ id: p.id, caption: p.caption, storage_path: p.storage_path, url: p.url, session_id: p.session_id }));

  const brief = briefs.find((b) => b.id === round.id) ?? null;
  const toDoc = (kind: "revenue" | "expenditure") => (r: { amount: unknown; status: unknown }) => ({
    kind,
    amount: r.amount == null ? null : Number(r.amount),
    rawStatus: String(r.status ?? ""),
  });
  const figures: ReportFigures = {
    ...participationFigures(round, brief, sessions, participants),
    survey: survey.figures,
    budget: budgetFigures(round, [
      ...((rev.data ?? []) as { amount: unknown; status: unknown }[]).map(toDoc("revenue")),
      ...((exp.data ?? []) as { amount: unknown; status: unknown }[]).map(toDoc("expenditure")),
    ]),
  };

  const auto = autoReportText({
    round,
    owner,
    sessions,
    quotes: pickQuotes(survey.texts),
    photoIds: photos.map((p) => p.id),
  });
  const ex = (extra.data ?? {}) as { report_draft?: Record<string, unknown> | null; result_doc_id?: string | null };
  const draft = ex.report_draft ?? null;
  const text = draft ? mergeReportText(draft, auto, photos.map((p) => p.id)) : auto;
  return {
    round,
    owner,
    text,
    auto,
    saved: draft ? { at: String(draft.savedAt ?? ""), by: (draft.savedBy as string | null) ?? null } : null,
    figures,
    photos,
    photoBlocked,
    approvals: ((docs.data ?? []) as ReportApprovalDoc[]).filter((d) => !DEAD_DOC.has(d.status)),
    resultDocId: ex.result_doc_id ?? null,
  };
}

export async function saveRoundReportDraft(actor: BusinessProgramActor, roundId: string, input: unknown): Promise<string | null> {
  if (!isUuid(roundId)) return "회차를 찾을 수 없습니다.";
  const text = sanitizeReportText(input);
  if (!text) return "보고서 내용이 올바르지 않습니다.";
  const draft = { ...text, savedAt: new Date().toISOString(), savedBy: actor.name };
  const { data, error } = await supabaseAdmin.from("business_rounds").update({ report_draft: draft }).eq("id", roundId).select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) return "회차를 찾을 수 없습니다.";
  return null;
}

export async function clearRoundReportDraft(roundId: string): Promise<void> {
  if (!isUuid(roundId)) return;
  const { error } = await supabaseAdmin.from("business_rounds").update({ report_draft: null }).eq("id", roundId);
  if (error) throw new Error(error.message);
}

// 결재 문서(기안, 작성 중) 만들기 — 저장된 보고서로. 이미 살아 있는 결과보고 문서가 있으면 막습니다.
export async function createReportApprovalDoc(actor: BusinessProgramActor, roundId: string): Promise<{ id: string } | { error: string }> {
  const ctx = await loadRoundReportContext(roundId);
  if (!ctx) return { error: "회차를 찾을 수 없습니다." };
  if (!ctx.saved) return { error: "보고서를 먼저 저장하세요." };
  if (ctx.resultDocId && ctx.approvals.some((d) => d.id === ctx.resultDocId))
    return { error: "이 회차의 결과보고 결재 문서가 이미 있습니다(돈·문서 탭에서 확인)." };
  const title = `${ctx.owner.program_name} ${roundLabel(ctx.round)} 결과보고`.slice(0, 200);
  const plain = reportPlainText(ctx.text, ctx.figures);
  const { data, error } = await supabaseAdmin
    .from("approval_documents")
    .insert({
      fiscal_year: ctx.owner.fiscal_year,
      doc_type: "draft",
      doc_subtype: "round_report", // 결재함에서 위임전결 표(회차 결과보고)를 따릅니다
      org_unit: /방과후\s*아카데미|이음\s*Z\s*음/.test(ctx.owner.program_name) ? "G3" : "G1",
      retention: "5y",
      title,
      body: plain,
      body_fields: { kind: "round_report", text: ctx.text, figures: ctx.figures, html: textToHtml(plain) },
      status: "draft",
      drafter_driver_id: actor.driverId,
      drafter_name: actor.name,
      business_program_id: ctx.owner.program_id,
      round_id: ctx.round.id,
      meta: { source: "round_report", round_id: ctx.round.id },
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  const id = String((data as { id: string }).id);
  const { error: upErr } = await supabaseAdmin.from("business_rounds").update({ result_doc_id: id }).eq("id", ctx.round.id);
  if (upErr) throw new Error(upErr.message);
  await writeYearAudit({
    actor,
    action: "business_round.report_doc",
    table: "approval_documents",
    id,
    summary: `회차 결과보고 결재 문서 만듦: ${title}`,
    before: null,
    after: { round_id: ctx.round.id, title },
  });
  return { id };
}

// 보고 완료 — 결재 문서가 연결된 회차만.
export async function markRoundReported(actor: BusinessProgramActor, roundId: string): Promise<string | null> {
  const ctx = await loadRoundReportContext(roundId);
  if (!ctx) return "회차를 찾을 수 없습니다.";
  if (ctx.approvals.length === 0) return "결재 문서가 연결된 뒤에 '보고 완료'로 바꿀 수 있습니다.";
  if (ctx.round.status === "reported") return null;
  if (ctx.round.status === "cancelled") return "취소된 회차입니다.";
  const { error } = await supabaseAdmin
    .from("business_rounds")
    .update({ status: "reported", updated_at: new Date().toISOString() })
    .eq("id", ctx.round.id);
  if (error) throw new Error(error.message);
  await writeYearAudit({
    actor,
    action: "business_round.reported",
    table: "business_rounds",
    id: ctx.round.id,
    summary: `회차 '${ctx.round.title}' 보고 완료`,
    before: { status: ctx.round.status },
    after: { status: "reported" },
  });
  return null;
}

// Word 사진 — 고른 사진의 원본 바이트(비공개 버킷).
export async function downloadReportPhotos(paths: string[]): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  await Promise.all(
    paths.map(async (p) => {
      const { data } = await supabaseAdmin.storage.from(ROUND_PHOTO_BUCKET).download(p);
      if (data) out.set(p, new Uint8Array(await data.arrayBuffer()));
    }),
  );
  return out;
}
