"use server";

import { randomUUID } from "node:crypto";
import { hashPassword } from "@/lib/password";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import {
  signHrDocument,
  removeHrDocuments,
  uploadStampImage,
  STAMP_IMAGE_MIME,
  HR_DOCUMENTS_BUCKET,
  parseEducationInput,
  parseLicenseInput,
  parseCareerInput,
  parseAwardInput,
  normalizeAwardList,
  parseTrainingInput,
  normalizeJudge,
  normalizeExternalJudge,
  normalizeRecruitmentPosting,
  type EmployeeEducation,
  type EmployeeLicense,
  type EmployeeCareer,
  type EmployeeAward,
  type EmployeeTraining,
  type Judge,
  type ExternalJudge,
  type RecruitmentPosting,
} from "@/lib/supabase";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { requireHrAdmin } from "@/app/(app)/hr/actions";
import { isEmployeeDocKey } from "@/lib/employeeDocs";
import { signPayload, verifyPayload } from "@/lib/signedCookie";
import {
  SCREENING_ITEMS,
  SCREENING_MAX,
  isValidScreeningValue,
} from "@/lib/recruitmentScore";
import { getSession } from "@/app/actions";
import {
  APPLICATION_FORM_COLUMNS,
  applicationFilePaths,
  applicationSnapshot,
} from "@/lib/recruitmentApplicationData";
import { isInPostingFolder } from "@/lib/applicantUpload";
import {
  SNAPSHOT_TABLE,
  getApplicationSnapshotData,
  listApplicationSnapshots,
  recordApplicationSnapshot,
  type ApplicationSnapshotEntry,
} from "@/lib/recruitmentSnapshotsServer";
import { checkStatusChange } from "@/lib/recruitmentDecision";
import { parseInterviewSchedule, type InterviewSchedule } from "@/lib/recruitmentInterviewSchedule";

// =====================================================================
// 채용 심사 관리 — /hr/recruitment/[slug]
//   * 관장·부장 권한자만 접근.
//   * 지원자 목록 / 서류 채점 / 최종 집계의 데이터 소스.
// =====================================================================

export type AppStatus =
  | "draft"
  | "submitted"
  | "screening_passed"
  | "screening_failed"
  | "interview_passed"
  | "interview_failed"
  | "final_passed"
  | "final_rejected";

// 주의: "use server" 파일에서는 async 함수만 export 가능합니다.
// 상태 라벨 매핑(APPLICATION_STATUS_LABEL)은 클라이언트 컴포넌트 측에서 정의합니다.

export type AdminPosting = {
  id: string;
  slug: string;
  title: string;
  field: string;
  recruit_count: number;
  status: string;
  application_end: string;
  view_count: number;
  // 면접 개인별 시간 배정(2026-12) — 없으면 null. 장소 기본값은 공고의 면접 장소.
  interview_schedule: InterviewSchedule | null;
  interview_location: string | null;
  // 서류 결과를 지원자 "내 지원서"에 공개한 시각(없으면 비공개).
  screening_result_published_at: string | null;
};

export type RequiredDoc = {
  key: string;
  label: string;
  required: boolean;
};

export type AdminDocLink = {
  key: string;
  label: string;
  url: string | null;
  required: boolean;
};

export type ApplicantHistoryField =
  | "education"
  | "licenses"
  | "career"
  | "awards"
  | "trainings";

export type AdminApplicant = {
  application_id: string;
  applicant_id: string;
  applicant_number: string;
  name: string;
  email: string;
  phone: string;
  birth_date: string;
  gender: "M" | "F" | null;
  address: string | null;
  photo_url: string | null;
  education: EmployeeEducation[];
  // 저장된 형식이 깨져 읽지 못한 이력 칸 — 화면에 "○○ 정보 확인 필요" 표시(그 칸은 빈 목록).
  invalid_fields: ApplicantHistoryField[];
  licenses: EmployeeLicense[];
  career: EmployeeCareer[];
  awards: EmployeeAward[];
  trainings: EmployeeTraining[];
  motivation: string | null;
  self_development: string | null;
  career_summary: string | null;
  philosophy: string | null;
  documents: AdminDocLink[];
  status: AppStatus;
  submitted_at: string | null;
  screening_reject_reason: string | null;
  // 직원 전환 시 연결된 drivers.id (없으면 미전환). 전환 버튼/배지 분기에 사용.
  converted_to_employee_id: string | null;
  // 전환일 표시용 — 전환된 경우 recruitment_applications.updated_at(전환 시점)을 담음.
  //   전환 후에는 이 행이 갱신되지 않으므로 updated_at 이 곧 전환 시각이다. 미전환이면 null.
  converted_at: string | null;
  // 최종 합격 처리일(YYYY-MM-DD) — 직원 전환 때 입사일 기본값.
  hired_at: string | null;
  // 수정 재제출 횟수(0 = 처음 제출본 그대로) · 마지막 제출 시각.
  revision_count: number;
  last_submitted_at: string | null;
  // 지원자가 제출본을 수정 중(아직 다시 제출 전) — 심사는 지금 보이는 제출본 기준.
  editing: boolean;
};

// 상태 변경 기록 한 줄(recruitment_status_logs).
export type StatusLogEntry = {
  id: string;
  application_id: string;
  from_status: string | null;
  to_status: string;
  changed_by: string | null;
  changed_at: string;
  note: string | null;
};

// 수정 재제출 때 보관된 이전 제출본(본문 data 는 내려보내지 않고 목록만).
export type ApplicationVersionEntry = {
  application_id: string;
  version: number;
  submitted_at: string | null;
  replaced_at: string;
};

export type ScoreEntry = {
  id: string;
  application_id: string;
  reviewer_name: string;
  // 서류 = 채점한 관장·부장 이름, 면접 = recruitment_judges.id.
  reviewer_id: string;
  stage: "screening" | "interview";
  total_score: number | null;
  max_score: number;
  is_absent: boolean;
  memo: string | null;
  submitted_at: string | null;
  // 채점 항목 — 단계별 형태가 다릅니다.
  //   screening: { q1_expertise, q2_license, q3_statement }
  //   interview: { q1, q2, q3, q4, signature_data_url }
  scores: Record<string, unknown>;
};

// ---------------------------------------------------------------------
// 정규화 헬퍼
// ---------------------------------------------------------------------
function jsonbToString(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === "string") return v;
  try {
    return JSON.stringify(v);
  } catch {
    return null;
  }
}

function normalizeDocuments(raw: unknown): Record<string, string> {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === "string" && v.trim().length > 0) out[k] = v;
  }
  return out;
}

function normalizeRequiredDocs(raw: unknown): RequiredDoc[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (x): x is Record<string, unknown> =>
        x != null && typeof x === "object" && !Array.isArray(x)
    )
    .map((x) => ({
      key: String(x.key ?? "").trim(),
      label: String(x.label ?? "").trim(),
      required: x.required === true,
    }))
    .filter((d) => d.key.length > 0 && d.label.length > 0);
}

function asAppStatus(raw: unknown): AppStatus {
  const s = String(raw ?? "");
  switch (s) {
    case "draft":
    case "submitted":
    case "screening_passed":
    case "screening_failed":
    case "interview_passed":
    case "interview_failed":
    case "final_passed":
    case "final_rejected":
      return s;
    default:
      return "submitted";
  }
}

// =====================================================================
// 공고 조회 — published 외 상태도 허용 (관리자)
// =====================================================================
export async function getPostingForAdmin(slug: string): Promise<
  | {
      posting: AdminPosting;
      requiredDocs: RequiredDoc[];
    }
  | null
> {
  await requireHrAdmin("recruitment");
  if (!slug) return null;
  const { data, error } = await supabaseAdmin
    .from("recruitment_postings")
    .select(
      "id,slug,title,field,recruit_count,status,application_end,view_count,required_documents,interview_schedule,interview_location,screening_result_published_at"
    )
    .eq("slug", slug)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const r = data as Record<string, unknown>;
  return {
    posting: {
      id: String(r.id ?? ""),
      slug: String(r.slug ?? ""),
      title: String(r.title ?? ""),
      field: String(r.field ?? ""),
      recruit_count: Number(r.recruit_count ?? 0),
      status: String(r.status ?? ""),
      application_end: String(r.application_end ?? ""),
      view_count: Number(r.view_count ?? 0),
      interview_schedule: parseInterviewSchedule(r.interview_schedule),
      interview_location: (r.interview_location as string | null) ?? null,
      screening_result_published_at: (r.screening_result_published_at as string | null) ?? null,
    },
    requiredDocs: normalizeRequiredDocs(r.required_documents),
  };
}

// =====================================================================
// 지원자 목록 — 사진/문서 URL 사전 서명 (1시간 유효)
// =====================================================================
export async function listApplicantsForAdmin(
  slug: string
): Promise<AdminApplicant[]> {
  const adm = await getPostingForAdmin(slug);
  if (!adm) return [];
  const { posting, requiredDocs } = adm;

  const { data: apps, error: aErr } = await supabaseAdmin
    .from("recruitment_applications")
    .select(
      `id, applicant_id, status, submitted_at, screening_reject_reason, converted_to_employee_id, updated_at, hired_at, revision_count, last_submitted_at, edit_draft, ${APPLICATION_FORM_COLUMNS}, person:recruitment_applicants(applicant_number)`
    )
    .eq("posting_id", posting.id)
    // 임시저장(draft) 상태는 노출하지 않음 — 접수 완료된 지원서만.
    .neq("status", "draft")
    .order("submitted_at", { ascending: true });
  if (aErr) throw new Error(aErr.message);
  if (!apps) return [];

  const result: AdminApplicant[] = [];
  for (const row of apps as unknown[]) {
    const r = row as Record<string, unknown>;
    // 2026-12 — 지원서 입력값은 이 공고 지원(recruitment_applications) 행에 있습니다.
    //   카카오 계정 행(person)에서는 접수번호만 가져옵니다.
    const app = r;
    const person = r.person as Record<string, unknown> | null;

    const docMap = normalizeDocuments(app.documents);
    const photoUrl = await signHrDocument(
      (app.photo_url as string | null) ?? null
    );

    // 공고에 정의된 항목 순서로 표시. 정의되지 않은 키가 더 있을 수도 있어 뒤에 추가.
    const documents: AdminDocLink[] = [];
    for (const rd of requiredDocs) {
      documents.push({
        key: rd.key,
        label: rd.label,
        required: rd.required,
        url: docMap[rd.key]
          ? await signHrDocument(docMap[rd.key])
          : null,
      });
    }
    for (const [k, p] of Object.entries(docMap)) {
      if (!requiredDocs.find((d) => d.key === k)) {
        documents.push({
          key: k,
          label: k,
          required: false,
          url: await signHrDocument(p),
        });
      }
    }

    // 지원자 한 명의 이력 데이터(학력·자격증·경력·수상·교육이수)가 깨져도 목록 전체가
    //   멈추지 않게 — 그 칸만 빈 목록 + invalid_fields 로 표시하고 서버 로그에 남깁니다.
    const invalidFields: ApplicantHistoryField[] = [];
    const safeParse = <T,>(
      field: ApplicantHistoryField,
      parse: (raw: string | null) => T[]
    ): T[] => {
      try {
        return parse(jsonbToString(app[field]));
      } catch (e) {
        invalidFields.push(field);
        console.error(
          `[recruitment] ${field} 데이터 형식 오류 — posting=${slug} application=${String(r.id ?? "")}:`,
          (e as Error).message
        );
        return [];
      }
    };

    result.push({
      application_id: String(r.id ?? ""),
      applicant_id: String(r.applicant_id ?? ""),
      applicant_number: String(person?.applicant_number ?? ""),
      name: String(app.name ?? ""),
      email: String(app.email ?? ""),
      phone: String(app.phone ?? ""),
      birth_date: String(app.birth_date ?? ""),
      gender: (app.gender as "M" | "F" | null) ?? null,
      address: (app.address as string | null) ?? null,
      photo_url: photoUrl,
      education: safeParse("education", parseEducationInput),
      licenses: safeParse("licenses", parseLicenseInput),
      career: safeParse("career", parseCareerInput),
      awards: safeParse("awards", parseAwardInput),
      trainings: safeParse("trainings", parseTrainingInput),
      invalid_fields: invalidFields,
      motivation: (app.motivation as string | null) ?? null,
      self_development: (app.self_development as string | null) ?? null,
      career_summary: (app.career_summary as string | null) ?? null,
      philosophy: (app.philosophy as string | null) ?? null,
      documents,
      status: asAppStatus(r.status),
      submitted_at: (r.submitted_at as string | null) ?? null,
      screening_reject_reason:
        (r.screening_reject_reason as string | null) ?? null,
      converted_to_employee_id:
        (r.converted_to_employee_id as string | null) ?? null,
      converted_at:
        r.converted_to_employee_id != null
          ? ((r.updated_at as string | null) ?? null)
          : null,
      hired_at: (r.hired_at as string | null) ?? null,
      revision_count: Number(r.revision_count ?? 0) || 0,
      last_submitted_at: (r.last_submitted_at as string | null) ?? null,
      editing: r.edit_draft != null,
    });
  }
  return result;
}

