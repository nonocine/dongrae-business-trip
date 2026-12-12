"use server";

import { revalidatePath } from "next/cache";
import {
  supabase,
  signHrDocument,
  parseEducationInput,
  parseCareerInput,
  type EmployeeEducation,
  type EmployeeCareer,
} from "@/lib/supabase";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  requireInterviewJudge,
  getInterviewJudgeContext,
} from "@/app/(app)/hr/recruitment/[slug]/actions";
import { hasHrScope } from "@/app/(app)/hr/actions";
import { INTERVIEW_ITEMS, INTERVIEW_MAX } from "@/lib/recruitmentScore";

// =====================================================================
// 면접 채점 — /recruitment/[slug]/interview
//   * 외부 심사위원도 URL 받아서 접속(외부위원 로그인 → 서명 쿠키).
//   * 지원자 정보가 나가는 액션은 모두 서버에서 위원 신원을 확인합니다
//     (requireInterviewJudge / getInterviewJudgeContext).
//   * 정상 운영 환경에서는 면접관에게 직접 URL 안내하여 사용.
// =====================================================================

export type InterviewPosting = {
  id: string;
  slug: string;
  title: string;
  field: string;
};

export type InterviewCandidate = {
  application_id: string;
  applicant_id: string;
  applicant_number: string;
  name: string;
  birth_date: string;
  scored: boolean; // 본인(reviewer_id)이 이미 채점했는지
  my_total: number | null; // 본인이 준 총점(미채점이면 null)
  my_absent: boolean; // 본인이 불참 처리했는지
};

// 공고 조회 — published / closed 둘 다 허용 (마감 후에도 면접 진행 가능).
export async function getInterviewPosting(
  slug: string
): Promise<InterviewPosting | null> {
  if (!slug) return null;
  const { data, error } = await supabase
    .from("recruitment_postings")
    .select("id,slug,title,field,status")
    .eq("slug", slug)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const r = data as Record<string, unknown>;
  const status = String(r.status ?? "");
  if (status !== "published" && status !== "closed") return null;
  return {
    id: String(r.id ?? ""),
    slug: String(r.slug ?? ""),
    title: String(r.title ?? ""),
    field: String(r.field ?? ""),
  };
}

// 면접 대상자 — 서류합격 이후 단계.
//   * reviewerName 이 주어지면 본인이 이미 채점한 지원자 표시(scored=true).
//   * 2026-10: 지원자 이름·생년월일이 나가므로 서버에서 신원을 확인합니다.
//     통과 = 이 공고의 심사위원(외부위원 서명 쿠키 / 배정된 내부위원 직원 로그인 —
//     requireInterviewJudge 와 같은 판정) 또는 채용 관리 권한 M0(hasHrScope).
//     그 외(로그인 없음·일반 직원)는 거부합니다. 메시지에 "로그인" 이 들어가면
//     화면이 외부위원 로그인 안내를 띄웁니다.
export async function listInterviewCandidates(
  slug: string,
  reviewerName: string
): Promise<InterviewCandidate[]> {
  const p = await getInterviewPosting(slug);
  if (!p) return [];
  const judge = await getInterviewJudgeContext(p.id);
  if (!judge && !(await hasHrScope("recruitment"))) {
    throw new Error("외부위원 로그인이 필요합니다. 이 공고의 심사위원만 면접 대상자를 볼 수 있습니다.");
  }

  const { data: apps, error } = await supabaseAdmin
    .from("recruitment_applications")
    .select(
      "id, applicant_id, status, name, birth_date, person:recruitment_applicants(applicant_number)"
    )
    .eq("posting_id", p.id)
    .in("status", [
      "screening_passed",
      "interview_passed",
      "interview_failed",
      "final_passed",
      "final_rejected",
    ]);
  if (error) throw new Error(error.message);
  if (!apps) return [];

  const appIds = apps.map((x) => String((x as { id: unknown }).id));
  // appId → 본인 점수(총점·불참). 채점 여부는 이 맵의 존재로 판정.
  const myScores = new Map<string, { total: number | null; absent: boolean }>();
  if (appIds.length > 0) {
    // 본인 점수는 위원 신원(reviewer_id = recruitment_judges.id, UUID) 기준으로 조회.
    //   외부·내부 위원 모두 reviewer_id 로 저장되므로 이름 표기 차이에 영향받지 않음.
    //   신원 확인이 안 되는 경우(미인증)에만 입력 이름(reviewer_name)으로 폴백.
    const rn = reviewerName.trim();
    if (judge || rn.length > 0) {
      const base = supabaseAdmin
        .from("recruitment_scores")
        .select("application_id, total_score, is_absent")
        .eq("stage", "interview")
        .in("application_id", appIds);
      const { data: scored } = await (judge
        ? base.eq("reviewer_id", judge.judgeId)
        : base.eq("reviewer_name", rn));
      for (const x of scored ?? []) {
        const r = x as {
          application_id: unknown;
          total_score: unknown;
          is_absent: unknown;
        };
        myScores.set(String(r.application_id), {
          total: r.total_score == null ? null : Number(r.total_score),
          absent: r.is_absent === true,
        });
      }
    }
  }

  return apps.map((row) => {
    const r = row as Record<string, unknown>;
    // 2026-12 — 이름·생년월일은 이 공고 지원서 행, 접수번호는 카카오 계정 행.
    const person = r.person as Record<string, unknown> | null;
    const app: Record<string, unknown> = { ...r, applicant_number: person?.applicant_number };
    const appId = String(r.id ?? "");
    const mine = myScores.get(appId);
    return {
      application_id: appId,
      applicant_id: String(r.applicant_id ?? ""),
      applicant_number: String(app?.applicant_number ?? ""),
      name: String(app?.name ?? ""),
      birth_date: String(app?.birth_date ?? ""),
      scored: mine != null,
      my_total: mine ? mine.total : null,
      my_absent: mine ? mine.absent : false,
    };
  });
}

