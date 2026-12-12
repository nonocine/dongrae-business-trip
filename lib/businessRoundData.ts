// 연도별 사업 > 회차 — 서버 전용 데이터 읽기·쓰기(클라이언트 import 금지).
//   표: business_rounds · business_round_sessions · v_round_summary(목록 숫자)
//       · business_participants(명단) · business_attendance(출석, QR 출석 포함)
//       + 문서 연결: finance_expenditures · finance_revenues · approval_documents 의 round_id.
//   ⚠️ 표 구조는 운영 DB 에 이미 적용돼 있습니다(마이그레이션 business_rounds_stage3). 행만 읽고 씁니다.
//   권한 검사는 호출하는 서버 액션(app/(app)/business-years/roundActions.ts)이 합니다.
//   변경 기록은 audit_logs(writeYearAudit — 연도별 사업과 같은 모양)에 남깁니다.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import type { BusinessProgramActor } from "@/lib/businessProgramAccess";
import { writeYearAudit } from "@/lib/businessYearData";
import { kstTodayYmd } from "@/lib/trainings";
import {
  MAX_ROSTER_ROWS,
  compareParticipants,
  CHECKIN_QUERY_MAX,
  gradeClassText,
  maskName,
  matchesCheckInQuery,
  normalizeCheckInQuery,
  normalizeDraft,
  type ParticipantDraft,
} from "@/lib/rosterImport";
import {
  isAttendanceStatus,
  isConsentBasis,
  isConsentScope,
  isCountMode,
  isRoundStatus,
  isSchoolLevel,
  type AttendanceMark,
  type ConsentFile,
  type InstructorOption,
  type PartnerOption,
  type Round,
  type RoundBrief,
  type RoundDoc,
  type RoundDocKind,
  type RoundInput,
  type RoundOwner,
  type RoundParticipant,
  type RoundSession,
  type SessionInput,
} from "@/lib/businessRoundOptions";

// ---------------------------------------------------------------------
// 도우미
// ---------------------------------------------------------------------
const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v) || 0);
export const textOrNull = (v: unknown): string | null => {
  const s = typeof v === "string" ? v.trim() : v === null || v === undefined ? "" : String(v).trim();
  return s ? s : null;
};
// 음수가 아닌 정수(쉼표 허용). 빈 칸 → null, 이상한 값 → undefined(오류).
const intOrNull = (v: unknown): number | null | undefined => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(typeof v === "string" ? v.replace(/,/g, "").trim() : v);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.trunc(n);
};
const dateOrNull = (v: unknown): string | null => {
  const s = textOrNull(v);
  return s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};
const timeOrNull = (v: unknown): string | null => {
  const s = textOrNull(v);
  return s && /^\d{2}:\d{2}(:\d{2})?$/.test(s) ? s.slice(0, 5) : null;
};
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

async function loadRow(table: string, id: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabaseAdmin.from(table).select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as Record<string, unknown> | null) ?? null;
}

function toRound(r: Record<string, unknown>): Round {
  return {
    id: String(r.id),
    program_year_id: String(r.program_year_id),
    round_no: r.round_no === null ? null : num(r.round_no),
    title: String(r.title ?? ""),
    start_date: (r.start_date as string | null) ?? null,
    end_date: (r.end_date as string | null) ?? null,
    place: (r.place as string | null) ?? null,
    partner_name: (r.partner_name as string | null) ?? null,
    partner_id: (r.partner_id as string | null) ?? null,
    target_text: (r.target_text as string | null) ?? null,
    count_mode: isCountMode(r.count_mode) ? r.count_mode : "roster",
    planned_participants: r.planned_participants === null ? null : num(r.planned_participants),
    unit_fee: r.unit_fee === null ? null : num(r.unit_fee),
    planned_revenue: r.planned_revenue === null ? null : num(r.planned_revenue),
    planned_expense: r.planned_expense === null ? null : num(r.planned_expense),
    photo_consent_basis: isConsentBasis(r.photo_consent_basis) ? r.photo_consent_basis : "none",
    photo_consent_scope: isConsentScope(r.photo_consent_scope) ? r.photo_consent_scope : "none",
    photo_consent_files: Array.isArray(r.photo_consent_files) ? (r.photo_consent_files as ConsentFile[]) : [],
    survey_template_id: (r.survey_template_id as string | null) ?? null,
    status: isRoundStatus(r.status) ? r.status : "planned",
    note: (r.note as string | null) ?? null,
    created_by: (r.created_by as string | null) ?? null,
    created_at: String(r.created_at ?? ""),
    updated_at: String(r.updated_at ?? ""),
  };
}

// ---------------------------------------------------------------------
// 읽기
// ---------------------------------------------------------------------
// 연도별 사업 목록의 '회차 수' 열 — program_year_id → 회차 수.
export async function loadRoundCounts(programYearIds: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const ids = programYearIds.filter(isUuid);
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await supabaseAdmin
      .from("business_rounds")
      .select("program_year_id")
      .in("program_year_id", ids.slice(i, i + 300));
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as { program_year_id: string }[])
      out[r.program_year_id] = (out[r.program_year_id] ?? 0) + 1;
  }
  return out;
}