// =====================================================================
// 공고 전체 점수 — 클라이언트에서 집계/평균 계산.
// =====================================================================
export async function listScoresForPosting(
  slug: string
): Promise<ScoreEntry[]> {
  const adm = await getPostingForAdmin(slug);
  if (!adm) return [];

  const { data: appRows, error: e1 } = await supabaseAdmin
    .from("recruitment_applications")
    .select("id")
    .eq("posting_id", adm.posting.id);
  if (e1) throw new Error(e1.message);
  const ids = (appRows ?? []).map((x) => String((x as { id: unknown }).id));
  if (ids.length === 0) return [];

  const { data, error } = await supabaseAdmin
    .from("recruitment_scores")
    .select("*")
    .in("application_id", ids);
  if (error) throw new Error(error.message);

  return (data ?? []).map((row) => {
    const r = row as Record<string, unknown>;
    const stageRaw = String(r.stage ?? "");
    const stage: ScoreEntry["stage"] =
      stageRaw === "interview" ? "interview" : "screening";
    return {
      id: String(r.id ?? ""),
      application_id: String(r.application_id ?? ""),
      reviewer_name: String(r.reviewer_name ?? ""),
      reviewer_id: String(r.reviewer_id ?? ""),
      stage,
      total_score: r.total_score == null ? null : Number(r.total_score),
      max_score: Number(r.max_score ?? 0),
      is_absent: r.is_absent === true,
      memo: (r.memo as string | null) ?? null,
      submitted_at: (r.submitted_at as string | null) ?? null,
      scores: (r.scores as Record<string, unknown>) ?? {},
    };
  });
}

// =====================================================================
// 서류 채점 저장 — 35점 만점, 기준표 클릭 선택식 세부항목 6종.
//   * 항목 키: degree, gpa, youth_cert, national_cert, statement,
//     career_years (정의는 lib/recruitmentScore SCREENING_ITEMS).
//   * 각 항목은 미선택 또는 정의된 보기 점수만 허용(경력평가는 0년=0점도 정식
//     보기). 미선택은 폼에서 빈 값("")으로 와 0 으로 합산되며, 합계는 클라이언트
//     값을 신뢰하지 않고 서버에서 6개 합으로 재계산.
//   * 로그인한 관장/부장 이름을 reviewer_name 으로 자동 채움.
// =====================================================================
export async function saveScreeningScore(
  formData: FormData
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const me = await requireHrAdmin("recruitment");
    // 2026-12 — 서류 합격 잠금의 기준이 'M0 중 1명의 서류 점수' 이므로 입력도 M0 만.
    if (!me.isM0) {
      return { ok: false, message: "서류 점수는 관장·부장만 입력할 수 있습니다." };
    }
    const slug = String(formData.get("slug") ?? "").trim();
    const applicationId = String(formData.get("application_id") ?? "").trim();
    if (!applicationId)
      return { ok: false, message: "application_id가 누락되었습니다." };

    // 지원자-공고 소속 검증 — application_id 가 이 공고(slug)의 지원서인지 확인.
    //   requireHrAdmin 직후·저장 전. (saveInterviewScore 와 동일 패턴)
    const adm = await getPostingForAdmin(slug);
    if (!adm) return { ok: false, message: "공고를 찾을 수 없습니다." };
    const { data: appRow, error: appErr } = await supabaseAdmin
      .from("recruitment_applications")
      .select("id, posting_id")
      .eq("id", applicationId)
      .maybeSingle();
    if (appErr) throw new Error(appErr.message);
    if (
      !appRow ||
      String((appRow as { posting_id?: unknown }).posting_id) !==
        adm.posting.id
    ) {
      return { ok: false, message: "이 공고의 지원자가 아닙니다." };
    }

    // 6개 세부항목을 각각 검증(미선택=0 또는 정의된 보기 점수) 후 합산.
    const scores: Record<string, number> = {};
    let total = 0;
    for (const item of SCREENING_ITEMS) {
      const raw = formData.get(item.key);
      const v = raw == null || raw === "" ? 0 : Number(raw);
      if (!isValidScreeningValue(item, v)) {
        return {
          ok: false,
          message: `'${item.title}' 항목의 점수 값이 올바르지 않습니다.`,
        };
      }
      scores[item.key] = v;
      total += v;
    }

    const memoRaw = formData.get("memo");
    const memo =
      typeof memoRaw === "string" && memoRaw.trim().length > 0
        ? memoRaw.trim()
        : null;

    const { error } = await supabaseAdmin.from("recruitment_scores").upsert(
      {
        application_id: applicationId,
        stage: "screening",
        // 충돌 키는 (application_id, stage, reviewer_id). 서류 채점자는 관장/부장
        // 이므로 reviewer_id = me.name(안정적 식별자). reviewer_name 은 표시용.
        reviewer_name: me.name,
        reviewer_id: me.name,
        scores,
        total_score: total,
        max_score: SCREENING_MAX,
        is_absent: false,
        memo,
        submitted_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "application_id,stage,reviewer_id" }
    );
    if (error) throw new Error(error.message);

    if (slug) revalidatePath(`/hr/recruitment/${slug}`);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "채점 저장 중 오류가 발생했습니다.",
    };
  }
}

// =====================================================================
// 지원자 상태 변경 (서류·면접·최종 합격/불합격)
// =====================================================================
export async function updateApplicationStatus(
  applicationId: string,
  status: AppStatus,
  slug: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const me = await requireHrAdmin("recruitment");
    if (!applicationId)
      return { ok: false, message: "application_id가 누락되었습니다." };
    if (asAppStatus(status) !== status || status === "draft")
      return { ok: false, message: "허용되지 않는 상태입니다." };

    // 지원자-공고 소속 검증 — 이 공고(slug)의 지원서인지.
    const adm = await getPostingForAdmin(slug);
    if (!adm) return { ok: false, message: "공고를 찾을 수 없습니다." };
    const { data: appRow, error: appErr } = await supabaseAdmin
      .from("recruitment_applications")
      .select("id, posting_id, status")
      .eq("id", applicationId)
      .maybeSingle();
    if (appErr) throw new Error(appErr.message);
    const cur = appRow as { posting_id?: unknown; status?: unknown } | null;
    if (!cur || String(cur.posting_id) !== adm.posting.id)
      return { ok: false, message: "이 공고의 지원자가 아닙니다." };
    if (cur.status === "draft")
      return { ok: false, message: "제출되지 않은(작성 중) 지원서입니다." };
    if (cur.status === status) return { ok: true };

    // 잠금 — 서류 합격은 서류 점수, 면접·최종 결정은 배정 위원 전원의 면접 점수.
    const ctx = await loadDecisionContext(adm.posting.id, applicationId);
    const check = checkStatusChange(status, ctx);
    if (!check.ok) return check;

    const nowIso = new Date().toISOString();
    const patch: Record<string, unknown> = {
      status,
      // 상태 변경 기록(트리거 → recruitment_status_logs)의 '누가'.
      status_changed_by: me.name,
      status_changed_at: nowIso,
      status_note: null,
      updated_at: nowIso,
    };
    if (status === "final_passed") {
      patch.hired_at = kstTodayYmd();
    }

    const { error } = await supabaseAdmin
      .from("recruitment_applications")
      .update(patch)
      .eq("id", applicationId);
    if (error) throw new Error(error.message);

    if (slug) revalidatePath(`/hr/recruitment/${slug}`);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "상태 변경 중 오류가 발생했습니다.",
    };
  }
}

// KST 오늘 YYYY-MM-DD.
function kstTodayYmd(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

// 상태 잠금 판단 재료 — 서류 점수 건수, 배정(활성) 면접 위원, 면접 점수 낸 위원.
async function loadDecisionContext(postingId: string, applicationId: string) {
  const [{ data: scoreRows, error: sErr }, { data: judgeRows, error: jErr }] =
    await Promise.all([
      supabaseAdmin
        .from("recruitment_scores")
        .select("stage, reviewer_id, total_score")
        .eq("application_id", applicationId),
      supabaseAdmin
        .from("recruitment_judges")
        .select("id, name, is_active")
        .eq("posting_id", postingId),
    ]);
  if (sErr) throw new Error(sErr.message);
  if (jErr) throw new Error(jErr.message);
  const scores = (scoreRows ?? []) as {
    stage?: unknown;
    reviewer_id?: unknown;
    total_score?: unknown;
  }[];
  return {
    screeningScoreCount: scores.filter(
      (x) => x.stage === "screening" && x.total_score != null
    ).length,
    activeJudges: (
      (judgeRows ?? []) as { id?: unknown; name?: unknown; is_active?: unknown }[]
    )
      .filter((j) => j.is_active !== false)
      .map((j) => ({ id: String(j.id ?? ""), name: String(j.name ?? "") })),
    interviewReviewerIds: scores
      .filter((x) => x.stage === "interview")
      .map((x) => String(x.reviewer_id ?? "")),
  };
}

// =====================================================================
// 심사 화면 보조 — 배정 위원(잠금 표시용) · 상태 변경 기록 · 수정 재제출 이력 목록
// =====================================================================
export async function listActiveJudgesForPosting(
  slug: string
): Promise<{ id: string; name: string }[]> {
  await requireHrAdmin("recruitment");
  const adm = await getPostingForAdmin(slug);
  if (!adm) return [];
  const { data, error } = await supabaseAdmin
    .from("recruitment_judges")
    .select("id, name, is_active, display_order")
    .eq("posting_id", adm.posting.id)
    .order("display_order", { ascending: true });
  if (error) throw new Error(error.message);
  return ((data ?? []) as { id?: unknown; name?: unknown; is_active?: unknown }[])
    .filter((j) => j.is_active !== false)
    .map((j) => ({ id: String(j.id ?? ""), name: String(j.name ?? "") }));
}

async function applicationIdsOfPosting(postingId: string): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from("recruitment_applications")
    .select("id")
    .eq("posting_id", postingId);
  if (error) throw new Error(error.message);
  return ((data ?? []) as { id: unknown }[]).map((x) => String(x.id));
}

export async function listStatusLogsForPosting(
  slug: string
): Promise<StatusLogEntry[]> {
  await requireHrAdmin("recruitment");
  const adm = await getPostingForAdmin(slug);
  if (!adm) return [];
  const ids = await applicationIdsOfPosting(adm.posting.id);
  if (ids.length === 0) return [];
  const { data, error } = await supabaseAdmin
    .from("recruitment_status_logs")
    .select("id, application_id, from_status, to_status, changed_by, changed_at, note")
    .in("application_id", ids)
    .order("changed_at", { ascending: true });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id ?? ""),
    application_id: String(r.application_id ?? ""),
    from_status: (r.from_status as string | null) ?? null,
    to_status: String(r.to_status ?? ""),
    changed_by: (r.changed_by as string | null) ?? null,
    changed_at: String(r.changed_at ?? ""),
    note: (r.note as string | null) ?? null,
  }));
}

export async function listApplicationVersionsForPosting(
  slug: string
): Promise<ApplicationVersionEntry[]> {
  await requireHrAdmin("recruitment");
  const adm = await getPostingForAdmin(slug);
  if (!adm) return [];
  const ids = await applicationIdsOfPosting(adm.posting.id);
  if (ids.length === 0) return [];
  const { data, error } = await supabaseAdmin
    .from("recruitment_application_versions")
    .select("application_id, version, submitted_at, replaced_at")
    .in("application_id", ids)
    .order("version", { ascending: true });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    application_id: String(r.application_id ?? ""),
    version: Number(r.version ?? 0),
    submitted_at: (r.submitted_at as string | null) ?? null,
    replaced_at: String(r.replaced_at ?? ""),
  }));
}