export async function saveInterviewScore(
  formData: FormData
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const slug = String(formData.get("slug") ?? "").trim();
    const applicationId = String(
      formData.get("application_id") ?? ""
    ).trim();
    const signature = String(formData.get("signature") ?? "").trim();

    if (!slug) return { ok: false, message: "공고 정보가 누락되었습니다." };
    if (!applicationId)
      return { ok: false, message: "지원자가 선택되지 않았습니다." };

    const p = await getInterviewPosting(slug);
    if (!p) return { ok: false, message: "공고를 찾을 수 없습니다." };

    // (1) 위원 권한 확인 — 외부위원 쿠키 OR 이 공고의 활성 내부위원(로그인 직원).
    //     requireInterviewJudge 가 위원 활성·공고 일치·status 까지 재검증하므로
    //     미인증/미배정/공고 종료면 throw → 명확한 메시지로 거부.
    //     service_role 전환 후 RLS 가 없으므로 이 액션이 유일한 방어선입니다.
    let judge: Awaited<ReturnType<typeof requireInterviewJudge>>;
    try {
      judge = await requireInterviewJudge(p.id);
    } catch (e) {
      return {
        ok: false,
        message:
          e instanceof Error
            ? e.message
            : "채점 권한이 없습니다. 다시 로그인해주세요.",
      };
    }

    // 서명은 외부위원에게만 필수(인트로에서 수집). 내부위원은 로그인 직원이라
    //   이름·서명 화면을 건너뛰므로 서명 없이 저장합니다.
    if (
      judge.judgeType === "external" &&
      (!signature || !signature.startsWith("data:image/"))
    ) {
      return { ok: false, message: "서명이 필요합니다." };
    }

    // (2) 지원자 검증 — application_id 가 이 공고에 실제로 속한 지원서인지 확인.
    const { data: appRow, error: appErr } = await supabaseAdmin
      .from("recruitment_applications")
      .select("id, posting_id")
      .eq("id", applicationId)
      .maybeSingle();
    if (appErr) throw new Error(appErr.message);
    if (
      !appRow ||
      String((appRow as { posting_id?: unknown }).posting_id) !== p.id
    ) {
      return { ok: false, message: "이 공고의 지원자가 아닙니다." };
    }

    // 채점 주체는 인증된 위원(클라이언트가 보낸 이름은 신뢰하지 않음).
    //   외부위원=세션명, 내부위원=로그인 직원명. 둘 다 reviewer_id 는 judge.id(UUID).
    const reviewerName = judge.name;

    const isAbsent = String(formData.get("is_absent") ?? "") === "true";

    // 항목 점수 — q1~q4 정의·배점·허용값은 INTERVIEW_ITEMS(lib) 단일 기준.
    //   불참이면 모두 0. 그 외엔 정의된 보기 값(택1)만 허용.
    const qvals: Record<string, number> = { q1: 0, q2: 0, q3: 0, q4: 0 };
    if (!isAbsent) {
      for (const it of INTERVIEW_ITEMS) {
        const v = Number(formData.get(it.key) ?? NaN);
        if (!it.options.some((o) => o.value === v)) {
          return {
            ok: false,
            message: `${it.title} 항목의 점수가 유효하지 않습니다.`,
          };
        }
        qvals[it.key] = v;
      }
    }
    const q1 = qvals.q1;
    const q2 = qvals.q2;
    const q3 = qvals.q3;
    const q4 = qvals.q4;
    const total = isAbsent ? 0 : q1 + q2 + q3 + q4;
    const memoRaw = String(formData.get("memo") ?? "").trim();
    const memo = memoRaw.length > 0 ? memoRaw : null;

    const { error } = await supabaseAdmin.from("recruitment_scores").upsert(
      {
        application_id: applicationId,
        stage: "interview",
        // (4) 중복 채점 방지 — 충돌 키는 (application_id, stage, reviewer_id).
        //     reviewer_id = judgeId 로 동명이인 위원도 구분(서로 덮어쓰지 않음).
        //     reviewer_name 은 표시용으로 계속 저장(충돌 키에서는 제외).
        reviewer_name: reviewerName,
        reviewer_id: judge.judgeId,
        scores: {
          q1,
          q2,
          q3,
          q4,
          signature_data_url: signature || null,
        },
        total_score: total,
        max_score: INTERVIEW_MAX,
        is_absent: isAbsent,
        memo,
        submitted_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "application_id,stage,reviewer_id" }
    );
    if (error) throw new Error(error.message);

    revalidatePath(`/recruitment/${slug}/interview`);
    revalidatePath(`/hr/recruitment/${slug}`);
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
// 본인 면접 채점 불러오기 — "다시 채점(수정)" 진입 시 폼 초기값 복원용.
//   * 현재 인증된 위원(reviewer_id) 본인 점수만 반환. 타 위원 점수는 조회 불가.
//   * 기존 점수가 없으면 score=null(신규 채점).
//   * is_absent 인 경우 q 값은 null 로 비워 폼이 깔끔하게 시작되게 합니다.
// =====================================================================
export type MyInterviewScore = {
  q1: number | null;
  q2: number | null;
  q3: number | null;
  q4: number | null;
  is_absent: boolean;
  memo: string | null;
};

export async function getMyInterviewScore(
  applicationId: string
): Promise<
  | { ok: true; score: MyInterviewScore | null }
  | { ok: false; message: string }
> {
  try {
    const appId = applicationId?.trim() ?? "";
    if (!appId) return { ok: false, message: "지원서 정보가 누락되었습니다." };

    // 지원서 → 소속 공고 확인.
    const { data: appRow, error: aErr } = await supabaseAdmin
      .from("recruitment_applications")
      .select("id, posting_id")
      .eq("id", appId)
      .maybeSingle();
    if (aErr) throw new Error(aErr.message);
    if (!appRow) return { ok: false, message: "지원서를 찾을 수 없습니다." };
    const postingId = String(
      (appRow as { posting_id?: unknown }).posting_id ?? ""
    );

    // 인증 — 본인(위원) 신원 확인(외부 쿠키 OR 이 공고 활성 내부위원).
    const judge = await requireInterviewJudge(postingId);

    // 본인 reviewer_id 점수만 조회.
    const { data: row, error: sErr } = await supabaseAdmin
      .from("recruitment_scores")
      .select("scores, is_absent, memo")
      .eq("application_id", appId)
      .eq("stage", "interview")
      .eq("reviewer_id", judge.judgeId)
      .maybeSingle();
    if (sErr) throw new Error(sErr.message);
    if (!row) return { ok: true, score: null };

    const r = row as { scores?: unknown; is_absent?: unknown; memo?: unknown };
    const s = (r.scores ?? {}) as Record<string, unknown>;
    const isAbsent = r.is_absent === true;
    const num = (v: unknown): number | null => {
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };
    return {
      ok: true,
      score: {
        q1: isAbsent ? null : num(s.q1),
        q2: isAbsent ? null : num(s.q2),
        q3: isAbsent ? null : num(s.q3),
        q4: isAbsent ? null : num(s.q4),
        is_absent: isAbsent,
        memo:
          typeof r.memo === "string" && r.memo.trim().length > 0
            ? r.memo
            : null,
      },
    };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "기존 채점을 불러오지 못했습니다.",
    };
  }
}