// 회차 탭 목록 — business_rounds + v_round_summary 숫자.
export async function loadRoundBriefs(programYearId: string): Promise<RoundBrief[]> {
  if (!isUuid(programYearId)) return [];
  const [rounds, sums] = await Promise.all([
    supabaseAdmin
      .from("business_rounds")
      .select("id, program_year_id, round_no, title, start_date, end_date, partner_name, count_mode, status")
      .eq("program_year_id", programYearId),
    supabaseAdmin.from("v_round_summary").select("*").eq("program_year_id", programYearId),
  ]);
  if (rounds.error) throw new Error(rounds.error.message);
  if (sums.error) throw new Error(sums.error.message);
  const sumById = new Map(((sums.data ?? []) as Record<string, unknown>[]).map((s) => [String(s.round_id), s]));
  const list = ((rounds.data ?? []) as Record<string, unknown>[]).map((r): RoundBrief => {
    const s = sumById.get(String(r.id)) ?? {};
    return {
      id: String(r.id),
      program_year_id: String(r.program_year_id),
      round_no: r.round_no === null ? null : num(r.round_no),
      title: String(r.title ?? ""),
      start_date: (r.start_date as string | null) ?? null,
      end_date: (r.end_date as string | null) ?? null,
      partner_name: (r.partner_name as string | null) ?? null,
      count_mode: isCountMode(r.count_mode) ? r.count_mode : "roster",
      status: isRoundStatus(r.status) ? r.status : "planned",
      session_count: num(s.session_count),
      real_people: num(s.real_people),
      total_attendance: num(s.total_attendance),
      youth_people: num(s.youth_people),
      survey_count: num(s.survey_count),
      revenue: num(s.revenue),
      expense: num(s.expense),
    };
  });
  // 회차 번호 → 시작일 → 이름 순.
  list.sort(
    (a, b) =>
      (a.round_no ?? 1e9) - (b.round_no ?? 1e9) ||
      (a.start_date ?? "9999").localeCompare(b.start_date ?? "9999") ||
      a.title.localeCompare(b.title, "ko"),
  );
  return list;
}

export async function loadRound(id: string): Promise<Round | null> {
  if (!isUuid(id)) return null;
  const row = await loadRow("business_rounds", id);
  return row ? toRound(row) : null;
}

export async function loadRoundOwner(programYearId: string): Promise<RoundOwner | null> {
  const { data, error } = await supabaseAdmin
    .from("business_program_years")
    .select("id, program_id, fiscal_year, display_name, business_programs(name)")
    .eq("id", programYearId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const d = data as unknown as {
    id: string;
    program_id: string;
    fiscal_year: number;
    display_name: string | null;
    business_programs: { name: string } | { name: string }[] | null;
  };
  const bp = Array.isArray(d.business_programs) ? d.business_programs[0] : d.business_programs;
  return {
    program_year_id: d.id,
    program_id: d.program_id,
    fiscal_year: d.fiscal_year,
    program_name: d.display_name?.trim() || bp?.name || "(이름 없음)",
  };
}

export async function loadSessions(roundId: string): Promise<RoundSession[]> {
  const { data, error } = await supabaseAdmin
    .from("business_round_sessions")
    .select(
      "id, round_id, session_no, session_date, time_start, time_end, place, plan_content, log_content, instructor_id, youth_male, youth_female, other_male, other_female, qr_token, saem_instructors(name)",
    )
    .eq("round_id", roundId)
    .order("session_date", { ascending: true, nullsFirst: false })
    .order("session_no", { ascending: true });
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as (Record<string, unknown> & { saem_instructors: { name: string } | { name: string }[] | null })[]).map(
    (s) => {
      const ins = Array.isArray(s.saem_instructors) ? s.saem_instructors[0] : s.saem_instructors;
      return {
        id: String(s.id),
        round_id: String(s.round_id),
        session_no: num(s.session_no),
        session_date: (s.session_date as string | null) ?? null,
        time_start: s.time_start ? String(s.time_start).slice(0, 5) : null,
        time_end: s.time_end ? String(s.time_end).slice(0, 5) : null,
        place: (s.place as string | null) ?? null,
        plan_content: (s.plan_content as string | null) ?? null,
        log_content: (s.log_content as string | null) ?? null,
        instructor_id: (s.instructor_id as string | null) ?? null,
        instructor_name: ins?.name ?? null,
        youth_male: s.youth_male === null ? null : num(s.youth_male),
        youth_female: s.youth_female === null ? null : num(s.youth_female),
        other_male: s.other_male === null ? null : num(s.other_male),
        other_female: s.other_female === null ? null : num(s.other_female),
        qr_token: (s.qr_token as string | null) ?? null,
      };
    },
  );
}

// 기관 고르기 — 사용 중인 거래처(비공개 거래처는 빼고).
export async function loadPartnerOptions(): Promise<PartnerOption[]> {
  const { data, error } = await supabaseAdmin
    .from("business_partners")
    .select("id, name, category")
    .eq("is_active", true)
    .eq("is_private", false)
    .order("name")
    .limit(2000);
  if (error) throw new Error(error.message);
  return ((data ?? []) as { id: string; name: string; category: string | null }[]).map((p) => ({
    id: p.id,
    name: p.name,
    category: p.category ?? "",
  }));
}