// =====================================================================
// 합격자 → 직원 전환
//   * M0(관장·부장·master) 공유 권한만 실행. requireHrAdmin 통과자가 곧 M0.
//   * final_passed(최종합격) + 미전환(converted_to_employee_id IS NULL) 만 대상.
//   * drivers(계정) → employee_profiles(인사기록) 생성 후 전환 링크 기록.
//   * 지원서 첨부서류 중 직원 서류와 동일 key(diploma/transcript/license/
//     career_cert/award_cert)는 employees/{driverId}/docs/ 로 파일 복사 시도.
//     복사한 파일은 employee_document_files 에 한 행씩(2026-10 — documents jsonb 는
//     롤백용으로만 남아 쓰지 않습니다).
//   * email 은 비워둠 — 출근 시점에 인사기록카드에서 입력(→ 구글 로그인 매칭).
//   * 순서: drivers → 서류복사 → employee_profiles → 링크. 뒤 단계 실패 시 롤백.
// =====================================================================
export async function convertApplicantToEmployee(
  applicationId: string,
  joinDateInput?: string
): Promise<{ ok: true; driverId: string } | { ok: false; message: string }> {
  try {
    const me = await requireHrAdmin("recruitment");
    if (!me.isM0) {
      return { ok: false, message: "직원 전환은 관장·부장만 가능합니다." };
    }
    if (!applicationId) {
      return { ok: false, message: "application_id가 누락되었습니다." };
    }

    // 1) 지원서 조회 — 2026-12 부터 지원서 입력값은 이 행에 있습니다.
    const { data: appRow, error: appErr } = await supabaseAdmin
      .from("recruitment_applications")
      .select(
        `id, posting_id, status, converted_to_employee_id, hired_at, ${APPLICATION_FORM_COLUMNS}`
      )
      .eq("id", applicationId)
      .maybeSingle();
    if (appErr) throw new Error(appErr.message);
    if (!appRow) return { ok: false, message: "지원서를 찾을 수 없습니다." };
    const a = appRow as unknown as Record<string, unknown>;
    const applicant = a;

    // 입사일 — 입력값(YYYY-MM-DD) → 없으면 최종 합격일 → 그래도 없으면 오늘(KST).
    //   인사기록카드 join_date 가 비면 의무교육 대상 판정 등이 늦어지므로 반드시 채웁니다.
    const joinRaw = String(joinDateInput ?? "").trim();
    if (joinRaw && !/^\d{4}-\d{2}-\d{2}$/.test(joinRaw)) {
      return { ok: false, message: "입사일 형식이 올바르지 않습니다(YYYY-MM-DD)." };
    }
    const joinDate =
      joinRaw || String(a.hired_at ?? "").slice(0, 10) || kstTodayYmd();

    // 2) 상태·중복 전환 가드.
    if (asAppStatus(a.status) !== "final_passed") {
      return {
        ok: false,
        message: "최종합격 상태인 지원자만 직원으로 전환할 수 있습니다.",
      };
    }
    if (a.converted_to_employee_id != null) {
      return { ok: false, message: "이미 전환된 합격자입니다." };
    }

    const name = String(applicant.name ?? "").trim();
    if (!name) {
      return { ok: false, message: "지원자 이름이 없어 전환할 수 없습니다." };
    }

    // 3) drivers 새 계정 — 기본 직급 '팀원', 구글 로그인 전용, 재직.
    //    drivers.password 는 NOT NULL 이라 값이 필요하지만 이 계정은 비밀번호
    //    로그인을 쓰지 않는다. SEC-1 이후에는 아무도 원문을 모르는 난수를
    //    "해시로" 넣는다 — 원문이 어디에도 남지 않으므로 bcrypt.compare 가
    //    성공할 수 없고, 비밀번호 로그인이 원천 차단된다(구글 로그인만 가능).
    //    (이전에는 평문 동치 비교를 전제로 앞뒤 공백 트릭을 썼는데, 검증이
    //     해시 기반으로 바뀌었으므로 그 전제에 기대지 않는 방식으로 바꾼다.)
    const placeholderPassword = await hashPassword(
      `google-only-${randomUUID()}${randomUUID()}`,
    );
    const { data: drv, error: drvErr } = await supabaseAdmin
      .from("drivers")
      .insert({
        name,
        rank: "팀원",
        password: placeholderPassword,
        is_active: true,
      })
      .select("id")
      .single();
    if (drvErr || !drv) {
      const msg = drvErr?.message ?? "직원 계정 생성에 실패했습니다.";
      if (/duplicate|unique/i.test(msg)) {
        return {
          ok: false,
          message: `이미 같은 이름('${name}')의 직원이 있습니다. 동명이인은 전환 후 이름을 구분해 주세요.`,
        };
      }
      return { ok: false, message: `직원 계정 생성 실패: ${msg}` };
    }
    const newDriverId = String((drv as { id: unknown }).id);

    // 4) 첨부서류 복사 — 직원 서류와 동일 key 만, 가능한 것만(실패는 건너뜀).
    const applicantDocs = normalizeDocuments(applicant.documents);
    const employeeDocs: Record<string, string> = {};
    for (const [key, oldPath] of Object.entries(applicantDocs)) {
      if (!isEmployeeDocKey(key)) continue;
      const dot = oldPath.lastIndexOf(".");
      const ext = dot >= 0 ? oldPath.slice(dot + 1) : "";
      const newPath = `employees/${newDriverId}/docs/${key}${
        ext ? `.${ext}` : ""
      }`;
      // service_role 로 복사 — Private 버킷의 storage RLS 에서 anon 은 copy
      // 권한이 없어 실패하므로 supabaseAdmin.storage 로 우회한다.
      const { error: copyErr } = await supabaseAdmin.storage
        .from(HR_DOCUMENTS_BUCKET)
        .copy(oldPath, newPath);
      if (!copyErr) employeeDocs[key] = newPath;
    }

    // 4-1) 증명사진 복사 — 지원서 사진을 직원 사진 위치로(있을 때만).
    //   직원 사진 경로 규칙은 uploadProfilePhoto 와 동일: employees/{driverId}/profile-photo.{ext}.
    //   hr-documents 버킷 내 copy. 사진 없는 지원자는 건너뜀(newPhotoPath=null).
    let newPhotoPath: string | null = null;
    const applicantPhoto = (applicant.photo_url as string | null) ?? null;
    if (applicantPhoto) {
      const dot = applicantPhoto.lastIndexOf(".");
      const ext = dot >= 0 ? applicantPhoto.slice(dot + 1) : "";
      const photoPath = `employees/${newDriverId}/profile-photo${
        ext ? `.${ext}` : ""
      }`;
      // service_role 로 복사 — anon 은 Private 버킷 copy 권한이 없어 실패한다.
      const { error: photoErr } = await supabaseAdmin.storage
        .from(HR_DOCUMENTS_BUCKET)
        .copy(applicantPhoto, photoPath);
      if (!photoErr) newPhotoPath = photoPath;
    }

    // 5) employee_profiles 생성 — 지원서 값 복사. 실패 시 driver·복사파일 롤백.
    const genderMap: Record<string, "남" | "여"> = { M: "남", F: "여" };
    const applicantGender = (applicant.gender as string | null) ?? null;
    const profileRow = {
      driver_id: newDriverId,
      name_chinese: (applicant.name_hanja as string | null) ?? null,
      resident_number: null,
      resident_number_enc: null,
      resident_number_mask: null,
      gender: applicantGender ? genderMap[applicantGender] ?? null : null,
      birth_date: (applicant.birth_date as string | null) ?? null,
      address: (applicant.address as string | null) ?? null,
      photo_url: newPhotoPath, // 지원서 증명사진(복사 성공 시), 없으면 null
      email: null, // 출근 시점에 인사기록카드에서 입력
      phone: (applicant.phone as string | null) ?? null,
      join_date: joinDate, // 전환 때 입력(기본 최종 합격일) — 인사기록카드에서 고칠 수 있음
      leave_date: null,
      military_service: null,
      education: applicant.education ?? [],
      family: [],
      licenses: applicant.licenses ?? [],
      career: applicant.career ?? [],
      // awards: 2026-10 부터 employee_profiles.awards 에 넣지 않습니다.
      //   지원서 수상은 아래 7) 에서 hr_awards(외부 수상)로 옮깁니다.
      trainings: applicant.trainings ?? [],
      appointments: [],
      auth_level: null, // 기본 팀원 권한
      updated_at: new Date().toISOString(),
    };
    const { error: profInsErr } = await supabaseAdmin
      .from("employee_profiles")
      .insert(profileRow);
    // 5-1) 복사한 첨부서류 → employee_document_files. 실패하면 인사기록 생성 실패와
    //   똑같이 롤백합니다(파일만 있고 행이 없는 상태를 남기지 않음).
    let profErr = profInsErr;
    const docRows = Object.entries(employeeDocs).map(([doc_key, file_path]) => ({
      driver_id: newDriverId,
      doc_key,
      file_path,
      file_name: null,
      sort_order: 0,
      uploaded_by: "채용 지원서에서 이관",
    }));
    if (!profErr && docRows.length > 0) {
      const { error: docErr } = await supabaseAdmin
        .from("employee_document_files")
        .insert(docRows);
      if (docErr) {
        await supabaseAdmin.from("employee_profiles").delete().eq("driver_id", newDriverId);
        profErr = docErr;
      }
    }
    if (profErr) {
      await supabaseAdmin.from("drivers").delete().eq("id", newDriverId);
      const copied = [
        ...Object.values(employeeDocs),
        ...(newPhotoPath ? [newPhotoPath] : []),
      ];
      if (copied.length > 0) await removeHrDocuments(copied);
      return { ok: false, message: `인사기록 생성 실패: ${profErr.message}` };
    }

    // 6) 전환 링크 기록 — 동시성 가드(아직 미전환인 경우만 갱신).
    const { data: linked, error: linkErr } = await supabaseAdmin
      .from("recruitment_applications")
      .update({
        converted_to_employee_id: newDriverId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", applicationId)
      .is("converted_to_employee_id", null)
      .select("id")
      .maybeSingle();
    if (linkErr || !linked) {
      // 동시 전환 등으로 링크 실패 → 방금 만든 직원·인사기록·복사파일 롤백.
      await supabaseAdmin
        .from("employee_profiles")
        .delete()
        .eq("driver_id", newDriverId);
      await supabaseAdmin.from("drivers").delete().eq("id", newDriverId);
      const copied = [
        ...Object.values(employeeDocs),
        ...(newPhotoPath ? [newPhotoPath] : []),
      ];
      if (copied.length > 0) await removeHrDocuments(copied);
      return {
        ok: false,
        message: linkErr
          ? `전환 기록 실패: ${linkErr.message}`
          : "이미 전환된 합격자입니다.",
      };
    }

    // 7) 지원서 수상 → hr_awards(외부 수상). 전환 자체는 이미 끝났으므로 실패해도
    //    롤백하지 않고 경고만 남깁니다(인사기록카드 수상·포상 탭에서 다시 넣을 수 있음).
    try {
      const awardRows = normalizeAwardList(applicant.awards ?? [])
        .map((w) => ({ w, on: looseYmd(w.date) }))
        .filter(({ w, on }) => w.name && on)
        .map(({ w, on }) => ({
          driver_id: newDriverId,
          award_source: "external",
          awarded_on: on,
          title: w.name,
          awarding_body: w.issuer || null,
          merit_summary: [w.reason, w.note].filter(Boolean).join(" / ") || null,
          created_by: "채용 지원서에서 이관",
        }));
      if (awardRows.length) {
        const { error: awErr } = await supabaseAdmin.from("hr_awards").insert(awardRows);
        if (awErr) console.warn("[convert] 지원서 수상 이관 실패:", awErr.message);
      }
    } catch (e) {
      console.warn("[convert] 지원서 수상 이관 실패:", e instanceof Error ? e.message : e);
    }

    const slug = await slugFromPostingId(String(a.posting_id ?? ""));
    if (slug) revalidatePath(`/hr/recruitment/${slug}`);
    revalidatePath("/hr");
    return { ok: true, driverId: newDriverId };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "직원 전환 중 오류가 발생했습니다.",
    };
  }
}

// =====================================================================
// 서류 불합격 사유 저장 (recruitment_applications.screening_reject_reason)
//   * 상태와 독립적으로 보존 — 합격으로 되돌려도 값은 남기고 화면 표시만 숨김
//     (다시 불합격하면 그대로 복원). 빈 값이면 null 로 정리.
// =====================================================================
export async function saveScreeningRejectReason(
  applicationId: string,
  reason: string,
  slug: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await requireHrAdmin("recruitment");
    if (!applicationId)
      return { ok: false, message: "application_id가 누락되었습니다." };

    const trimmed = reason.trim();
    const { error } = await supabaseAdmin
      .from("recruitment_applications")
      .update({
        screening_reject_reason: trimmed.length > 0 ? trimmed : null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", applicationId);
    if (error) throw new Error(error.message);

    if (slug) revalidatePath(`/hr/recruitment/${slug}`);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "사유 저장 중 오류가 발생했습니다.",
    };
  }
}

// =====================================================================
// 지원자 개인정보 일괄 익명화 (채용 종료 후 PII 정리)
//   * 2026-12 — 이 공고의 지원서(recruitment_applications 행)만 대상입니다.
//     같은 사람이 다른 공고에 낸 지원서는 건드리지 않습니다.
//   * 지원서 입력값(인적사항·이력·자기소개·동의 서명·수정 중 내용)을 비우고
//     수정 재제출 이력(recruitment_application_versions)의 본문도 비웁니다.
//   * applications.converted_to_employee_id 가 설정된 합격자는 제외.
//   * 사진·첨부 파일은 "이 공고 폴더" 것만, 그리고 다른 공고 지원서가 같은 파일을
//     쓰고 있지 않을 때만 지웁니다(예전 데이터에는 다른 공고 폴더 파일을 가리키는
//     지원서가 있음).
//   * recruitment_applications / recruitment_scores / 상태 기록 행 자체는 보존
//     (감사 기록 + 집계 목적).
// =====================================================================
export async function bulkAnonymizeApplicants(slug: string): Promise<
  | { ok: true; anonymized: number; preserved: number; filesRemoved: number }
  | { ok: false; message: string }
> {
  try {
    await requireHrAdmin("recruitment");
    if (!slug)
      return { ok: false, message: "공고 정보가 누락되었습니다." };

    const adm = await getPostingForAdmin(slug);
    if (!adm) return { ok: false, message: "공고를 찾을 수 없습니다." };
    const postingId = adm.posting.id;

    const { data: rows, error } = await supabaseAdmin
      .from("recruitment_applications")
      .select("id, applicant_id, converted_to_employee_id, photo_url, documents, edit_draft")
      .eq("posting_id", postingId);
    if (error) throw new Error(error.message);

    let preserved = 0;
    const targets: { id: string; applicantId: string; row: Record<string, unknown> }[] = [];
    for (const row of (rows ?? []) as Record<string, unknown>[]) {
      if (row.converted_to_employee_id != null) {
        preserved += 1;
        continue;
      }
      targets.push({
        id: String(row.id ?? ""),
        applicantId: String(row.applicant_id ?? ""),
        row,
      });
    }
    const targetIds = targets.map((t) => t.id);

    // 지울 파일 후보 — 지원서 본문·수정 중 내용·이전 제출본에 기록된 경로.
    const versionPaths = new Map<string, string[]>();
    if (targetIds.length > 0) {
      const { data: vers, error: vErr } = await supabaseAdmin
        .from("recruitment_application_versions")
        .select("application_id, data")
        .in("application_id", targetIds);
      if (vErr) throw new Error(vErr.message);
      for (const v of (vers ?? []) as { application_id?: unknown; data?: unknown }[]) {
        const key = String(v.application_id ?? "");
        const d = (v.data ?? null) as Record<string, unknown> | null;
        versionPaths.set(key, [...(versionPaths.get(key) ?? []), ...applicationFilePaths(d)]);
      }
      // 작성 이력 스냅샷(2026-12)에 기록된 파일도 — 이 공고 폴더 것만 아래에서 거릅니다.
      const { data: snaps, error: snErr } = await supabaseAdmin
        .from(SNAPSHOT_TABLE)
        .select("application_id, data")
        .in("application_id", targetIds);
      if (snErr) throw new Error(snErr.message);
      for (const v of (snaps ?? []) as { application_id?: unknown; data?: unknown }[]) {
        const key = String(v.application_id ?? "");
        const d = (v.data ?? null) as Record<string, unknown> | null;
        versionPaths.set(key, [...(versionPaths.get(key) ?? []), ...applicationFilePaths(d)]);
      }
    }

    // 다른 공고 지원서(같은 사람)가 쓰는 파일 — 지우지 않습니다.
    const applicantIds = [...new Set(targets.map((t) => t.applicantId))];
    const inUseElsewhere = new Set<string>();
    if (applicantIds.length > 0) {
      const { data: others, error: oErr } = await supabaseAdmin
        .from("recruitment_applications")
        .select("id, posting_id, photo_url, documents, edit_draft")
        .in("applicant_id", applicantIds)
        .neq("posting_id", postingId);
      if (oErr) throw new Error(oErr.message);
      const otherRows = (others ?? []) as Record<string, unknown>[];
      for (const o of otherRows) applicationFilePaths(o).forEach((p) => inUseElsewhere.add(p));
      const otherIds = otherRows.map((o) => String(o.id ?? ""));
      if (otherIds.length > 0) {
        const { data: ov, error: ovErr } = await supabaseAdmin
          .from("recruitment_application_versions")
          .select("data")
          .in("application_id", otherIds);
        if (ovErr) throw new Error(ovErr.message);
        for (const v of (ov ?? []) as { data?: unknown }[]) {
          applicationFilePaths((v.data ?? null) as Record<string, unknown> | null).forEach((p) =>
            inUseElsewhere.add(p)
          );
        }
      }
    }

    const pathsToRemove = [
      ...new Set(
        targets.flatMap((t) =>
          [...applicationFilePaths(t.row), ...(versionPaths.get(t.id) ?? [])].filter(
            (p) => isInPostingFolder(p, postingId, t.applicantId) && !inUseElsewhere.has(p)
          )
        )
      ),
    ];

    // Storage 파일 일괄 제거 (실패해도 익명화는 계속 진행).
    let filesRemoved = 0;
    if (pathsToRemove.length > 0) {
      try {
        await removeHrDocuments(pathsToRemove);
        filesRemoved = pathsToRemove.length;
      } catch {
        // 파일 제거 실패는 무시 — DB 익명화는 진행되어야 함.
      }
    }

    // 익명화 — 이 공고 지원서 행만.
    if (targetIds.length > 0) {
      const nowIso = new Date().toISOString();
      const { error: upErr } = await supabaseAdmin
        .from("recruitment_applications")
        .update({
          name: "[개인정보 삭제됨]",
          name_hanja: null,
          birth_date: null,
          gender: null,
          address: null,
          email: null,
          phone: null,
          photo_url: null,
          education: [],
          licenses: [],
          career: [],
          awards: [],
          trainings: [],
          motivation: null,
          self_development: null,
          career_summary: null,
          philosophy: null,
          documents: {},
          consent_signature: null,
          consent_signature_type: null,
          consent_snapshot: null,
          edit_draft: null,
          anonymized_at: nowIso,
          updated_at: nowIso,
        })
        .in("id", targetIds);
      if (upErr) throw new Error(upErr.message);

      const { error: verErr } = await supabaseAdmin
        .from("recruitment_application_versions")
        .update({ data: { anonymized: true } })
        .in("application_id", targetIds);
      if (verErr) throw new Error(verErr.message);

      // 작성 이력 스냅샷은 통째로 지움(지원서 내용 사본).
      const { error: snapDelErr } = await supabaseAdmin
        .from(SNAPSHOT_TABLE)
        .delete()
        .in("application_id", targetIds);
      if (snapDelErr) throw new Error(snapDelErr.message);

      // 채용 문자 기록의 본문(이름이 들어 있음)도 비움 — 보낸 시각·서식·성공 여부는 남김.
      const { error: smsErr } = await supabaseAdmin
        .from("recruitment_sms_logs")
        .update({ text_body: null })
        .in("application_id", targetIds);
      if (smsErr) console.warn("[recruitment] 문자 기록 본문 비우기 실패:", smsErr.message);
    }

    revalidatePath(`/hr/recruitment/${slug}`);
    return { ok: true, anonymized: targetIds.length, preserved, filesRemoved };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error
          ? e.message
          : "지원자 개인정보 삭제 중 오류가 발생했습니다.",
    };
  }
}