// =====================================================================
// 2-D-6) 면접 지원서 상세 — 좌측 패널용
//   * requireInterviewJudge 로 인증(외부위원 쿠키 OR 이 공고의 활성 내부위원)
//     + 해당 공고 소속 확인.
//   * supabaseAdmin(service_role)로 조회. 심사위원은 채점 판단에 필요한
//     생년월일·주소까지 볼 수 있습니다(연락처·이메일 등 그 외 민감정보 제외).
// =====================================================================
export type InterviewDoc = {
  key: string;
  label: string;
  url: string | null;
  kind: "pdf" | "image" | "other";
};

export type InterviewApplicantDetail = {
  name: string;
  field: string;
  birth_date: string | null;
  address: string | null;
  photo_url: string | null; // 증명사진 signed URL(없으면 null)
  education: EmployeeEducation[];
  career: EmployeeCareer[];
  motivation: string | null;
  self_development: string | null;
  career_summary: string | null;
  philosophy: string | null;
  documents: InterviewDoc[];
};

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

type ReqDoc = { key: string; label: string };
function normalizeRequiredDocs(raw: unknown): ReqDoc[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (x): x is Record<string, unknown> =>
        x != null && typeof x === "object" && !Array.isArray(x)
    )
    .map((x) => ({
      key: String(x.key ?? "").trim(),
      label: String(x.label ?? "").trim(),
    }))
    .filter((d) => d.key.length > 0 && d.label.length > 0);
}