// 강사 고르기 — 동래샘들 강사(활동 중). 이름만 씁니다(연락처·계좌는 읽지 않음).
export async function loadInstructorOptions(): Promise<InstructorOption[]> {
  const { data, error } = await supabaseAdmin
    .from("saem_instructors")
    .select("id, name, status")
    .order("name")
    .limit(2000);
  if (error) throw new Error(error.message);
  return ((data ?? []) as { id: string; name: string; status: string | null }[]).map((i) => ({
    id: i.id,
    name: i.name,
    kind: i.status === "active" ? "강사" : "강사(활동 안 함)",
  }));
}

// ---------------------------------------------------------------------
// 회차 쓰기
// ---------------------------------------------------------------------
type Patch = Record<string, unknown>;

async function roundPatch(input: RoundInput): Promise<Patch | string> {
  const title = textOrNull(input.title);
  if (!title) return "회차 제목을 입력하세요.";
  if (!isCountMode(input.count_mode)) return "명단형/인원수형을 고르세요.";
  const start = dateOrNull(input.start_date);
  const end = dateOrNull(input.end_date) ?? start;
  if (start && end && end < start) return "끝 날짜가 시작 날짜보다 앞입니다.";
  const nums: Record<string, number | null> = {};
  for (const k of ["planned_participants", "unit_fee", "planned_revenue", "planned_expense"] as const) {
    const n = intOrNull(input[k]);
    if (n === undefined) return "숫자 칸에 0 이상의 숫자만 넣으세요.";
    nums[k] = n;
  }
  let partnerId = input.partner_id && isUuid(input.partner_id) ? input.partner_id : null;
  let partnerName = textOrNull(input.partner_name);
  if (partnerId) {
    const { data, error } = await supabaseAdmin
      .from("business_partners")
      .select("id, name, is_private")
      .eq("id", partnerId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const p = data as { id: string; name: string; is_private: boolean } | null;
    if (!p || p.is_private) partnerId = null;
    else partnerName = partnerName ?? p.name;
  }
  const patch: Patch = {
    title,
    start_date: start,
    end_date: end,
    place: textOrNull(input.place),
    partner_id: partnerId,
    partner_name: partnerName,
    target_text: textOrNull(input.target_text),
    count_mode: input.count_mode,
    ...nums,
  };
  if (input.status !== undefined) {
    if (!isRoundStatus(input.status)) return "상태가 올바르지 않습니다.";
    patch.status = input.status;
  }
  if (input.note !== undefined) patch.note = textOrNull(input.note);
  return patch;
}

export async function createRoundRow(
  actor: BusinessProgramActor,
  programYearId: string,
  input: RoundInput,
): Promise<{ id: string } | { error: string }> {
  if (!isUuid(programYearId)) return { error: "연도별 사업을 찾을 수 없습니다." };
  const owner = await loadRoundOwner(programYearId);
  if (!owner) return { error: "연도별 사업을 찾을 수 없습니다." };
  const patch = await roundPatch(input);
  if (typeof patch === "string") return { error: patch };
  // 회차 번호 = 이 사업의 마지막 번호 + 1.
  const { data: last, error: lastErr } = await supabaseAdmin
    .from("business_rounds")
    .select("round_no")
    .eq("program_year_id", programYearId)
    .order("round_no", { ascending: false, nullsFirst: false })
    .limit(1);
  if (lastErr) throw new Error(lastErr.message);
  const nextNo = num((last as { round_no: number | null }[] | null)?.[0]?.round_no) + 1;
  // 만족도 양식 기본값 = 표준 양식(is_default).
  const { data: tpl } = await supabaseAdmin
    .from("business_survey_templates")
    .select("id")
    .eq("is_default", true)
    .eq("is_active", true)
    .limit(1);
  const row = {
    ...patch,
    program_year_id: programYearId,
    round_no: nextNo,
    survey_template_id: (tpl as { id: string }[] | null)?.[0]?.id ?? null,
    created_by: actor.name,
  };
  const { data, error } = await supabaseAdmin.from("business_rounds").insert(row).select("*").single();
  if (error) throw new Error(error.message);
  const after = data as Record<string, unknown>;
  await writeYearAudit({
    actor,
    action: "business_round.create",
    table: "business_rounds",
    id: String(after.id),
    summary: `회차 추가: ${owner.fiscal_year} '${owner.program_name}' ${nextNo}회차 '${String(after.title)}'`,
    before: null,
    after,
  });
  return { id: String(after.id) };
}

export async function updateRoundRow(actor: BusinessProgramActor, id: string, input: RoundInput): Promise<string | null> {
  const before = isUuid(id) ? await loadRow("business_rounds", id) : null;
  if (!before) return "회차를 찾을 수 없습니다.";
  const patch = await roundPatch(input);
  if (typeof patch === "string") return patch;
  // 인원수형 → 명단형 등 바꿀 때도 이미 쌓인 자료(명단·숫자)는 지우지 않습니다(보기만 바뀜).
  const { data, error } = await supabaseAdmin
    .from("business_rounds")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  await writeYearAudit({
    actor,
    action: "business_round.update",
    table: "business_rounds",
    id,
    summary: `회차 수정: '${String(patch.title)}'`,
    before,
    after: data,
  });
  return null;
}

// 회차 삭제 — 일정·명단·출석·사진 기록·만족도 응답이 함께 지워집니다(FK cascade).
//   연결된 결의서·결재 문서는 지우지 않고 round_id 만 비웁니다. 사진 파일은 호출한 쪽이 지웁니다.
export async function deleteRoundRow(actor: BusinessProgramActor, id: string): Promise<{ photoPaths: string[] } | { error: string }> {
  const before = isUuid(id) ? await loadRow("business_rounds", id) : null;
  if (!before) return { error: "회차를 찾을 수 없습니다." };
  const { data: photos, error: pErr } = await supabaseAdmin
    .from("business_round_photos")
    .select("storage_path")
    .eq("round_id", id);
  if (pErr) throw new Error(pErr.message);
  for (const t of ["finance_expenditures", "finance_revenues", "approval_documents"]) {
    const { error } = await supabaseAdmin.from(t).update({ round_id: null }).eq("round_id", id);
    if (error) throw new Error(error.message);
  }
  const { error } = await supabaseAdmin.from("business_rounds").delete().eq("id", id);
  if (error) {
    if (error.code === "23503") return { error: "다른 기록이 이 회차를 참조하고 있어 지울 수 없습니다." };
    throw new Error(error.message);
  }
  await writeYearAudit({
    actor,
    action: "business_round.delete",
    table: "business_rounds",
    id,
    summary: `회차 삭제: '${String(before.title)}' (일정·명단·출석·사진·만족도 응답 함께 삭제)`,
    before,
    after: null,
  });
  const files = (photos ?? []) as { storage_path: string }[];
  const consent = Array.isArray(before.photo_consent_files) ? (before.photo_consent_files as ConsentFile[]) : [];
  return { photoPaths: [...files.map((p) => p.storage_path), ...consent.map((f) => f.path)].filter(Boolean) };
}

// ---------------------------------------------------------------------
// 세부 일정
// ---------------------------------------------------------------------
async function sessionPatch(input: SessionInput): Promise<Patch | string> {
  const patch: Patch = {
    session_date: dateOrNull(input.session_date),
    time_start: timeOrNull(input.time_start),
    time_end: timeOrNull(input.time_end),
    place: textOrNull(input.place),
    plan_content: textOrNull(input.plan_content),
    log_content: textOrNull(input.log_content),
    instructor_id: null,
  };
  if (patch.time_start && patch.time_end && String(patch.time_end) < String(patch.time_start))
    return "끝 시간이 시작 시간보다 앞입니다.";
  if (input.instructor_id && isUuid(input.instructor_id)) {
    const { data, error } = await supabaseAdmin.from("saem_instructors").select("id").eq("id", input.instructor_id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return "강사를 찾을 수 없습니다.";
    patch.instructor_id = input.instructor_id;
  }
  for (const k of ["youth_male", "youth_female", "other_male", "other_female"] as const) {
    const n = intOrNull(input[k]);
    if (n === undefined) return "인원 칸에는 0 이상의 숫자만 넣으세요.";
    patch[k] = n;
  }
  return patch;
}

export async function createSessionRow(roundId: string, input: SessionInput): Promise<{ id: string } | { error: string }> {
  const round = await loadRound(roundId);
  if (!round) return { error: "회차를 찾을 수 없습니다." };
  const patch = await sessionPatch(input);
  if (typeof patch === "string") return { error: patch };
  const { data: last, error: lastErr } = await supabaseAdmin
    .from("business_round_sessions")
    .select("session_no")
    .eq("round_id", roundId)
    .order("session_no", { ascending: false })
    .limit(1);
  if (lastErr) throw new Error(lastErr.message);
  const nextNo = num((last as { session_no: number }[] | null)?.[0]?.session_no) + 1;
  const { data, error } = await supabaseAdmin
    .from("business_round_sessions")
    .insert({ ...patch, round_id: roundId, session_no: nextNo })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  await touchRound(roundId);
  return { id: String((data as { id: string }).id) };
}

export async function updateSessionRow(roundId: string, sessionId: string, input: SessionInput): Promise<string | null> {
  const patch = await sessionPatch(input);
  if (typeof patch === "string") return patch;
  const { data, error } = await supabaseAdmin
    .from("business_round_sessions")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", sessionId)
    .eq("round_id", roundId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) return "일정을 찾을 수 없습니다.";
  await touchRound(roundId);
  return null;
}

export async function deleteSessionRow(actor: BusinessProgramActor, roundId: string, sessionId: string): Promise<string | null> {
  const before = isUuid(sessionId) ? await loadRow("business_round_sessions", sessionId) : null;
  if (!before || String(before.round_id) !== roundId) return "일정을 찾을 수 없습니다.";
  const { count } = await supabaseAdmin
    .from("business_attendance")
    .select("id", { count: "exact", head: true })
    .eq("session_id", sessionId);
  const { error } = await supabaseAdmin.from("business_round_sessions").delete().eq("id", sessionId);
  if (error) throw new Error(error.message);
  await writeYearAudit({
    actor,
    action: "business_round_session.delete",
    table: "business_round_sessions",
    id: sessionId,
    summary: `회차 일정 삭제: ${String(before.session_date ?? "날짜 없음")} ${before.session_no}번째${count ? ` (출석 ${count}건 함께 삭제)` : ""}`,
    before,
    after: null,
  });
  await touchRound(roundId);
  return null;
}

export async function touchRound(roundId: string): Promise<void> {
  await supabaseAdmin.from("business_rounds").update({ updated_at: new Date().toISOString() }).eq("id", roundId);
}

// ---------------------------------------------------------------------
// 돈·문서 — 결의서(수입·지출)·결재 문서 연결
//   '같은 사업' = 문서의 business_program_id 가 이 회차 사업의 등록부 id 이고 회계연도가 같음.
// ---------------------------------------------------------------------
const EXP_STATUS: Record<string, string> = {
  draft: "작성 중",
  cause_pending: "원인행위 결재 중",
  cause_approved: "원인행위 승인",
  payment_pending: "지급 결재 중",
  approved: "승인",
  paid: "지급 완료",
  rejected: "반려",
  canceled: "취소",
};
const REV_STATUS: Record<string, string> = {
  draft: "작성 중",
  pending: "결재 중",
  approved: "승인",
  deposited: "입금 완료",
  rejected: "반려",
  canceled: "취소",
};
const DOC_STATUS: Record<string, string> = {
  draft: "작성 중",
  pending: "결재 중",
  approved: "승인",
  rejected: "반려",
  withdrawn: "회수",
  canceled: "취소",
};

export type RoundDocs = { linked: RoundDoc[]; candidates: RoundDoc[] };

export async function loadRoundDocs(round: Round, owner: RoundOwner): Promise<RoundDocs> {
  // 이 회차에 붙은 문서 + 같은 사업·연도에서 아직 어느 회차에도 안 붙은 문서.
  const orFilter = `round_id.eq.${round.id},and(business_program_id.eq.${owner.program_id},fiscal_year.eq.${owner.fiscal_year},round_id.is.null)`;
  const [exp, rev, docs] = await Promise.all([
    supabaseAdmin
      .from("finance_expenditures")
      .select("id, summary, amount, status, initiated_on, resolution_no, round_id")
      .or(orFilter)
      .order("initiated_on", { ascending: false, nullsFirst: false })
      .limit(500),
    supabaseAdmin
      .from("finance_revenues")
      .select("id, summary, amount, status, initiated_on, resolution_no, round_id")
      .or(orFilter)
      .order("initiated_on", { ascending: false, nullsFirst: false })
      .limit(500),
    supabaseAdmin
      .from("approval_documents")
      .select("id, title, status, submitted_at, created_at, doc_no_label, round_id")
      .or(orFilter)
      .order("created_at", { ascending: false })
      .limit(500),
  ]);
  for (const r of [exp, rev, docs]) if (r.error) throw new Error(r.error.message);
  const all: RoundDoc[] = [
    ...((exp.data ?? []) as Record<string, unknown>[]).map(
      (d): RoundDoc => ({
        kind: "expenditure",
        id: String(d.id),
        title: String(d.summary ?? "(적요 없음)"),
        amount: d.amount === null ? null : num(d.amount),
        status: EXP_STATUS[String(d.status)] ?? String(d.status),
        date: (d.initiated_on as string | null) ?? null,
        no: d.resolution_no ? `제${d.resolution_no}호` : null,
        round_id: (d.round_id as string | null) ?? null,
      }),
    ),
    ...((rev.data ?? []) as Record<string, unknown>[]).map(
      (d): RoundDoc => ({
        kind: "revenue",
        id: String(d.id),
        title: String(d.summary ?? "(적요 없음)"),
        amount: d.amount === null ? null : num(d.amount),
        status: REV_STATUS[String(d.status)] ?? String(d.status),
        date: (d.initiated_on as string | null) ?? null,
        no: d.resolution_no ? `제${d.resolution_no}호` : null,
        round_id: (d.round_id as string | null) ?? null,
      }),
    ),
    ...((docs.data ?? []) as Record<string, unknown>[]).map(
      (d): RoundDoc => ({
        kind: "approval",
        id: String(d.id),
        title: String(d.title ?? "(제목 없음)"),
        amount: null,
        status: DOC_STATUS[String(d.status)] ?? String(d.status),
        date: String(d.submitted_at ?? d.created_at ?? "").slice(0, 10) || null,
        no: (d.doc_no_label as string | null) ?? null,
        round_id: (d.round_id as string | null) ?? null,
      }),
    ),
  ];
  return {
    linked: all.filter((d) => d.round_id === round.id),
    candidates: all.filter((d) => d.round_id === null),
  };
}

const DOC_TABLE: Record<RoundDocKind, string> = {
  expenditure: "finance_expenditures",
  revenue: "finance_revenues",
  approval: "approval_documents",
};

export function isRoundDocKind(v: unknown): v is RoundDocKind {
  return v === "expenditure" || v === "revenue" || v === "approval";
}

// 연결(link=true)·해제(false). 연결은 같은 사업·같은 연도 문서이고 다른 회차에 안 붙은 것만.
export async function setRoundDocLink(
  actor: BusinessProgramActor,
  round: Round,
  owner: RoundOwner,
  kind: RoundDocKind,
  docId: string,
  link: boolean,
): Promise<string | null> {
  if (!isUuid(docId)) return "문서를 찾을 수 없습니다.";
  const table = DOC_TABLE[kind];
  const { data, error } = await supabaseAdmin
    .from(table)
    .select("id, business_program_id, fiscal_year, round_id")
    .eq("id", docId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const d = data as { id: string; business_program_id: string | null; fiscal_year: number | null; round_id: string | null } | null;
  if (!d) return "문서를 찾을 수 없습니다.";
  if (link) {
    if (d.business_program_id !== owner.program_id || d.fiscal_year !== owner.fiscal_year)
      return "같은 사업·같은 연도 문서만 연결할 수 있습니다.";
    if (d.round_id && d.round_id !== round.id) return "이미 다른 회차에 연결된 문서입니다.";
  } else if (d.round_id !== round.id) {
    return "이 회차에 연결된 문서가 아닙니다.";
  }
  const { error: upErr } = await supabaseAdmin
    .from(table)
    .update({ round_id: link ? round.id : null })
    .eq("id", docId);
  if (upErr) throw new Error(upErr.message);
  await writeYearAudit({
    actor,
    action: link ? "business_round.doc_link" : "business_round.doc_unlink",
    table,
    id: docId,
    summary: `회차 '${round.title}' 문서 ${link ? "연결" : "해제"}(${kind})`,
    before: { round_id: d.round_id },
    after: { round_id: link ? round.id : null },
  });
  return null;
}

// =====================================================================
// 명단(B 단계) — business_participants
// =====================================================================
const PARTICIPANT_COLS =
  "id, name, gender, school_level, school, grade, class_no, student_no, birth_year, is_youth, source, import_batch_id, note, sort_order, created_at";

function toParticipant(r: Record<string, unknown>): RoundParticipant {
  return {
    id: String(r.id),
    name: String(r.name ?? ""),
    gender: r.gender === "M" || r.gender === "F" ? r.gender : null,
    school_level: isSchoolLevel(r.school_level) ? r.school_level : null,
    school: (r.school as string | null) ?? null,
    grade: (r.grade as string | null) ?? null,
    class_no: (r.class_no as string | null) ?? null,
    student_no: (r.student_no as string | null) ?? null,
    birth_year: r.birth_year === null || r.birth_year === undefined ? null : num(r.birth_year),
    is_youth: r.is_youth !== false,
    source: String(r.source ?? "manual"),
    import_batch_id: (r.import_batch_id as string | null) ?? null,
    note: (r.note as string | null) ?? null,
    sort_order: num(r.sort_order),
    created_at: String(r.created_at ?? ""),
  };
}

export async function loadParticipants(roundId: string): Promise<RoundParticipant[]> {
  const out: RoundParticipant[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseAdmin
      .from("business_participants")
      .select(PARTICIPANT_COLS)
      .eq("round_id", roundId)
      .order("created_at")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    const list = ((data ?? []) as Record<string, unknown>[]).map(toParticipant);
    out.push(...list);
    if (list.length < 1000) break;
  }
  return out.sort(compareParticipants);
}

const thisYearKst = () => Number(kstTodayYmd().slice(0, 4));

// 엑셀 묶음 저장 — 한 번에 같은 import_batch_id. 화면이 보낸 값은 normalizeDraft 로 다시 정리합니다.
export async function insertParticipantsBatch(
  actor: BusinessProgramActor,
  roundId: string,
  rows: unknown[],
  source: "excel" | "manual",
): Promise<{ count: number; batchId: string | null } | { error: string }> {
  const round = await loadRound(roundId);
  if (!round) return { error: "회차를 찾을 수 없습니다." };
  if (!Array.isArray(rows) || rows.length === 0) return { error: "저장할 사람이 없습니다." };
  if (rows.length > MAX_ROSTER_ROWS) return { error: `한 번에 ${MAX_ROSTER_ROWS}명까지 올릴 수 있습니다.` };
  const year = thisYearKst();
  const drafts: ParticipantDraft[] = [];
  for (const r of rows) {
    const d = normalizeDraft(r, year);
    if (typeof d === "string") return { error: d };
    drafts.push(d);
  }
  const { data: last } = await supabaseAdmin
    .from("business_participants")
    .select("sort_order")
    .eq("round_id", roundId)
    .order("sort_order", { ascending: false })
    .limit(1);
  const base = num((last as { sort_order: number }[] | null)?.[0]?.sort_order);
  const batchId = source === "excel" ? crypto.randomUUID() : null;
  const insert = drafts.map((d, i) => ({
    ...d,
    round_id: roundId,
    source,
    import_batch_id: batchId,
    sort_order: base + i + 1,
  }));
  for (let i = 0; i < insert.length; i += 500) {
    const { error } = await supabaseAdmin.from("business_participants").insert(insert.slice(i, i + 500));
    if (error) {
      // 앞 묶음이 들어갔으면 같은 batch 로 지워 되돌립니다.
      if (batchId) await supabaseAdmin.from("business_participants").delete().eq("import_batch_id", batchId);
      throw new Error(error.message);
    }
  }
  await writeYearAudit({
    actor,
    action: source === "excel" ? "business_round.roster_import" : "business_round.participant_add",
    table: "business_participants",
    id: batchId ?? roundId,
    summary: `회차 '${round.title}' 명단 ${source === "excel" ? "엑셀 올림" : "추가"} ${drafts.length}명`,
    before: null,
    after: { round_id: roundId, count: drafts.length, import_batch_id: batchId },
  });
  await touchRound(roundId);
  return { count: drafts.length, batchId };
}

export async function updateParticipantRow(
  actor: BusinessProgramActor,
  roundId: string,
  participantId: string,
  input: unknown,
  note: string | null,
): Promise<string | null> {
  const d = normalizeDraft(input, thisYearKst());
  if (typeof d === "string") return d;
  const { data, error } = await supabaseAdmin
    .from("business_participants")
    .update({ ...d, note: textOrNull(note) })
    .eq("id", participantId)
    .eq("round_id", roundId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) return "참여자를 찾을 수 없습니다.";
  void actor;
  return null;
}

// 한 사람 또는 엑셀 묶음 하나를 지웁니다(출석·만족도 연결도 함께 — FK cascade / set null).
export async function deleteParticipantsRows(
  actor: BusinessProgramActor,
  roundId: string,
  target: { participantId: string } | { batchId: string },
): Promise<{ count: number } | { error: string }> {
  const round = await loadRound(roundId);
  if (!round) return { error: "회차를 찾을 수 없습니다." };
  let q = supabaseAdmin.from("business_participants").delete().eq("round_id", roundId);
  if ("participantId" in target) {
    if (!isUuid(target.participantId)) return { error: "참여자를 찾을 수 없습니다." };
    q = q.eq("id", target.participantId);
  } else {
    if (!isUuid(target.batchId)) return { error: "올린 묶음을 찾을 수 없습니다." };
    q = q.eq("import_batch_id", target.batchId);
  }
  const { data, error } = await q.select("id, name");
  if (error) throw new Error(error.message);
  const n = (data ?? []).length;
  if (n === 0) return { error: "지울 사람을 찾지 못했습니다." };
  await writeYearAudit({
    actor,
    action: "business_round.participant_delete",
    table: "business_participants",
    id: "participantId" in target ? target.participantId : target.batchId,
    summary: `회차 '${round.title}' 명단 ${n}명 삭제${"batchId" in target ? "(엑셀 묶음)" : ""}`,
    before: { count: n },
    after: null,
  });
  await touchRound(roundId);
  return { count: n };
}

// =====================================================================
// 출석 — business_attendance (unique(session_id, participant_id))
// =====================================================================
export async function loadAttendance(sessionIds: string[]): Promise<AttendanceMark[]> {
  if (sessionIds.length === 0) return [];
  const out: AttendanceMark[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseAdmin
      .from("business_attendance")
      .select("session_id, participant_id, status, method, checked_at, checked_by")
      .in("session_id", sessionIds)
      .order("checked_at")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    const list = (data ?? []) as AttendanceMark[];
    out.push(...list);
    if (list.length < 1000) break;
  }
  return out;
}

// 수동 출석 저장 — status 가 null 이면 그 사람 기록을 지웁니다(체크 해제).
export async function saveAttendanceRows(
  actor: BusinessProgramActor,
  roundId: string,
  sessionId: string,
  marks: { participant_id: string; status: string | null }[],
): Promise<{ saved: number; cleared: number } | { error: string }> {
  const { data: s, error: sErr } = await supabaseAdmin
    .from("business_round_sessions")
    .select("id, round_id")
    .eq("id", sessionId)
    .maybeSingle();
  if (sErr) throw new Error(sErr.message);
  if (!s || (s as { round_id: string }).round_id !== roundId) return { error: "일정을 찾을 수 없습니다." };
  const { data: ps, error: pErr } = await supabaseAdmin.from("business_participants").select("id").eq("round_id", roundId);
  if (pErr) throw new Error(pErr.message);
  const valid = new Set(((ps ?? []) as { id: string }[]).map((p) => p.id));
  const upserts: Record<string, unknown>[] = [];
  const clears: string[] = [];
  const now = new Date().toISOString();
  for (const m of Array.isArray(marks) ? marks : []) {
    if (!valid.has(m.participant_id)) continue;
    if (m.status === null) clears.push(m.participant_id);
    else if (isAttendanceStatus(m.status))
      upserts.push({
        session_id: sessionId,
        participant_id: m.participant_id,
        status: m.status,
        method: "manual",
        checked_at: now,
        checked_by: actor.name,
      });
  }
  for (let i = 0; i < upserts.length; i += 500) {
    const { error } = await supabaseAdmin
      .from("business_attendance")
      .upsert(upserts.slice(i, i + 500), { onConflict: "session_id,participant_id" });
    if (error) throw new Error(error.message);
  }
  for (let i = 0; i < clears.length; i += 300) {
    const { error } = await supabaseAdmin
      .from("business_attendance")
      .delete()
      .eq("session_id", sessionId)
      .in("participant_id", clears.slice(i, i + 300));
    if (error) throw new Error(error.message);
  }
  await touchRound(roundId);
  return { saved: upserts.length, cleared: clears.length };
}

// QR 토큰 — 일정마다 하나(UNIQUE). renew 면 새로 만들어 예전 QR 을 못 쓰게 합니다.
export async function ensureSessionQrToken(roundId: string, sessionId: string, renew: boolean): Promise<{ token: string } | { error: string }> {
  const { data, error } = await supabaseAdmin
    .from("business_round_sessions")
    .select("id, round_id, qr_token")
    .eq("id", sessionId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const s = data as { id: string; round_id: string; qr_token: string | null } | null;
  if (!s || s.round_id !== roundId) return { error: "일정을 찾을 수 없습니다." };
  if (s.qr_token && !renew) return { token: s.qr_token };
  const token = randomToken();
  const { error: upErr } = await supabaseAdmin.from("business_round_sessions").update({ qr_token: token }).eq("id", sessionId);
  if (upErr) throw new Error(upErr.message);
  return { token };
}

export function randomToken(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString("base64url");
}

// ---------------------------------------------------------------------
// QR 출석(로그인 없음) — app/check-in 이 씁니다.
//   처음에는 명단을 내보내지 않습니다. 성·이름 첫 글자(1~2글자)를 넣으면 그 글자로 시작하는 사람만,
//   이름은 가려서(홍*동) 학년·반과 함께 돌려줍니다. 전체 이름·생년·학교 등은 내보내지 않습니다.
// ---------------------------------------------------------------------
export type CheckInInfo =
  | { ok: false; reason: string }
  | { ok: true; roundTitle: string; programName: string; sessionDate: string; timeText: string; hasPeople: boolean };

export type CheckInMatch = { id: string; masked: string; hint: string };

async function sessionByToken(token: string) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const { data, error } = await supabaseAdmin
    .from("business_round_sessions")
    .select("id, round_id, session_date, time_start, time_end")
    .eq("qr_token", token)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as { id: string; round_id: string; session_date: string | null; time_start: string | null; time_end: string | null } | null;
}

// 토큰 → 오늘 쓸 수 있는 일정·회차. 안 되면 이유.
type OpenCheckIn =
  | { reason: string }
  | {
      s: { id: string; round_id: string; session_date: string; time_start: string | null; time_end: string | null };
      round: Round;
    };

async function openCheckIn(token: string): Promise<OpenCheckIn> {
  const s = await sessionByToken(token);
  if (!s) return { reason: "출석 QR 을 찾을 수 없습니다. 담당 선생님께 새 QR 을 받아 주세요." };
  if (s.session_date !== kstTodayYmd())
    return {
      reason: s.session_date
        ? `이 QR 은 ${s.session_date.replaceAll("-", ".")} 하루만 쓸 수 있습니다.`
        : "이 일정에 날짜가 없어 QR 출석을 쓸 수 없습니다.",
    };
  const round = await loadRound(s.round_id);
  if (!round || round.status === "cancelled") return { reason: "운영하지 않는 회차입니다." };
  return { s: { ...s, session_date: s.session_date as string }, round }; // 위에서 오늘 날짜와 같음을 확인
}

export async function loadCheckIn(token: string): Promise<CheckInInfo> {
  const o = await openCheckIn(token);
  if ("reason" in o) return { ok: false, reason: o.reason };
  const { s, round } = o;
  const owner = await loadRoundOwner(round.program_year_id);
  const { count } = await supabaseAdmin
    .from("business_participants")
    .select("id", { count: "exact", head: true })
    .eq("round_id", round.id);
  return {
    ok: true,
    roundTitle: round.title,
    programName: owner?.program_name ?? "",
    sessionDate: s.session_date,
    timeText: s.time_start ? `${String(s.time_start).slice(0, 5)}~${s.time_end ? String(s.time_end).slice(0, 5) : ""}` : "",
    hasPeople: (count ?? 0) > 0,
  };
}

export async function searchCheckIn(
  token: string,
  query: string,
): Promise<{ ok: true; people: CheckInMatch[] } | { ok: false; reason: string }> {
  const q = normalizeCheckInQuery(query);
  if (!q) return { ok: false, reason: `성 또는 이름 첫 글자(${CHECKIN_QUERY_MAX}글자까지)를 넣어 주세요.` };
  const o = await openCheckIn(token);
  if ("reason" in o) return { ok: false, reason: o.reason };
  const people = (await loadParticipants(o.round.id)).filter((p) => matchesCheckInQuery(p.name, q)).slice(0, 50);
  const rows = people.map((p) => ({ id: p.id, masked: maskName(p.name), hint: gradeClassText({ grade: p.grade, class_no: p.class_no }) }));
  // 가린 이름·학년·반까지 같으면 번호를 더해 구분합니다.
  const seen = new Map<string, number>();
  for (const r of rows) seen.set(`${r.masked}|${r.hint}`, (seen.get(`${r.masked}|${r.hint}`) ?? 0) + 1);
  return {
    ok: true,
    people: rows.map((r, i) =>
      (seen.get(`${r.masked}|${r.hint}`) ?? 0) > 1
        ? { ...r, hint: gradeClassText({ grade: people[i].grade, class_no: people[i].class_no, student_no: people[i].student_no }) }
        : r,
    ),
  };
}

export async function submitCheckIn(token: string, participantId: string): Promise<{ ok: true; already: boolean; masked: string } | { ok: false; reason: string }> {
  const o = await openCheckIn(token);
  if ("reason" in o) return { ok: false, reason: o.reason };
  const s = o.s;
  if (!isUuid(participantId)) return { ok: false, reason: "이름을 다시 골라 주세요." };
  const { data: p, error: pErr } = await supabaseAdmin
    .from("business_participants")
    .select("id, name, round_id")
    .eq("id", participantId)
    .maybeSingle();
  if (pErr) throw new Error(pErr.message);
  const person = p as { id: string; name: string; round_id: string } | null;
  if (!person || person.round_id !== s.round_id) return { ok: false, reason: "명단에 없는 이름입니다." };
  // 같은 사람이 이미 있으면(QR 두 번·직원이 먼저 체크) 그대로 둡니다.
  const { data, error } = await supabaseAdmin
    .from("business_attendance")
    .upsert(
      { session_id: s.id, participant_id: person.id, status: "present", method: "qr", checked_at: new Date().toISOString(), checked_by: null },
      { onConflict: "session_id,participant_id", ignoreDuplicates: true },
    )
    .select("id");
  if (error) throw new Error(error.message);
  return { ok: true, already: (data ?? []).length === 0, masked: maskName(person.name) };
}