// =====================================================================
// 심사위원 관리 (recruitment_judges) — 관장·부장만
//   * 내부위원: drivers 의 직원을 driver_id 로 연결
//   * 외부위원: external_judges_pool 의 풀 항목을 external_pool_id 로 연결
//     로그인은 풀의 (name, phone) 으로 인증 — authenticateExternalJudge 참고
// =====================================================================

// 휴대전화 입력 정규화 — 하이픈/공백/점 등 모두 제거하고 숫자만 남김.
function normalizePhone(raw: string | null | undefined): string {
  return (raw ?? "").replace(/\D/g, "");
}

async function slugFromPostingId(postingId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from("recruitment_postings")
    .select("slug")
    .eq("id", postingId)
    .maybeSingle();
  if (error) return null;
  return (data as { slug?: string } | null)?.slug ?? null;
}

async function judgePostingId(judgeId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from("recruitment_judges")
    .select("posting_id")
    .eq("id", judgeId)
    .maybeSingle();
  if (error) return null;
  return (data as { posting_id?: string } | null)?.posting_id ?? null;
}

async function nextDisplayOrder(postingId: string): Promise<number> {
  const { data, error } = await supabaseAdmin
    .from("recruitment_judges")
    .select("display_order")
    .eq("posting_id", postingId)
    .order("display_order", { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as { display_order?: number }[];
  if (rows.length === 0) return 0;
  return Number(rows[0]?.display_order ?? 0) + 1;
}

// ---------------------------------------------------------------------
// 1) 목록 조회 — 채용 관리 권한(M0)만 (2026-10: 권한 검사가 없던 것을 막음).
//   채점 화면은 이 함수를 쓰지 않습니다(위원 신원은 requireInterviewJudge).
// ---------------------------------------------------------------------
export async function listJudges(postingId: string): Promise<Judge[]> {
  await requireHrAdmin("recruitment");
  if (!postingId) return [];
  const { data, error } = await supabaseAdmin
    .from("recruitment_judges")
    .select("*")
    .eq("posting_id", postingId)
    .order("display_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => normalizeJudge(row as Record<string, unknown>));
}

// ---------------------------------------------------------------------
// 2) 내부위원 등록 — drivers 에서 직원 정보를 끌어와 name 자동 채움.
// ---------------------------------------------------------------------
export async function addInternalJudge(input: {
  postingId: string;
  driverId: string;
  role: string;
}): Promise<Judge> {
  const me = await requireHrAdmin("recruitment");
  const postingId = input.postingId?.trim() ?? "";
  const driverId = input.driverId?.trim() ?? "";
  const role = input.role?.trim() ?? "";
  if (!postingId) throw new Error("공고 정보가 누락되었습니다.");
  if (!driverId) throw new Error("직원을 선택해주세요.");
  if (!role) throw new Error("직급/역할을 입력해주세요.");

  // 직원 정보 조회.
  const { data: driver, error: dErr } = await supabaseAdmin
    .from("drivers")
    .select("id, name")
    .eq("id", driverId)
    .maybeSingle();
  if (dErr) throw new Error(dErr.message);
  if (!driver) throw new Error("존재하지 않는 직원입니다.");

  // 같은 공고에 같은 driver_id 가 이미 등록돼 있는지 체크.
  const { data: dup, error: dupErr } = await supabaseAdmin
    .from("recruitment_judges")
    .select("id")
    .eq("posting_id", postingId)
    .eq("driver_id", driverId)
    .maybeSingle();
  if (dupErr) throw new Error(dupErr.message);
  if (dup) throw new Error("이미 등록된 심사위원입니다.");

  const order = await nextDisplayOrder(postingId);

  const { data: inserted, error: insErr } = await supabaseAdmin
    .from("recruitment_judges")
    .insert({
      posting_id: postingId,
      name: String((driver as { name?: string }).name ?? "").trim(),
      role,
      affiliation: null,
      judge_type: "internal",
      driver_id: driverId,
      is_active: true,
      display_order: order,
      created_by: me.name,
    })
    .select("*")
    .single();
  if (insErr) throw new Error(insErr.message);

  const slug = await slugFromPostingId(postingId);
  if (slug) revalidatePath(`/hr/recruitment/${slug}`);
  return normalizeJudge(inserted as Record<string, unknown>);
}

// ---------------------------------------------------------------------
// 3) 외부위원 배정 — external_judges_pool 의 풀 항목을 본 공고에 연결.
//    name/affiliation 은 스냅샷으로 복사 (이후 풀에서 바뀌어도 본 공고 고정).
// ---------------------------------------------------------------------
export async function addExternalJudge(input: {
  postingId: string;
  externalPoolId: string;
  role: string;
}): Promise<Judge> {
  const me = await requireHrAdmin("recruitment");
  const postingId = input.postingId?.trim() ?? "";
  const externalPoolId = input.externalPoolId?.trim() ?? "";
  const roleInput = input.role?.trim() ?? "";
  if (!postingId) throw new Error("공고 정보가 누락되었습니다.");
  if (!externalPoolId) throw new Error("외부위원을 선택해주세요.");

  // 풀 정보 조회 — name/affiliation 스냅샷, default_role 폴백.
  const { data: pool, error: pErr } = await supabaseAdmin
    .from("external_judges_pool")
    .select("id, name, affiliation, default_role, is_active")
    .eq("id", externalPoolId)
    .maybeSingle();
  if (pErr) throw new Error(pErr.message);
  if (!pool) throw new Error("존재하지 않는 외부위원입니다.");
  const poolRow = pool as {
    name?: string;
    affiliation?: string;
    default_role?: string;
    is_active?: boolean;
  };
  if (poolRow.is_active === false) {
    throw new Error("비활성화된 외부위원입니다.");
  }

  // 같은 공고에 같은 풀 항목이 이미 등록돼 있는지 체크.
  const { data: dup, error: dupErr } = await supabaseAdmin
    .from("recruitment_judges")
    .select("id")
    .eq("posting_id", postingId)
    .eq("external_pool_id", externalPoolId)
    .maybeSingle();
  if (dupErr) throw new Error(dupErr.message);
  if (dup) throw new Error("이미 이 공고에 등록된 외부위원입니다.");

  const role = roleInput || poolRow.default_role || "외부위원";
  const order = await nextDisplayOrder(postingId);

  const { data: inserted, error: insErr } = await supabaseAdmin
    .from("recruitment_judges")
    .insert({
      posting_id: postingId,
      name: String(poolRow.name ?? "").trim(),
      role,
      affiliation: poolRow.affiliation
        ? String(poolRow.affiliation).trim()
        : null,
      judge_type: "external",
      driver_id: null,
      external_pool_id: externalPoolId,
      is_active: true,
      display_order: order,
      created_by: me.name,
    })
    .select("*")
    .single();
  if (insErr) throw new Error(insErr.message);

  const slug = await slugFromPostingId(postingId);
  if (slug) revalidatePath(`/hr/recruitment/${slug}`);
  return normalizeJudge(inserted as Record<string, unknown>);
}

// ---------------------------------------------------------------------
// 4) 위원 정보 수정 — judge_type / driver_id / login_code 는 불변.
// ---------------------------------------------------------------------
export async function updateJudge(
  judgeId: string,
  patch: { name?: string; role?: string; affiliation?: string }
): Promise<void> {
  await requireHrAdmin("recruitment");
  if (!judgeId) throw new Error("심사위원 정보가 누락되었습니다.");

  const update: Record<string, unknown> = {};
  if (patch.name !== undefined) {
    const v = patch.name.trim();
    if (!v) throw new Error("이름을 입력해주세요.");
    update.name = v;
  }
  if (patch.role !== undefined) {
    const v = patch.role.trim();
    if (!v) throw new Error("직급/역할을 입력해주세요.");
    update.role = v;
  }
  if (patch.affiliation !== undefined) {
    const v = patch.affiliation.trim();
    update.affiliation = v.length > 0 ? v : null;
  }
  if (Object.keys(update).length === 0) return;

  const { error } = await supabaseAdmin
    .from("recruitment_judges")
    .update(update)
    .eq("id", judgeId);
  if (error) throw new Error(error.message);

  const postingId = await judgePostingId(judgeId);
  const slug = postingId ? await slugFromPostingId(postingId) : null;
  if (slug) revalidatePath(`/hr/recruitment/${slug}`);
}

// ---------------------------------------------------------------------
// 채점 이력 카운트 — 배정 행 id(들)를 실제로 채점한 기록이 있는지 확인.
//   권위 소스: recruitment_scores (단일 테이블). 서류/면접 모두 여기 저장되며,
//     면접 stage 의 reviewer_id 에 recruitment_judges.id(=judgeId)가 들어간다.
//     (서류 stage 의 reviewer_id 는 관리자 이름이라 UUID 와 매칭 안 됨 — 오탐 없음.)
//   recruitment_document_scores / recruitment_interview_scores 는 분리 테이블
//     계획이 폐기된 미사용 잔재(쓰기 코드 없음). 만약을 위한 보조 확인만 하되,
//     테이블이 없거나 조회 실패하면 0 으로 간주(권위 소스는 recruitment_scores).
// ---------------------------------------------------------------------
async function legacyJudgeScoreCount(
  table: string,
  ids: string[]
): Promise<number> {
  try {
    const { count, error } = await supabaseAdmin
      .from(table)
      .select("id", { count: "exact", head: true })
      .in("judge_id", ids);
    if (error) return 0; // 잔재 테이블 부재/오류는 무시.
    return count ?? 0;
  } catch {
    return 0;
  }
}

async function countJudgeScores(judgeIds: string[]): Promise<number> {
  const ids = judgeIds.filter(Boolean);
  if (ids.length === 0) return 0;

  const { count, error } = await supabaseAdmin
    .from("recruitment_scores")
    .select("id", { count: "exact", head: true })
    .in("reviewer_id", ids);
  if (error) throw new Error(error.message);

  const [doc, intv] = await Promise.all([
    legacyJudgeScoreCount("recruitment_document_scores", ids),
    legacyJudgeScoreCount("recruitment_interview_scores", ids),
  ]);
  return (count ?? 0) + doc + intv;
}

// ---------------------------------------------------------------------
// 5) 위원 삭제 — 채점 이력이 있으면 차단 (비활성화 권장).
// ---------------------------------------------------------------------
export async function deleteJudge(judgeId: string): Promise<void> {
  await requireHrAdmin("recruitment");
  if (!judgeId) throw new Error("심사위원 정보가 누락되었습니다.");

  // 채점 이력 확인 — 서류·면접·점수 테이블 전부.
  const total = await countJudgeScores([judgeId]);
  if (total > 0) {
    throw new Error(
      `이 심사위원은 이미 ${total}건의 채점을 했습니다. 비활성화를 권장합니다.`
    );
  }

  // 삭제 전에 slug 확보 (삭제 후엔 lookup 불가).
  const postingId = await judgePostingId(judgeId);

  const { error } = await supabaseAdmin
    .from("recruitment_judges")
    .delete()
    .eq("id", judgeId);
  if (error) throw new Error(error.message);

  const slug = postingId ? await slugFromPostingId(postingId) : null;
  if (slug) revalidatePath(`/hr/recruitment/${slug}`);
}

// ---------------------------------------------------------------------
// 6) 활성/비활성 토글 — 기존 점수는 보존.
// ---------------------------------------------------------------------
export async function toggleJudgeActive(judgeId: string): Promise<void> {
  await requireHrAdmin("recruitment");
  if (!judgeId) throw new Error("심사위원 정보가 누락되었습니다.");

  const { data, error } = await supabaseAdmin
    .from("recruitment_judges")
    .select("is_active, posting_id")
    .eq("id", judgeId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("존재하지 않는 심사위원입니다.");
  const current = (data as { is_active?: boolean }).is_active === true;
  const postingId =
    (data as { posting_id?: string }).posting_id ?? null;

  const { error: upErr } = await supabaseAdmin
    .from("recruitment_judges")
    .update({ is_active: !current })
    .eq("id", judgeId);
  if (upErr) throw new Error(upErr.message);

  const slug = postingId ? await slugFromPostingId(postingId) : null;
  if (slug) revalidatePath(`/hr/recruitment/${slug}`);
}

// ---------------------------------------------------------------------
// 7) 표시 순서 일괄 변경 — 배열 순서대로 display_order = 0,1,2,...
// ---------------------------------------------------------------------
export async function reorderJudges(
  postingId: string,
  judgeIds: string[]
): Promise<void> {
  await requireHrAdmin("recruitment");
  if (!postingId) throw new Error("공고 정보가 누락되었습니다.");
  if (!Array.isArray(judgeIds) || judgeIds.length === 0) return;

  for (let i = 0; i < judgeIds.length; i++) {
    const id = judgeIds[i];
    if (!id) continue;
    const { error } = await supabaseAdmin
      .from("recruitment_judges")
      .update({ display_order: i })
      .eq("id", id)
      .eq("posting_id", postingId); // 안전망: 다른 공고 위원이 섞여있어도 무시.
    if (error) throw new Error(error.message);
  }

  const slug = await slugFromPostingId(postingId);
  if (slug) revalidatePath(`/hr/recruitment/${slug}`);
}

// =====================================================================
// 외부위원 풀 (external_judges_pool) — 마스터 데이터 관리
//   * 공고 무관하게 1회 등록, 여러 공고에 재사용
//   * 로그인: (name, phone) + 공고측 recruitment_judges.is_active 다층 체크
// =====================================================================

// ---------------------------------------------------------------------
// E1) 풀 조회 — phone/소속 등 PII 포함이므로 관장·부장만.
// ---------------------------------------------------------------------
export async function listExternalJudges(): Promise<ExternalJudge[]> {
  await requireHrAdmin("recruitment");
  const { data, error } = await supabaseAdmin
    .from("external_judges_pool")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) =>
    normalizeExternalJudge(row as Record<string, unknown>)
  );
}

// ---------------------------------------------------------------------
// E2) 풀에 외부위원 신규 등록.
// ---------------------------------------------------------------------
export async function createExternalJudge(input: {
  name: string;
  phone: string;
  affiliation: string;
  default_role?: string;
  notes?: string;
  privacy_agreed: boolean;
}): Promise<ExternalJudge> {
  const me = await requireHrAdmin("recruitment");
  const name = input.name?.trim() ?? "";
  const phone = normalizePhone(input.phone ?? "");
  const affiliation = input.affiliation?.trim() ?? "";
  const default_role =
    (input.default_role?.trim() ?? "") || "외부위원";
  const notes = input.notes?.trim() ? input.notes.trim() : null;

  if (!name) throw new Error("이름을 입력해주세요.");
  if (!affiliation) throw new Error("소속을 입력해주세요.");
  if (!/^010\d{8}$/.test(phone)) {
    throw new Error("휴대전화는 010 으로 시작하는 11자리 숫자여야 합니다.");
  }
  if (input.privacy_agreed !== true) {
    throw new Error("개인정보 수집 동의가 필요합니다.");
  }

  // (name, phone) UNIQUE — DB 제약이 있지만 친절한 메시지 위해 선체크.
  const { data: dup, error: dupErr } = await supabaseAdmin
    .from("external_judges_pool")
    .select("id")
    .eq("name", name)
    .eq("phone", phone)
    .maybeSingle();
  if (dupErr) throw new Error(dupErr.message);
  if (dup) {
    throw new Error("이미 등록된 외부위원입니다 (이름·휴대전화 중복).");
  }

  const now = new Date().toISOString();
  const { data: inserted, error: insErr } = await supabaseAdmin
    .from("external_judges_pool")
    .insert({
      name,
      phone,
      affiliation,
      default_role,
      notes,
      privacy_agreed_at: now,
      privacy_agreed_by: me.name,
      is_active: true,
      created_by: me.name,
    })
    .select("*")
    .single();
  if (insErr) throw new Error(insErr.message);

  revalidatePath("/hr/recruitment");
  return normalizeExternalJudge(inserted as Record<string, unknown>);
}

// ---------------------------------------------------------------------
// E3) 풀 정보 수정 — is_active 는 toggle 액션으로 분리.
// ---------------------------------------------------------------------
export async function updateExternalJudge(
  id: string,
  patch: {
    name?: string;
    phone?: string;
    affiliation?: string;
    default_role?: string;
    notes?: string;
  }
): Promise<void> {
  await requireHrAdmin("recruitment");
  if (!id) throw new Error("외부위원 정보가 누락되었습니다.");

  const update: Record<string, unknown> = {};
  if (patch.name !== undefined) {
    const v = patch.name.trim();
    if (!v) throw new Error("이름을 입력해주세요.");
    update.name = v;
  }
  if (patch.phone !== undefined) {
    const v = normalizePhone(patch.phone);
    if (!/^010\d{8}$/.test(v)) {
      throw new Error("휴대전화는 010 으로 시작하는 11자리 숫자여야 합니다.");
    }
    update.phone = v;
  }
  if (patch.affiliation !== undefined) {
    const v = patch.affiliation.trim();
    if (!v) throw new Error("소속을 입력해주세요.");
    update.affiliation = v;
  }
  if (patch.default_role !== undefined) {
    const v = patch.default_role.trim();
    update.default_role = v || "외부위원";
  }
  if (patch.notes !== undefined) {
    const v = patch.notes.trim();
    update.notes = v || null;
  }
  if (Object.keys(update).length === 0) return;

  const { error } = await supabaseAdmin
    .from("external_judges_pool")
    .update(update)
    .eq("id", id);
  if (error) {
    // (name, phone) UNIQUE 위반을 친절한 메시지로 변환.
    const code = (error as { code?: string }).code ?? "";
    if (code === "23505" || /unique/i.test(error.message)) {
      throw new Error("동일한 이름·휴대전화 조합이 이미 존재합니다.");
    }
    throw new Error(error.message);
  }

  // 풀의 name/affiliation 이 바뀌면, 이 풀을 참조하는 recruitment_judges 의
  // 스냅샷(배정 시점 복사값)도 현재 값으로 동기화한다.
  //   * is_active 무관 — 과거(비활성) 배정까지 정정해 드리프트를 완전히 제거.
  //   * 이게 없으면 "배정 후 풀에서 이름 수정" 시 공고/QR/리포트에 옛 이름이 남음.
  const snapshot: Record<string, unknown> = {};
  if (update.name !== undefined) snapshot.name = update.name;
  if (update.affiliation !== undefined) snapshot.affiliation = update.affiliation;
  if (Object.keys(snapshot).length > 0) {
    const { data: affected, error: syncErr } = await supabaseAdmin
      .from("recruitment_judges")
      .update(snapshot)
      .eq("external_pool_id", id)
      .select("posting_id");
    if (syncErr) throw new Error(syncErr.message);

    // 영향받은 공고 페이지(목록·위원 화면)를 재검증해 즉시 반영.
    const postingIds = [
      ...new Set(
        (affected ?? [])
          .map((r) => String((r as { posting_id?: string }).posting_id ?? ""))
          .filter(Boolean)
      ),
    ];
    if (postingIds.length > 0) {
      const { data: posts } = await supabaseAdmin
        .from("recruitment_postings")
        .select("slug")
        .in("id", postingIds);
      for (const p of posts ?? []) {
        const slug = String((p as { slug?: string }).slug ?? "");
        if (slug) {
          revalidatePath(`/hr/recruitment/${slug}`);
          revalidatePath(`/hr/recruitment/${slug}/judges`);
        }
      }
    }
  }

  revalidatePath("/hr/recruitment");
}

// ---------------------------------------------------------------------
// E4) 풀 활성/비활성 토글.
//    비활성화 시: 어떤 공고에라도 활성 위원으로 배정돼 있으면 차단.
//    (공고측 위원을 먼저 비활성화하라고 안내)
// ---------------------------------------------------------------------
// 결과를 {ok,message} 데이터로 반환합니다(throw 아님).
//   * 서버 액션이 throw 하면 프로덕션에서 메시지가 마스킹되어 클라이언트는
//     "참여 중 채용..." 같은 안내 대신 일반 오류만 받습니다.
//   * 데이터로 반환하면 메시지가 그대로 클라이언트에 전달되어 인라인 표시 가능.
export async function toggleExternalJudgeActive(
  id: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await requireHrAdmin("recruitment");
    if (!id) return { ok: false, message: "외부위원 정보가 누락되었습니다." };

    const { data, error } = await supabaseAdmin
      .from("external_judges_pool")
      .select("is_active")
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return { ok: false, message: "존재하지 않는 외부위원입니다." };
    const current = (data as { is_active?: boolean }).is_active === true;

    // 활성 → 비활성으로 가는 경우에만 참여 중 채용 체크.
    // 단, 이미 종료(closed/archived)된 공고는 카운트에서 제외 — 풀 정리를 막을 이유 없음.
    if (current) {
      const { data: rows, error: cErr } = await supabaseAdmin
        .from("recruitment_judges")
        .select("id, posting:recruitment_postings!inner(status)")
        .eq("external_pool_id", id)
        .eq("is_active", true);
      if (cErr) throw new Error(cErr.message);
      const activeRows = (rows ?? []).filter((r) => {
        const p = (
          r as { posting?: { status?: string } | { status?: string }[] }
        ).posting;
        const status = Array.isArray(p) ? p[0]?.status : p?.status;
        return status !== "closed" && status !== "archived";
      });
      const n = activeRows.length;
      if (n > 0) {
        return {
          ok: false,
          message: `현재 ${n}건의 진행 중 채용에 참여 중입니다. 먼저 공고측 위원을 비활성화하세요.`,
        };
      }
    }

    const { error: upErr } = await supabaseAdmin
      .from("external_judges_pool")
      .update({ is_active: !current })
      .eq("id", id);
    if (upErr) throw new Error(upErr.message);

    revalidatePath("/hr/recruitment");
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error
          ? e.message
          : "외부위원 상태 변경 중 오류가 발생했습니다.",
    };
  }
}