function docKind(path: string | null | undefined): InterviewDoc["kind"] {
  if (!path) return "other";
  const lower = path.toLowerCase();
  if (lower.endsWith(".pdf")) return "pdf";
  if (/\.(jpe?g|png|webp|gif)$/.test(lower)) return "image";
  return "other";
}

export async function getInterviewApplicantDetail(
  applicationId: string
): Promise<
  | { ok: true; detail: InterviewApplicantDetail }
  | { ok: false; message: string }
> {
  try {
    const appId = applicationId?.trim() ?? "";
    if (!appId) return { ok: false, message: "지원서 정보가 누락되었습니다." };

    // 지원서 행을 먼저 조회해 소속 공고를 확인합니다(데이터는 인증 통과 후에만 반환).
    const { data: appRow, error: aErr } = await supabaseAdmin
      .from("recruitment_applications")
      .select(
        "id, posting_id, name, birth_date, address, photo_url, education, career, motivation, self_development, career_summary, philosophy, documents"
      )
      .eq("id", appId)
      .maybeSingle();
    if (aErr) throw new Error(aErr.message);
    if (!appRow) return { ok: false, message: "지원서를 찾을 수 없습니다." };
    const row = appRow as Record<string, unknown>;
    const postingId = String(row.posting_id ?? "");

    // 인증 — 외부위원 쿠키 OR 이 공고의 활성 내부위원만. 권한 없으면 throw → catch.
    //   해당 공고에 배정된 위원인지까지 requireInterviewJudge 가 검증하므로,
    //   별도의 "이 공고의 지원자가 아닙니다" 체크는 여기에 포함됩니다.
    await requireInterviewJudge(postingId);

    // 2026-12 — 지원서 입력값은 이 공고 지원서 행에 있습니다.
    const applicant = row;

    // 공고 분야 + 첨부서류 정의(라벨/순서).
    const { data: posting } = await supabaseAdmin
      .from("recruitment_postings")
      .select("field, required_documents")
      .eq("id", postingId)
      .maybeSingle();
    const field = String((posting as { field?: unknown } | null)?.field ?? "");
    const requiredDocs = normalizeRequiredDocs(
      (posting as { required_documents?: unknown } | null)?.required_documents
    );

    // 첨부 — 정의된 항목 순서로 1시간 signed URL 발급. 정의 외 키는 뒤에 추가.
    const docMap = normalizeDocuments(applicant.documents);
    const documents: InterviewDoc[] = [];
    for (const rd of requiredDocs) {
      const path = docMap[rd.key];
      documents.push({
        key: rd.key,
        label: rd.label,
        url: path ? await signHrDocument(path) : null,
        kind: docKind(path),
      });
    }
    for (const [k, p] of Object.entries(docMap)) {
      if (!requiredDocs.find((d) => d.key === k)) {
        documents.push({
          key: k,
          label: k,
          url: await signHrDocument(p),
          kind: docKind(p),
        });
      }
    }

    // 증명사진 — 서류 화면과 동일하게 signHrDocument 로 signed URL 발급.
    const photo_url = await signHrDocument(
      (applicant.photo_url as string | null) ?? null
    );

    return {
      ok: true,
      detail: {
        name: String(applicant.name ?? ""),
        field,
        birth_date: (applicant.birth_date as string | null) ?? null,
        address: (applicant.address as string | null) ?? null,
        photo_url,
        education: parseEducationInput(jsonbToString(applicant.education)),
        career: parseCareerInput(jsonbToString(applicant.career)),
        motivation: (applicant.motivation as string | null) ?? null,
        self_development: (applicant.self_development as string | null) ?? null,
        career_summary: (applicant.career_summary as string | null) ?? null,
        philosophy: (applicant.philosophy as string | null) ?? null,
        documents,
      },
    };
  } catch (e) {
    return {
      ok: false,
      message: e instanceof Error ? e.message : "지원서를 불러오지 못했습니다.",
    };
  }
}