// ---------------------------------------------------------------------
// E5) 풀에서 외부위원 삭제.
//   * 실제 채점 이력(3개 채점 테이블)이 1건이라도 있으면 차단 → 비활성화 안내.
//   * 채점이 0건이면 배정(recruitment_judges)만 한 테스트성 위원으로 보고,
//     배정 행까지 함께 정리한 뒤 풀에서 삭제 허용.
// ---------------------------------------------------------------------
export async function deleteExternalJudge(
  id: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await requireHrAdmin("recruitment");
    if (!id) return { ok: false, message: "외부위원 정보가 누락되었습니다." };

    // 1) 이 풀 위원의 모든 배정 행(공고 무관) id 수집.
    const { data: judgeRows, error: jErr } = await supabaseAdmin
      .from("recruitment_judges")
      .select("id")
      .eq("external_pool_id", id);
    if (jErr) throw new Error(jErr.message);
    const judgeIds = (judgeRows ?? [])
      .map((r) => String((r as { id?: string }).id ?? ""))
      .filter(Boolean);

    // 2) 실제 채점 이력 확인 — 배정만 했는지, 채점까지 했는지 구분.
    //    채점이 1건이라도 있으면 데이터 무결성을 위해 삭제 금지(의도된 보호).
    const scoreCount = await countJudgeScores(judgeIds);
    if (scoreCount > 0) {
      return {
        ok: false,
        message: `이 위원은 ${scoreCount}건의 실제 채점 이력이 있어 삭제할 수 없습니다. 비활성화를 이용하세요.`,
      };
    }

    // 3) 채점 0건 → 배정만 한(테스트성) 위원. 배정 행을 먼저 정리한 뒤 풀에서 삭제.
    if (judgeIds.length > 0) {
      const { error: delJErr } = await supabaseAdmin
        .from("recruitment_judges")
        .delete()
        .in("id", judgeIds);
      if (delJErr) throw new Error(delJErr.message);
    }

    const { error } = await supabaseAdmin
      .from("external_judges_pool")
      .delete()
      .eq("id", id);
    if (error) throw new Error(error.message);

    revalidatePath("/hr/recruitment");
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "외부위원 삭제 중 오류가 발생했습니다.",
    };
  }
}

// ---------------------------------------------------------------------
// E5) 외부위원 도장(서명) 이미지 — 업로드/삭제/미리보기.
//   * path 컨벤션: stamps/external/{external_pool_id}.png (고정 → 재업로드 덮어쓰기).
//   * png/jpg 만 허용(webp 금지 — docx 삽입 불가). DB엔 path 만 저장.
// ---------------------------------------------------------------------
export async function uploadExternalJudgeStamp(
  formData: FormData
): Promise<{ ok: true; stampUrl: string | null } | { ok: false; message: string }> {
  try {
    await requireHrAdmin("recruitment");
    const id = String(formData.get("id") ?? "").trim();
    const file = formData.get("stamp");
    if (!id) return { ok: false, message: "외부위원 정보가 누락되었습니다." };
    if (!(file instanceof File) || file.size === 0) {
      return { ok: false, message: "업로드할 도장 이미지를 선택해주세요." };
    }
    if (!STAMP_IMAGE_MIME[file.type]) {
      return {
        ok: false,
        message: "PNG 또는 JPG 이미지만 업로드할 수 있습니다. (WEBP 불가)",
      };
    }
    if (file.size > 4 * 1024 * 1024) {
      return { ok: false, message: "도장 이미지는 4MB 이하여야 합니다." };
    }

    const { data: ej, error: exErr } = await supabaseAdmin
      .from("external_judges_pool")
      .select("id")
      .eq("id", id)
      .maybeSingle();
    if (exErr) throw new Error(exErr.message);
    if (!ej) return { ok: false, message: "외부위원을 찾을 수 없습니다." };

    const path = `stamps/external/${id}.png`;
    await uploadStampImage(path, file, file.type);
    const { error } = await supabaseAdmin
      .from("external_judges_pool")
      .update({ stamp_path: path })
      .eq("id", id);
    if (error) throw new Error(error.message);

    revalidatePath("/hr/external-judges");
    return { ok: true, stampUrl: await signHrDocument(path) };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "도장 업로드 중 오류가 발생했습니다.",
    };
  }
}

export async function deleteExternalJudgeStamp(
  id: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await requireHrAdmin("recruitment");
    if (!id) return { ok: false, message: "외부위원 정보가 누락되었습니다." };
    const { data: ej, error: exErr } = await supabaseAdmin
      .from("external_judges_pool")
      .select("stamp_path")
      .eq("id", id)
      .maybeSingle();
    if (exErr) throw new Error(exErr.message);
    const old =
      ((ej as { stamp_path?: unknown } | null)?.stamp_path as string | null) ??
      null;
    const { error } = await supabaseAdmin
      .from("external_judges_pool")
      .update({ stamp_path: null })
      .eq("id", id);
    if (error) throw new Error(error.message);
    if (old) await removeHrDocuments([old]);
    revalidatePath("/hr/external-judges");
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "도장 삭제 중 오류가 발생했습니다.",
    };
  }
}

// 외부위원 도장 미리보기 URL(1시간). 없으면 null.
export async function getExternalJudgeStampUrl(
  id: string
): Promise<string | null> {
  await requireHrAdmin("recruitment");
  if (!id) return null;
  const { data } = await supabaseAdmin
    .from("external_judges_pool")
    .select("stamp_path")
    .eq("id", id)
    .maybeSingle();
  return signHrDocument(
    ((data as { stamp_path?: unknown } | null)?.stamp_path as string | null) ??
      null
  );
}

// =====================================================================
// 외부위원 로그인 인증 — 누구나 호출 가능 (외부위원 로그인 페이지에서 사용)
//   다층 체크:
//     1) phone 정규화 (하이픈/공백 제거 → 11자리)
//     2) 풀에서 (name, phone, is_active=true) 일치 행 확인
//     3) 공고 slug 존재 확인
//     4) 공고 status 가 closed/archived 가 아닌지 확인 (종료된 채용 차단)
//     5) 해당 공고의 recruitment_judges 에 풀ID 가 is_active=true 로 등록돼 있는지 확인
//   어느 한 단계라도 실패하면 null 반환 (어느 단계에서 실패했는지 노출 안 함)
// =====================================================================
export async function authenticateExternalJudge(input: {
  postingSlug: string;
  name: string;
  phone: string;
}): Promise<{ judge: Judge; posting: RecruitmentPosting } | null> {
  const slug = input.postingSlug?.trim() ?? "";
  const name = input.name?.trim() ?? "";
  const phone = normalizePhone(input.phone ?? "");
  if (!slug || !name || !phone) return null;

  // 1) 풀 인증 — 활성 외부위원만. name/affiliation 도 함께 읽어 표시에 사용.
  const { data: pool, error: pErr } = await supabaseAdmin
    .from("external_judges_pool")
    .select("id, name, affiliation")
    .eq("name", name)
    .eq("phone", phone)
    .eq("is_active", true)
    .maybeSingle();
  if (pErr || !pool) return null;
  const poolRow = pool as { id?: string; name?: string; affiliation?: string };
  const poolId = String(poolRow.id ?? "");
  if (!poolId) return null;

  // 2) 공고 조회.
  const { data: posting, error: postErr } = await supabaseAdmin
    .from("recruitment_postings")
    .select("*")
    .eq("slug", slug)
    .maybeSingle();
  if (postErr || !posting) return null;
  const postingId = String((posting as { id?: string }).id ?? "");
  if (!postingId) return null;

  // 3) 공고 status 차단 — 종료된 채용은 위원도 더 이상 접근 불가.
  //    관장이 위원측 토글을 안 껐어도 status 만 closed/archived 면 자동 차단.
  const postingStatus = String(
    (posting as { status?: string }).status ?? ""
  );
  if (postingStatus === "closed" || postingStatus === "archived") {
    return null;
  }

  // 4) 본 공고에 풀ID 가 활성 위원으로 등록돼 있는지 확인.
  const { data: judge, error: jErr } = await supabaseAdmin
    .from("recruitment_judges")
    .select("*")
    .eq("posting_id", postingId)
    .eq("external_pool_id", poolId)
    .eq("is_active", true)
    .maybeSingle();
  if (jErr || !judge) return null;

  // 표시 이름/소속은 항상 풀의 현재 값으로 덮어쓴다(스냅샷이 어쩌다 어긋나도
  // 위원 화면·QR 에는 최신 이름이 뜨도록 — 수정1의 동기화와 별개의 이중 안전장치).
  const liveJudge = normalizeJudge(judge as Record<string, unknown>);
  if (poolRow.name != null && String(poolRow.name).trim()) {
    liveJudge.name = String(poolRow.name).trim();
  }
  if (poolRow.affiliation != null) {
    liveJudge.affiliation = String(poolRow.affiliation).trim() || null;
  }

  return {
    judge: liveJudge,
    posting: normalizeRecruitmentPosting(posting as Record<string, unknown>),
  };
}

// =====================================================================
// 외부위원 세션 (쿠키 'dongrae_external_judge')
//   * 기존 직원/관리자 세션(Session in app/actions.ts)과 완전 분리.
//     getSession() 은 외부위원을 인식하지 못함 — 의도된 격리.
//   * 쿠키 값: ExternalJudgeSession 객체의 HMAC 서명본(SEC-3a, lib/signedCookie.ts).
//   * 유효기간 8시간 — 면접 당일 단위로 만료.
//   * 매 요청마다 requireExternalJudge() 가 DB 재검증을 수행하므로,
//     쿠키 발급 후 관리자가 위원/공고를 비활성화해도 즉시 차단됨.
// =====================================================================

const EXTERNAL_JUDGE_COOKIE = "dongrae_external_judge";
const EXTERNAL_JUDGE_MAX_AGE = 60 * 60 * 8; // 8시간

export type ExternalJudgeSession = {
  judgeId: string;
  externalPoolId: string;
  name: string;
  postingId: string;
  postingSlug: string;
};

// ---------------------------------------------------------------------
// loginExternalJudge — authenticateExternalJudge 결과를 쿠키에 봉인.
//   실패 시 어디서 실패했는지 노출하지 않고 일반적 메시지 반환.
// ---------------------------------------------------------------------
export async function loginExternalJudge(input: {
  postingSlug: string;
  name: string;
  phone: string;
}): Promise<{ success: boolean; error?: string }> {
  const auth = await authenticateExternalJudge(input);
  if (!auth) {
    return {
      success: false,
      error: "이름 또는 연락처가 일치하지 않습니다.",
    };
  }

  const session: ExternalJudgeSession = {
    judgeId: auth.judge.id,
    externalPoolId: auth.judge.external_pool_id ?? "",
    name: auth.judge.name,
    postingId: auth.posting.id,
    postingSlug: auth.posting.slug,
  };

  const store = await cookies();
  // SEC-3a: 평문 JSON 대신 서명본 — 쿠키만으로는 위원 신분을 위조할 수 없습니다.
  store.set(EXTERNAL_JUDGE_COOKIE, signPayload(session), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: EXTERNAL_JUDGE_MAX_AGE,
    secure: process.env.NODE_ENV === "production",
  });
  return { success: true };
}

// ---------------------------------------------------------------------
// logoutExternalJudge — 쿠키 삭제. 실패해도 조용히 통과.
// ---------------------------------------------------------------------
export async function logoutExternalJudge(): Promise<void> {
  const store = await cookies();
  store.delete(EXTERNAL_JUDGE_COOKIE);
}

// ---------------------------------------------------------------------
// getExternalJudgeSession — 쿠키만 신뢰. DB 조회 없음 (가벼움).
//   서명 불일치·파싱 실패·필수 필드 누락 시 null. 페이지가 단순 분기에 사용.
//   * SEC-3a: 서명 검증(위조 차단) 후 기존 필드 검증을 그대로 통과해야 합니다.
// ---------------------------------------------------------------------
export async function getExternalJudgeSession(): Promise<ExternalJudgeSession | null> {
  const store = await cookies();
  const parsed = verifyPayload<Partial<ExternalJudgeSession>>(
    store.get(EXTERNAL_JUDGE_COOKIE)?.value
  );
  if (!parsed) return null;
  if (
    typeof parsed?.judgeId === "string" &&
    parsed.judgeId.length > 0 &&
    typeof parsed?.externalPoolId === "string" &&
    typeof parsed?.name === "string" &&
    typeof parsed?.postingId === "string" &&
    parsed.postingId.length > 0 &&
    typeof parsed?.postingSlug === "string" &&
    parsed.postingSlug.length > 0
  ) {
    return parsed as ExternalJudgeSession;
  }
  return null;
}

// ---------------------------------------------------------------------
// requireExternalJudge — 쿠키 + DB 다층 재검증. 보호된 페이지/액션에서 사용.
//   1) 쿠키 존재
//   2) recruitment_judges.is_active=true 인지 DB 재확인
//   3) 공고 status 가 closed/archived 가 아닌지 DB 재확인
//   어느 단계라도 실패하면 throw — 호출 측에서 catch 후 로그인 페이지로 redirect 권장.
// ---------------------------------------------------------------------
export async function requireExternalJudge(): Promise<ExternalJudgeSession> {
  const session = await getExternalJudgeSession();
  if (!session) throw new Error("외부위원 로그인이 필요합니다.");

  // 2) 위원 재검증.
  const { data: judge, error: jErr } = await supabaseAdmin
    .from("recruitment_judges")
    .select("is_active")
    .eq("id", session.judgeId)
    .maybeSingle();
  if (jErr) throw new Error("세션 검증 실패: " + jErr.message);
  if (!judge || (judge as { is_active?: boolean }).is_active !== true) {
    throw new Error("외부위원 자격이 종료되었습니다. 다시 로그인해주세요.");
  }

  // 3) 공고 status 재검증.
  const { data: posting, error: pErr } = await supabaseAdmin
    .from("recruitment_postings")
    .select("status")
    .eq("id", session.postingId)
    .maybeSingle();
  if (pErr) throw new Error("세션 검증 실패: " + pErr.message);
  if (!posting) {
    throw new Error("공고가 존재하지 않습니다.");
  }
  const status = String((posting as { status?: string }).status ?? "");
  if (status === "closed" || status === "archived") {
    throw new Error("이 채용은 종료되었습니다.");
  }

  return session;
}

// =====================================================================
// requireInterviewJudge — 면접 채점 권한 일반화(외부위원 OR 내부위원).
//   채점 화면의 서버 게이트(지원서 조회·점수 저장)에서 공용으로 사용합니다.
//   * 통과 조건 (둘 중 하나):
//     (A) 외부위원 쿠키(dongrae_external_judge)가 유효하고 이 공고에 배정됨.
//         → 기존 requireExternalJudge 검증을 그대로 재사용(회귀 없음).
//     (B) 구글/직원 로그인 세션(getSession)의 직원이 이 공고의
//         recruitment_judges 에 judge_type='internal', is_active=true 로 배정됨.
//   * 반환: 채점 주체 식별값(judgeId=recruitment_judges.id) + 표시명.
//     외부·내부 모두 reviewer_id 에 judgeId(UUID)가 들어가 1인1채점이 됩니다.
//   * 실패 시 throw — 메시지에 "로그인" 포함 여부로 화면이 외부위원 로그인
//     버튼 노출을 결정하므로(아래 (C) 분기), 메시지 문구를 의도적으로 구분합니다.
// =====================================================================
export type InterviewJudgeAuth = {
  judgeId: string;
  name: string;
  judgeType: "external" | "internal";
  postingId: string;
};

export async function requireInterviewJudge(
  postingId: string
): Promise<InterviewJudgeAuth> {
  const pid = postingId?.trim() ?? "";
  if (!pid) throw new Error("공고 정보가 누락되었습니다.");

  // (A) 내부위원 우선 — 로그인 직원이 이 공고의 활성 내부위원이면 그 신원으로 인정.
  //     같은 브라우저에 외부위원 쿠키가 남아 있어도 로그인 직원이 우선됩니다(혼선 방지).
  const me = await getSession();
  const isEmployee =
    !!me && me.kind === "employee" && me.name.trim().length > 0;
  if (isEmployee) {
    const empName = (me as { name: string }).name.trim();
    // drivers.name 은 UNIQUE 이므로 이름으로 직원을 안전하게 식별합니다.
    const { data: driver, error: dErr } = await supabaseAdmin
      .from("drivers")
      .select("id")
      .eq("name", empName)
      .maybeSingle();
    if (dErr) throw new Error("세션 검증 실패: " + dErr.message);

    if (driver) {
      const driverId = String((driver as { id?: unknown }).id ?? "");
      const { data: judge, error: jErr } = await supabaseAdmin
        .from("recruitment_judges")
        .select("id")
        .eq("posting_id", pid)
        .eq("driver_id", driverId)
        .eq("judge_type", "internal")
        .eq("is_active", true)
        .maybeSingle();
      if (jErr) throw new Error("세션 검증 실패: " + jErr.message);

      if (judge) {
        // 공고 status 재검증 — 보관(archived) 공고는 차단(면접은 published/closed 허용).
        const { data: posting, error: pErr } = await supabaseAdmin
          .from("recruitment_postings")
          .select("status")
          .eq("id", pid)
          .maybeSingle();
        if (pErr) throw new Error("세션 검증 실패: " + pErr.message);
        const status = String(
          (posting as { status?: string } | null)?.status ?? ""
        );
        if (status === "archived") {
          throw new Error("이 채용은 종료되었습니다.");
        }
        return {
          judgeId: String((judge as { id?: unknown }).id ?? ""),
          name: empName,
          judgeType: "internal",
          postingId: pid,
        };
      }
    }
    // 직원이지만 이 공고 내부위원으로 미배정 → 외부위원 쿠키도 확인(아래) 후 최종 판단.
  }

  // (B) 외부위원 쿠키 경로 — 기존 검증을 그대로 재사용(회귀 없음).
  const extCookie = await getExternalJudgeSession();
  if (extCookie) {
    const session = await requireExternalJudge(); // is_active·공고 status 재검증
    if (session.postingId !== pid) {
      throw new Error("현재 로그인한 공고의 지원자만 채점할 수 있습니다.");
    }
    return {
      judgeId: session.judgeId,
      name: session.name,
      judgeType: "external",
      postingId: pid,
    };
  }

  // (C) 어느 경로도 아님 — 직원이면 미배정 안내, 아니면 외부위원 로그인 안내.
  //     (메시지의 "로그인" 포함 여부로 화면이 외부위원 로그인 버튼 노출을 결정함)
  if (isEmployee) {
    throw new Error(
      "이 공고의 심사위원으로 배정되어 있지 않습니다. 채용 담당자에게 문의하세요."
    );
  }
  throw new Error("외부위원 로그인이 필요합니다.");
}

// requireInterviewJudge 의 비예외 버전 — 화면/목록에서 현재 위원 신원을 조용히 조회.
//   인증 안 됨/미배정이면 null 반환(throw 하지 않음). 진입 분기·집계에 사용.
export async function getInterviewJudgeContext(
  postingId: string
): Promise<InterviewJudgeAuth | null> {
  try {
    return await requireInterviewJudge(postingId);
  } catch {
    return null;
  }
}

// =====================================================================
// getMyJudgeAssignments — 로그인 직원 본인이 내부위원으로 배정된 면접 공고 목록.
//   * 대시보드 "내 심사 배정" 카드(심사화면 입구)에서 사용.
//   * 신원 도출은 requireInterviewJudge 와 동일: 세션 이름 → drivers 이름 매칭.
//     (클라이언트 입력이 아닌 세션 기반이므로 service_role 조회가 안전)
//   * 노출 기준: judge_type='internal' & is_active=true & 공고 status ∈ {published, closed}.
//     (archived·draft 는 제외 → archived 되면 카드에서 자동으로 사라짐)
//   * 미로그인/직원 아님/이름 매칭 실패/미배정/조회 오류 → 모두 빈 배열(에러 화면 금지).
// =====================================================================
export type MyJudgeAssignment = {
  slug: string;
  title: string;
  field: string;
};

export async function getMyJudgeAssignments(): Promise<MyJudgeAssignment[]> {
  try {
    const me = await getSession();
    const isEmployee =
      !!me && me.kind === "employee" && me.name.trim().length > 0;
    if (!isEmployee) return [];
    const empName = (me as { name: string }).name.trim();

    // 이름으로 직원 식별(drivers.name UNIQUE). 매칭 실패 → 조용히 빈 배열.
    const { data: driver, error: dErr } = await supabaseAdmin
      .from("drivers")
      .select("id")
      .eq("name", empName)
      .maybeSingle();
    if (dErr || !driver) return [];
    const driverId = String((driver as { id?: unknown }).id ?? "");
    if (!driverId) return [];

    // 이 직원이 활성 내부위원으로 배정된 공고 id 수집.
    const { data: judges, error: jErr } = await supabaseAdmin
      .from("recruitment_judges")
      .select("posting_id")
      .eq("driver_id", driverId)
      .eq("judge_type", "internal")
      .eq("is_active", true);
    if (jErr) return [];
    const postingIds = Array.from(
      new Set(
        (judges ?? [])
          .map((r) => String((r as { posting_id?: unknown }).posting_id ?? ""))
          .filter((x) => x.length > 0)
      )
    );
    if (postingIds.length === 0) return [];

    // 공고 중 면접 진행 대상(published/closed)만. draft·archived 제외.
    const { data: postings, error: pErr } = await supabaseAdmin
      .from("recruitment_postings")
      .select("slug, title, field, status")
      .in("id", postingIds)
      .in("status", ["published", "closed"]);
    if (pErr) return [];

    return (postings ?? [])
      .map((row) => {
        const r = row as Record<string, unknown>;
        return {
          slug: String(r.slug ?? ""),
          title: String(r.title ?? ""),
          field: String(r.field ?? ""),
        };
      })
      .filter((p) => p.slug.length > 0);
  } catch {
    // 어떤 오류든 카드 미표시로 흡수(대시보드가 깨지지 않게).
    return [];
  }
}

// =====================================================================
// 2-D-4) 공고별 외부위원 배정 토글 — /hr/recruitment/[slug]/judges
//   * external_judges_pool 의 위원을 본 공고에 켜고(배정)/끄는(해제) 토글.
//   * 배정 = recruitment_judges 에 is_active=true 스냅샷 행 생성/재활성화
//     (addExternalJudge 와 달리 중복이면 throw 하지 않고 멱등 재활성화).
//   * 해제 = 행을 is_active=false 로 소프트 비활성화. 채점 이력·스냅샷을
//     보존하고, 재배정 시 같은 행을 되살립니다(삭제하지 않음).
//   * 모두 service_role(supabaseAdmin) + requireHrAdmin 게이트.
// =====================================================================
export async function assignJudgeToPosting(
  slug: string,
  poolId: string
): Promise<{ ok: true; judge: Judge } | { ok: false; message: string }> {
  try {
    const me = await requireHrAdmin("recruitment");
    const s = slug?.trim() ?? "";
    const externalPoolId = poolId?.trim() ?? "";
    if (!s) return { ok: false, message: "공고 정보가 누락되었습니다." };
    if (!externalPoolId)
      return { ok: false, message: "외부위원을 선택해주세요." };

    // getPostingForAdmin 이 requireHrAdmin 재검증 + postingId 해석을 겸함.
    const adm = await getPostingForAdmin(s);
    if (!adm) return { ok: false, message: "공고를 찾을 수 없습니다." };
    const postingId = adm.posting.id;

    // 풀 정보 — name/affiliation/default_role 스냅샷 + 활성 확인.
    const { data: pool, error: pErr } = await supabaseAdmin
      .from("external_judges_pool")
      .select("id, name, affiliation, default_role, is_active")
      .eq("id", externalPoolId)
      .maybeSingle();
    if (pErr) throw new Error(pErr.message);
    if (!pool) return { ok: false, message: "존재하지 않는 외부위원입니다." };
    const poolRow = pool as {
      name?: string;
      affiliation?: string;
      default_role?: string;
      is_active?: boolean;
    };
    if (poolRow.is_active === false) {
      return { ok: false, message: "비활성화된 외부위원입니다." };
    }

    // 기존 배정 행이 있으면 재활성화, 없으면 새 스냅샷 insert.
    const { data: existing, error: exErr } = await supabaseAdmin
      .from("recruitment_judges")
      .select("*")
      .eq("posting_id", postingId)
      .eq("external_pool_id", externalPoolId)
      .maybeSingle();
    if (exErr) throw new Error(exErr.message);

    let judgeRow: Record<string, unknown>;
    if (existing) {
      const { data: updated, error: upErr } = await supabaseAdmin
        .from("recruitment_judges")
        .update({ is_active: true })
        .eq("id", (existing as { id: unknown }).id)
        .select("*")
        .single();
      if (upErr) throw new Error(upErr.message);
      judgeRow = updated as Record<string, unknown>;
    } else {
      const order = await nextDisplayOrder(postingId);
      const { data: inserted, error: insErr } = await supabaseAdmin
        .from("recruitment_judges")
        .insert({
          posting_id: postingId,
          name: String(poolRow.name ?? "").trim(),
          role: poolRow.default_role || "외부위원",
          affiliation: poolRow.affiliation
            ? String(poolRow.affiliation).trim()
            : null,
          judge_type: "external",
          driver_id: null,
          external_pool_id: externalPoolId,
          is_active: true,
          display_order: order,
          created_by: me.name,
        })
        .select("*")
        .single();
      if (insErr) throw new Error(insErr.message);
      judgeRow = inserted as Record<string, unknown>;
    }

    revalidatePath(`/hr/recruitment/${s}/judges`);
    revalidatePath(`/hr/recruitment/${s}`);
    return { ok: true, judge: normalizeJudge(judgeRow) };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "위원 배정 중 오류가 발생했습니다.",
    };
  }
}

export async function unassignJudgeFromPosting(
  slug: string,
  judgeId: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await requireHrAdmin("recruitment");
    const s = slug?.trim() ?? "";
    const jid = judgeId?.trim() ?? "";
    if (!jid) return { ok: false, message: "심사위원 정보가 누락되었습니다." };

    // 소프트 비활성화 — 채점 이력/스냅샷 보존, 재배정 시 되살림.
    const { error } = await supabaseAdmin
      .from("recruitment_judges")
      .update({ is_active: false })
      .eq("id", jid);
    if (error) throw new Error(error.message);

    if (s) {
      revalidatePath(`/hr/recruitment/${s}/judges`);
      revalidatePath(`/hr/recruitment/${s}`);
    }
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error
          ? e.message
          : "위원 배정 해제 중 오류가 발생했습니다.",
    };
  }
}

// =====================================================================
// 내부위원(직원) 배정 토글 — /hr/recruitment/[slug]/judges
//   * 외부위원 assignJudgeToPosting 과 동일한 멱등 패턴(재활성화/insert).
//   * 배정 = recruitment_judges 에 judge_type='internal', driver_id 로 행 생성/재활성화.
//   * 해제 = 기존 unassignJudgeFromPosting(slug, judgeId) 로 소프트 비활성화(공용).
//   * name 은 직원명 스냅샷, role 기본값은 직급(rank) 또는 "내부위원".
//   * requireHrAdmin 게이트 + service_role(supabaseAdmin).
// =====================================================================
export async function assignInternalJudgeToPosting(
  slug: string,
  driverId: string
): Promise<{ ok: true; judge: Judge } | { ok: false; message: string }> {
  try {
    const me = await requireHrAdmin("recruitment");
    const s = slug?.trim() ?? "";
    const dId = driverId?.trim() ?? "";
    if (!s) return { ok: false, message: "공고 정보가 누락되었습니다." };
    if (!dId) return { ok: false, message: "직원을 선택해주세요." };

    const adm = await getPostingForAdmin(s);
    if (!adm) return { ok: false, message: "공고를 찾을 수 없습니다." };
    const postingId = adm.posting.id;

    // 직원 정보 — name 스냅샷 + rank → role 기본값.
    const { data: driver, error: dErr } = await supabaseAdmin
      .from("drivers")
      .select("id, name, rank")
      .eq("id", dId)
      .maybeSingle();
    if (dErr) throw new Error(dErr.message);
    if (!driver) return { ok: false, message: "존재하지 않는 직원입니다." };
    const dRow = driver as { name?: string; rank?: string | null };
    const role = (dRow.rank && String(dRow.rank).trim()) || "내부위원";

    // 기존 (posting_id, driver_id) 행이 있으면 재활성화, 없으면 새로 insert.
    const { data: existing, error: exErr } = await supabaseAdmin
      .from("recruitment_judges")
      .select("*")
      .eq("posting_id", postingId)
      .eq("driver_id", dId)
      .maybeSingle();
    if (exErr) throw new Error(exErr.message);

    let judgeRow: Record<string, unknown>;
    if (existing) {
      const { data: updated, error: upErr } = await supabaseAdmin
        .from("recruitment_judges")
        .update({ is_active: true })
        .eq("id", (existing as { id: unknown }).id)
        .select("*")
        .single();
      if (upErr) throw new Error(upErr.message);
      judgeRow = updated as Record<string, unknown>;
    } else {
      const order = await nextDisplayOrder(postingId);
      const { data: inserted, error: insErr } = await supabaseAdmin
        .from("recruitment_judges")
        .insert({
          posting_id: postingId,
          name: String(dRow.name ?? "").trim(),
          role,
          affiliation: null,
          judge_type: "internal",
          driver_id: dId,
          external_pool_id: null,
          is_active: true,
          display_order: order,
          created_by: me.name,
        })
        .select("*")
        .single();
      if (insErr) throw new Error(insErr.message);
      judgeRow = inserted as Record<string, unknown>;
    }

    revalidatePath(`/hr/recruitment/${s}/judges`);
    revalidatePath(`/hr/recruitment/${s}`);
    return { ok: true, judge: normalizeJudge(judgeRow) };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "위원 배정 중 오류가 발생했습니다.",
    };
  }
}

// 지원서 수상일("2015-05-01", "2015.05", "2015" 등) → "YYYY-MM-DD". 못 읽으면 null.
//   월·일이 없으면 1일·1월로 둡니다(관장 이관 때와 같은 규칙).
function looseYmd(v: string | null | undefined): string | null {
  // 2026-12: 역슬래시가 빠진 채(/^(d{4})…/) 들어가 있어 날짜를 하나도 못 읽던 것을 고침.
  const m = String(v ?? "").trim().match(/^(\d{4})(?:[.\-/\s]+(\d{1,2}))?(?:[.\-/\s]+(\d{1,2}))?/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = m[2] ? Number(m[2]) : 1;
  const d = m[3] ? Number(m[3]) : 1;
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1) return null;
  return dt.toISOString().slice(0, 10);
}

// =====================================================================
// 작성 중 지원서 · 작성 이력 (2026-12 긴급 수정)
//   지원자 목록은 접수된 지원서만 보여 줘서, 작성 중(draft) 지원서가 날아가도 관리자가 볼 곳이
//   없었습니다. → 작성 중 지원서 목록 + 지원서별 작성 이력(자동 저장 최근 10개·불러오기 직전·
//   복구 직전) + [이 시점으로 복구](관장·부장만, 작성 중 지원서만, 파일은 지우지 않음).
// =====================================================================
export type DraftApplicationEntry = {
  application_id: string;
  name: string;
  updated_at: string | null;
};

export async function listDraftApplicationsForAdmin(
  slug: string
): Promise<DraftApplicationEntry[]> {
  await requireHrAdmin("recruitment");
  const adm = await getPostingForAdmin(slug);
  if (!adm) return [];
  const { data, error } = await supabaseAdmin
    .from("recruitment_applications")
    .select("id, name, updated_at")
    .eq("posting_id", adm.posting.id)
    .eq("status", "draft");
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[])
    .map((r) => ({
      application_id: String(r.id ?? ""),
      name: String(r.name ?? "").trim(),
      updated_at: (r.updated_at as string | null) ?? null,
    }))
    .sort((a, b) => String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? "")));
}

async function applicationOfPosting(
  postingId: string,
  applicationId: string
): Promise<Record<string, unknown> | null> {
  if (!applicationId) return null;
  const { data, error } = await supabaseAdmin
    .from("recruitment_applications")
    .select("*")
    .eq("id", applicationId)
    .eq("posting_id", postingId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as Record<string, unknown> | null) ?? null;
}

export async function listApplicationSnapshotsForAdmin(
  slug: string,
  applicationId: string
): Promise<ApplicationSnapshotEntry[]> {
  await requireHrAdmin("recruitment");
  const adm = await getPostingForAdmin(slug);
  if (!adm) return [];
  const row = await applicationOfPosting(adm.posting.id, applicationId);
  if (!row) return [];
  return listApplicationSnapshots(String(row.id));
}

export async function restoreApplicationSnapshotForAdmin(
  slug: string,
  applicationId: string,
  snapshotId: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const me = await requireHrAdmin("recruitment");
    if (!me.isM0) return { ok: false, message: "작성 이력 복구는 관장·부장만 할 수 있습니다." };
    const adm = await getPostingForAdmin(slug);
    if (!adm) return { ok: false, message: "공고를 찾을 수 없습니다." };
    const row = await applicationOfPosting(adm.posting.id, applicationId);
    if (!row) return { ok: false, message: "지원서를 찾을 수 없습니다." };
    if (row.status !== "draft")
      return { ok: false, message: "작성 중(접수 전) 지원서만 복구할 수 있습니다." };
    const data = await getApplicationSnapshotData(String(row.id), snapshotId);
    if (!data) return { ok: false, message: "작성 이력을 찾을 수 없습니다." };

    // 복구 직전 지금 내용도 남김(복구를 다시 되돌릴 수 있게). 파일은 지우지 않습니다.
    await recordApplicationSnapshot(String(row.id), "before_restore", row);
    const { error } = await supabaseAdmin
      .from("recruitment_applications")
      .update({ ...applicationSnapshot(data), updated_at: new Date().toISOString() })
      .eq("id", String(row.id))
      .eq("status", "draft");
    if (error) throw new Error(error.message);
    revalidatePath(`/hr/recruitment/${slug}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "복구하지 못했습니다." };
  }
}
