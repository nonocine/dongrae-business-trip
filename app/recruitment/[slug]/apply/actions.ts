"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import {
  notifyRecruitment,
  postingApplicationCounts,
  recruitmentAdminUrl,
} from "@/lib/recruitmentNotify";
import { draftStartNotice, notifyDisplayName, submitNotice } from "@/lib/recruitmentNotifyText";
import {
  supabase,
  parseEducationInput,
  parseLicenseInput,
  parseCareerInput,
  parseAwardInput,
  parseTrainingInput,
  signHrDocument,
  removeHrDocuments,
  HR_DOCUMENTS_BUCKET,
  type EmployeeEducation,
  type EmployeeLicense,
  type EmployeeCareer,
  type EmployeeAward,
  type EmployeeTraining,
} from "@/lib/supabase";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { verifyPayload } from "@/lib/signedCookie";
import { applicantNumberLast4 } from "@/lib/applicantNumber";
import { sendPlainMail, isMailerConfigured } from "@/lib/mailer";
import { recruitmentMyUrl } from "@/lib/siteUrl";
import { receiptSmsText, smsPhoneProblem } from "@/lib/recruitmentSms";
import { sendRecruitmentSms } from "@/lib/recruitmentSmsServer";
import {
  APPLICANT_DOC_MAX,
  APPLICANT_DOC_TYPES,
  APPLICANT_PHOTO_MAX,
  APPLICANT_PHOTO_TYPES,
  applicantFileKindOf,
  applicantStoragePath,
  canSignApplicantPath,
  checkApplicantFile,
  isInPostingFolder,
  isSafeSlot,
  resolveOwnApplicant,
  type ApplicantFileKind,
} from "@/lib/applicantUpload";
import {
  applicationDownloadName,
  applicationFilePaths,
  applicationFileSlots,
  applicationSlotPath,
  applicationSnapshot,
  normalizeDocumentMap,
  APPLICATION_PHOTO_SLOT,
  type ApplicationFileVersion,
} from "@/lib/recruitmentApplicationData";
import { fillEmptyFromPrevious, pickPreviousApplication } from "@/lib/recruitmentDraftHistory";
import {
  getApplicationSnapshotData,
  recordApplicationSnapshot,
} from "@/lib/recruitmentSnapshotsServer";

// =====================================================================
// 채용 지원 — 외부 지원자가 채용 공고에 직접 접수하는 흐름
//   * 본인 확인 — 카카오 로그인(kakao_id). 이메일은 연락처로만 사용.
//   * 임시저장 → 첨부서류 업로드 → 동의 → 최종 제출 순서.
//   * 2026-12 — 지원서 입력값은 공고별 지원(recruitment_applications)에 저장합니다.
//     카카오 계정 행(recruitment_applicants)은 '같은 사람' 확인과 접수번호만 씁니다.
//     → 다른 공고에 지원해도 이전 공고 지원서는 바뀌지 않습니다.
//     새 공고는 [이전 지원서 불러오기](loadPreviousApplication)로 복사해 채웁니다.
//   * 제출 후 마감 전 수정 — [수정하기](startEditApplication) → 수정 내용은 edit_draft 에만
//     저장(심사는 계속 마지막 제출본) → [다시 제출] 때 직전 제출본을
//     recruitment_application_versions 에 보관하고 본문을 바꿉니다. 마감 후에는 모두 거부.
//   * 첨부서류는 hr-documents Private 버킷의
//     recruitment/{posting_id}/{applicant_id}/ 경로에 저장됩니다.
// =====================================================================

// 카카오 세션 쿠키 — /api/auth/kakao/callback 에서 세팅.
const KAKAO_ID_COOKIE = "kakao_id";
const KAKAO_NICKNAME_COOKIE = "kakao_nickname";

// 상태 변경 기록(recruitment_status_logs)에 남는 '누가' — 지원자 본인.
const APPLICANT_ACTOR = "지원자 본인";

// 지원 불가 사항 확인 문구 — 화면(ApplyForm)과 같은 문장.
const NO_DISQUALIFICATION_TEXT = "공고의 지원 불가 사항에 해당하지 않음을 확인합니다.";

export type KakaoSession = {
  kakaoId: string;
  nickname: string;
};

// 카카오 세션 — kakao_id 쿠키는 HMAC 서명본만 신뢰합니다(SEC-3a 패턴).
//   * 서명이 없거나 어긋나면 미로그인으로 취급합니다. 무서명 폴백은 두지 않습니다
//     — 폴백이 있으면 서명을 떼고 보내는 것만으로 우회되어 의미가 없습니다.
//   * 배포 시점의 기존 카카오 로그인은 무효가 되어 재로그인이 필요합니다.
export async function getKakaoSession(): Promise<KakaoSession | null> {
  const store = await cookies();
  const parsed = verifyPayload<{ kakaoId?: unknown }>(
    store.get(KAKAO_ID_COOKIE)?.value
  );
  const id = typeof parsed?.kakaoId === "string" ? parsed.kakaoId : "";
  if (!id) return null;
  return {
    kakaoId: id,
    nickname: store.get(KAKAO_NICKNAME_COOKIE)?.value ?? "",
  };
}

export async function logoutKakao(): Promise<void> {
  const store = await cookies();
  store.delete(KAKAO_ID_COOKIE);
  store.delete(KAKAO_NICKNAME_COOKIE);
}

// 지원자 화면 [로그아웃] — 카카오 세션 쿠키를 지우고 공고 상세 주소를 돌려줍니다
//   (저장은 화면이 먼저 끝낸 뒤 부릅니다). 공용 컴퓨터에서 다 쓴 뒤 쓰라고 안내.
export async function logoutApplicant(slug: string): Promise<{ href: string }> {
  await logoutKakao();
  const safe = /^[A-Za-z0-9_-]{1,128}$/.test(slug ?? "") ? slug : "";
  return { href: safe ? `/recruitment/${safe}` : "/recruitment" };
}

async function requireKakaoId(): Promise<string> {
  const s = await getKakaoSession();
  if (!s) throw new Error("카카오 로그인이 필요합니다.");
  return s.kakaoId;
}

// 공고가 정의하는 필수/선택 첨부서류 항목
export type RequiredDoc = {
  key: string;
  label: string;
  required: boolean;
};

// 지원 페이지에서 필요한 채용 공고 정보 — 조회 페이지보다 필드가 많습니다.
export type ApplyPosting = {
  id: string;
  slug: string;
  title: string;
  field: string;
  application_start: string;
  application_end: string;
  status: string;
  // 제출 서류 5종 필수/선택 — recruitment_postings.required_documents jsonb 그대로.
  required_documents: RequiredDoc[];
  // 지원 불가(결격사유) — 적혀 있으면 제출 때 '해당하지 않음' 확인이 필수.
  disqualifications: string | null;
};

// 지원서 입력값(화면 폼) — id·applicant_number 는 카카오 계정 행, 나머지는 이 공고 지원서.
export type RecruitmentApplicant = {
  id: string;
  applicant_number: string;
  kakao_id: string | null;
  name: string;
  birth_date: string;
  gender: "M" | "F" | null;
  address: string | null;
  email: string;
  phone: string;
  photo_url: string | null;
  education: EmployeeEducation[];
  licenses: EmployeeLicense[];
  career: EmployeeCareer[];
  awards: EmployeeAward[];
  trainings: EmployeeTraining[];
  motivation: string | null;
  self_development: string | null;
  career_summary: string | null;
  philosophy: string | null;
  documents: Record<string, string>;
  agreed_privacy: boolean;
  agreed_criminal_check: boolean;
  agreed_truth: boolean;
  // 지원 불가 사항 미해당 확인 — 새 칸 없이 consent_snapshot.agreed.no_disqualification 에 기록.
  agreed_no_disqualification: boolean;
  consent_signature: string | null;
  consent_signature_type: "drawn" | "typed" | null;
};

export type RecruitmentApplicationStatus =
  | "draft"
  | "submitted"
  | "screening_passed"
  | "screening_failed"
  | "interview_passed"
  | "interview_failed"
  | "final_passed"
  | "final_rejected";

export type RecruitmentApplication = {
  id: string;
  posting_id: string;
  applicant_id: string;
  status: RecruitmentApplicationStatus;
  submitted_at: string | null;
  // 제출 후 마감 전 수정 중(edit_draft 있음) — 다시 제출 전까지 심사는 마지막 제출본.
  editing: boolean;
  // 수정 재제출 횟수(0 = 처음 제출본 그대로).
  revision_count: number;
  last_submitted_at: string | null;
  // 마지막 저장(작성 중·수정 중 내용 포함) — '마지막 저장 n분 전' 표시용.
  updated_at: string | null;
};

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

// jsonb 컬럼은 객체/배열로 내려올 수도, 문자열로 내려올 수도 있어
// 기존 parseXxxInput(string|null) 헬퍼에 맞춰 문자열로 정규화합니다.
function jsonbToString(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === "string") return v;
  try {
    return JSON.stringify(v);
  } catch {
    return null;
  }
}

// 지원서 입력값(form) + 카카오 계정(id·접수번호) → 화면용 지원자.
function formToApplicant(
  form: Record<string, unknown> | null,
  person: { id: string; applicant_number: string; kakao_id: string | null }
): RecruitmentApplicant {
  const raw = form ?? {};
  return {
    id: person.id,
    applicant_number: person.applicant_number,
    kakao_id: person.kakao_id,
    name: String(raw.name ?? ""),
    birth_date: String(raw.birth_date ?? ""),
    gender: (raw.gender as "M" | "F" | null) ?? null,
    address: (raw.address as string | null) ?? null,
    email: String(raw.email ?? ""),
    phone: String(raw.phone ?? ""),
    photo_url: (raw.photo_url as string | null) ?? null,
    education: parseEducationInput(jsonbToString(raw.education)),
    licenses: parseLicenseInput(jsonbToString(raw.licenses)),
    career: parseCareerInput(jsonbToString(raw.career)),
    awards: parseAwardInput(jsonbToString(raw.awards)),
    trainings: parseTrainingInput(jsonbToString(raw.trainings)),
    motivation: (raw.motivation as string | null) ?? null,
    self_development: (raw.self_development as string | null) ?? null,
    career_summary: (raw.career_summary as string | null) ?? null,
    philosophy: (raw.philosophy as string | null) ?? null,
    documents: normalizeDocumentMap(raw.documents),
    agreed_privacy: raw.agreed_privacy === true,
    agreed_criminal_check: raw.agreed_criminal_check === true,
    agreed_truth: raw.agreed_truth === true,
    agreed_no_disqualification:
      ((raw.consent_snapshot as { agreed?: { no_disqualification?: unknown } } | null)
        ?.agreed?.no_disqualification ?? false) === true,
    consent_signature: (raw.consent_signature as string | null) ?? null,
    consent_signature_type:
      raw.consent_signature_type === "drawn" ||
      raw.consent_signature_type === "typed"
        ? raw.consent_signature_type
        : null,
  };
}

function editDraftOf(raw: Record<string, unknown>): Record<string, unknown> | null {
  const d = raw.edit_draft;
  return d != null && typeof d === "object" && !Array.isArray(d)
    ? (d as Record<string, unknown>)
    : null;
}

function normalizeApplication(
  raw: Record<string, unknown>
): RecruitmentApplication {
  return {
    id: String(raw.id ?? ""),
    posting_id: String(raw.posting_id ?? ""),
    applicant_id: String(raw.applicant_id ?? ""),
    status: (raw.status as RecruitmentApplicationStatus) ?? "draft",
    submitted_at: (raw.submitted_at as string | null) ?? null,
    editing: editDraftOf(raw) != null,
    revision_count: Number(raw.revision_count ?? 0) || 0,
    last_submitted_at: (raw.last_submitted_at as string | null) ?? null,
    updated_at: (raw.updated_at as string | null) ?? null,
  };
}

// =====================================================================
// 공고 조회 — 지원 페이지 진입 시 사용
// =====================================================================
export async function getApplyPosting(
  slug: string
): Promise<ApplyPosting | null> {
  if (!slug) return null;
  const { data, error } = await supabase
    .from("recruitment_postings")
    .select("*")
    .eq("slug", slug)
    .eq("status", "published")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const r = data as Record<string, unknown>;

  // 제출 서류 필수/선택은 required_documents jsonb 의 값(목록형)을 그대로 사용.
  const requiredDocuments = normalizeRequiredDocs(r.required_documents);

  return {
    id: String(r.id ?? ""),
    slug: String(r.slug ?? ""),
    title: String(r.title ?? ""),
    field: String(r.field ?? ""),
    application_start: String(r.application_start ?? ""),
    application_end: String(r.application_end ?? ""),
    status: String(r.status ?? ""),
    required_documents: requiredDocuments,
    disqualifications:
      typeof r.disqualifications === "string" && r.disqualifications.trim()
        ? r.disqualifications.trim()
        : null,
  };
}

// 카카오 계정 행(같은 사람) — 없으면 null.
async function findPerson(
  kakaoId: string
): Promise<{ id: string; applicant_number: string; kakao_id: string | null } | null> {
  const { data, error } = await supabaseAdmin
    .from("recruitment_applicants")
    .select("id, applicant_number, kakao_id")
    .eq("kakao_id", kakaoId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const r = data as Record<string, unknown>;
  return {
    id: String(r.id ?? ""),
    applicant_number: String(r.applicant_number ?? ""),
    kakao_id: (r.kakao_id as string | null) ?? null,
  };
}

// 카카오 계정 행 — 없으면 만듭니다(지원서 내용은 넣지 않음).
async function ensurePerson(
  kakaoId: string
): Promise<{ id: string; applicant_number: string; kakao_id: string | null }> {
  const found = await findPerson(kakaoId);
  if (found) return found;
  const applicantNumber = generateApplicantNumber();
  const { data: inserted, error: insErr } = await supabaseAdmin
    .from("recruitment_applicants")
    .insert({ applicant_number: applicantNumber, kakao_id: kakaoId })
    .select("id")
    .single();
  if (insErr) throw new Error(insErr.message);
  return {
    id: String((inserted as { id: unknown }).id),
    applicant_number: applicantNumber,
    kakao_id: kakaoId,
  };
}

// 이 사람의 '다른 공고' 지원서 중 불러올 만한 것 — '제출된 적 있는' 것만(작성 중 draft 는 원본 X),
//   가장 최근 제출. 없으면 null → [이전 지원서 불러오기] 버튼을 숨깁니다. (2026-12 긴급 수정)
async function findPreviousApplication(
  applicantId: string,
  excludePostingId: string
): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabaseAdmin
    .from("recruitment_applications")
    .select("*")
    .eq("applicant_id", applicantId)
    .neq("posting_id", excludePostingId)
    .is("anonymized_at", null);
  if (error) throw new Error(error.message);
  return pickPreviousApplication((data ?? []) as Record<string, unknown>[]);
}

async function postingTitleOf(postingId: string): Promise<string> {
  const { data } = await supabaseAdmin
    .from("recruitment_postings")
    .select("title")
    .eq("id", postingId)
    .maybeSingle();
  return String((data as { title?: unknown } | null)?.title ?? "").trim();
}

// =====================================================================
// 지원서 조회 — 카카오 세션의 본인 + 이 공고 지원서.
//   * applicant  = 이 공고 지원서의 '마지막 제출본(또는 작성 중)' 입력값
//   * editApplicant = 제출 후 수정 중이면 그 수정 내용(아니면 null)
//   * hasPrevious = 다른 공고에 낸 지원서가 있어 [이전 지원서 불러오기] 가능
// =====================================================================
export async function getApplicationDraft(slug: string): Promise<{
  applicant: RecruitmentApplicant;
  editApplicant: RecruitmentApplicant | null;
  application: RecruitmentApplication | null;
  hasPrevious: boolean;
  // 불러오기 확인창 문구 — "○○ 공고에 낸 지원서(○월 ○일)".
  previous: { postingTitle: string; submittedAt: string | null } | null;
} | null> {
  const session = await getKakaoSession();
  if (!session || !slug) return null;

  const posting = await getApplyPosting(slug);
  if (!posting) return null;

  const person = await findPerson(session.kakaoId);
  if (!person) return null;

  const row = await findExistingApplication(posting.id, person.id);
  const prev = await findPreviousApplication(person.id, posting.id);
  const draft = row ? editDraftOf(row) : null;

  return {
    applicant: formToApplicant(row, person),
    editApplicant: draft ? formToApplicant(draft, person) : null,
    application: row ? normalizeApplication(row) : null,
    hasPrevious: prev != null,
    previous: prev
      ? {
          postingTitle: await postingTitleOf(String(prev.posting_id ?? "")),
          submittedAt: (prev.last_submitted_at as string | null) ?? (prev.submitted_at as string | null) ?? null,
        }
      : null,
  };
}

// =====================================================================
// 공통 헬퍼
// =====================================================================
type SaveOk = {
  ok: true;
  applicantId: string;
  applicationId: string;
  applicantNumber: string;
};
type SaveErr = { ok: false; message: string };

// 폼 → 행 변환에 쓰는 헬퍼
function strOrNull(formData: FormData, key: string): string | null {
  const v = formData.get(key);
  if (v == null) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
}

function boolOn(formData: FormData, key: string): boolean {
  const v = formData.get(key);
  return v === "on" || v === "true";
}

// 지원자 번호 — 전역 unique. 충돌 가능성 매우 낮음(타임스탬프 base36 + 4자리 난수).
function generateApplicantNumber(): string {
  const ts = Date.now().toString(36).toUpperCase();
  const rnd = Math.floor(Math.random() * 10000)
    .toString()
    .padStart(4, "0");
  return `A-${ts}-${rnd}`;
}

// 동의 스냅샷(consent_snapshot) 파싱 — 클라이언트가 만든 JSON 을 그대로 받아
//   kakao_id 만 서버 세션 값으로 덮어씁니다(클라이언트는 kakao_id 를 모름).
//   형식이 깨졌으면 null 로 떨어뜨려 저장하지 않습니다.
function parseConsentSnapshot(
  raw: string | null,
  kakaoId: string | null
): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    const applicant =
      obj.applicant != null &&
      typeof obj.applicant === "object" &&
      !Array.isArray(obj.applicant)
        ? (obj.applicant as Record<string, unknown>)
        : {};
    return { ...obj, applicant: { ...applicant, kakao_id: kakaoId } };
  } catch {
    return null;
  }
}

// 폼에서 지원서 입력값을 뽑아 row 모양으로 만듭니다(사진·첨부 경로는 업로드 액션이 관리).
//   * draft / submit / 수정 중 공통 사용. 미입력 텍스트 필드는 null 로 둡니다.
//   * submit 은 호출 쪽에서 필수값(이름·생년월일·이메일·전화·동의 3종) 사전 검증.
//   * 동의 서명/스냅샷은 입력돼 있을 때만 채웁니다(서명 시각 = 저장 시각).
function buildApplicationFormRow(
  formData: FormData,
  kakaoId: string | null
): Record<string, unknown> {
  const genderRaw = strOrNull(formData, "gender");
  const gender =
    genderRaw === "M" || genderRaw === "F" ? genderRaw : null;

  const education = parseEducationInput(strOrNull(formData, "education"));
  const licenses = parseLicenseInput(strOrNull(formData, "licenses"));
  const career = parseCareerInput(strOrNull(formData, "career"));
  const awards = parseAwardInput(strOrNull(formData, "awards"));
  const trainings = parseTrainingInput(strOrNull(formData, "trainings"));

  const consentSignature = strOrNull(formData, "consent_signature");
  const consentTypeRaw = strOrNull(formData, "consent_signature_type");
  const consentSignatureType =
    consentTypeRaw === "drawn" || consentTypeRaw === "typed"
      ? consentTypeRaw
      : null;
  const consentSnapshot = parseConsentSnapshot(
    strOrNull(formData, "consent_snapshot"),
    kakaoId
  );

  return {
    name: strOrNull(formData, "name"),
    birth_date: strOrNull(formData, "birth_date"),
    gender,
    address: strOrNull(formData, "address"),
    email: strOrNull(formData, "email"),
    phone: strOrNull(formData, "phone"),
    education,
    licenses,
    career,
    awards,
    trainings,
    motivation: strOrNull(formData, "motivation"),
    self_development: strOrNull(formData, "self_development"),
    career_summary: strOrNull(formData, "career_summary"),
    philosophy: strOrNull(formData, "philosophy"),
    agreed_privacy: boolOn(formData, "agreed_privacy"),
    agreed_criminal_check: boolOn(formData, "agreed_criminal_check"),
    agreed_truth: boolOn(formData, "agreed_truth"),
    consent_signature: consentSignature,
    consent_signature_type: consentSignatureType,
    consent_snapshot: consentSnapshot,
    // 서명이 들어온 경우에만 동의 시각을 기록(제출 시 = 제출 시각).
    consent_at: consentSignature ? new Date().toISOString() : null,
  };
}

// posting 조회 + 접수 기간(시작 전/마감) 검증. 통과하면 posting 반환.
//   * 클라이언트 우회로 기간 밖 지원·임시저장·업로드·수정이 들어와도 서버에서 차단.
async function loadOpenPosting(slug: string): Promise<ApplyPosting> {
  const posting = await getApplyPosting(slug);
  if (!posting) throw new Error("공고를 찾을 수 없습니다.");
  const now = Date.now();
  if (new Date(posting.application_start).getTime() > now) {
    throw new Error("아직 접수 기간이 아닙니다.");
  }
  if (new Date(posting.application_end).getTime() < now) {
    throw new Error("접수가 마감된 공고입니다.");
  }
  return posting;
}

// 이 공고의 본인 지원서 행(전체 칸) — 없으면 null.
async function findExistingApplication(
  postingId: string,
  applicantId: string
): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabaseAdmin
    .from("recruitment_applications")
    .select("*")
    .eq("posting_id", postingId)
    .eq("applicant_id", applicantId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as Record<string, unknown> | null) ?? null;
}

// =====================================================================
// 접수완료 안내 메일 — 지원자 본인에게. 접수번호(특히 뒷 4자리)를 알려주는 것이
//   주목적입니다. 대외 공고는 뒷 4자리로만 본인을 표기하기 때문입니다.
//   * export 하지 않는 내부 헬퍼("use server" 파일은 async export 만 허용).
//   * 호출처에서 try/catch 로 감싸 실패를 격리합니다.
// =====================================================================
async function sendApplicationReceiptMail(input: {
  to: string | null;
  applicantName: string;
  applicantNumber: string;
  postingTitle: string;
  postingField: string;
  slug: string;
}): Promise<void> {
  const to = (input.to ?? "").trim();
  // 이메일이 없거나 발송 설정이 없으면 조용히 건너뜁니다(에러 아님).
  if (!to || !isMailerConfigured()) return;

  const last4 = applicantNumberLast4(input.applicantNumber);
  const applyUrl = recruitmentMyUrl(input.slug);

  // null = 값이 없어 생략할 줄, "" = 의도한 빈 줄.
  const lines: (string | null)[] = [
    `${input.applicantName}님, 지원서 접수가 정상적으로 완료되었습니다.`,
    "",
    `[지원 공고] ${input.postingTitle}`,
    input.postingField ? `[모집 분야] ${input.postingField}` : null,
    "",
    "────────────────────────",
    `접수번호 뒷 4자리 :  ${last4}`,
    "────────────────────────",
    `전체 접수번호 : ${input.applicantNumber}`,
    "",
    "면접 대상자 공고와 최종 합격자 공고에는 응시자 보호를 위해 성명 일부와",
    `접수번호를 비공개 처리합니다. 본인 여부는 위 접수번호 뒷 4자리(${last4})로`,
    "확인해 주시기 바랍니다.",
    "",
    "접수 마감 전까지는 같은 카카오 계정으로 로그인해 제출한 지원서를 수정해",
    "다시 제출할 수 있고, 마감 뒤에도 채용 절차가 끝나기 전까지는 제출한",
    "지원서를 다시 확인하실 수 있습니다.",
    applyUrl,
    "",
    "본 메일은 발신 전용입니다.",
    "동래구청소년센터",
  ];

  await sendPlainMail({
    to,
    subject: `[동래구청소년센터] 지원서 접수 완료 (접수번호 뒷 4자리 ${last4})`,
    text: lines.filter((l): l is string => l !== null).join("\n"),
  });
}

// 관리자 채널 알림(부가기능) — 실패해도 지원 제출에는 절대 영향 없게 완전 격리.
//   2026-12: 웹훅 대신 봇으로 채용 채널(#09_직원채용), 실패하면 관장 DM(lib/recruitmentNotify).
async function notifyAdmins(posting: ApplyPosting, slug: string, text: string): Promise<void> {
  try {
    const { submitted } = await postingApplicationCounts(posting.id);
    await notifyRecruitment(
      submitNotice({ title: posting.title, text, total: submitted, adminUrl: recruitmentAdminUrl(slug) })
    );
  } catch (notifyErr) {
    console.warn(
      "[slack] 지원 알림 실패:",
      notifyErr instanceof Error ? notifyErr.message : notifyErr
    );
  }
}

// ✏️ 작성 시작 — 이 공고에서 이 사람의 지원서 행이 처음 만들어졌을 때 1번(채용 채널).
//   이름: 지원서에 쓴 이름 → 카카오 닉네임 → "새 지원자". 실패해도 저장에는 영향 없음.
async function notifyDraftStart(posting: ApplyPosting, slug: string, formName: unknown): Promise<void> {
  try {
    const session = await getKakaoSession();
    const counts = await postingApplicationCounts(posting.id);
    await notifyRecruitment(
      draftStartNotice({
        title: posting.title,
        name: notifyDisplayName(typeof formName === "string" ? formName : null, session?.nickname),
        drafts: counts.drafts,
        submitted: counts.submitted,
        adminUrl: recruitmentAdminUrl(slug),
      })
    );
  } catch (e) {
    console.warn("[slack] 작성 시작 알림 실패:", e instanceof Error ? e.message : e);
  }
}

// =====================================================================
// 임시저장 — 어느 탭에서든 호출 가능. 어떤 필드도 필수 아님.
//   * 작성 중(draft): 이 공고 지원서 본문에 저장.
//   * 제출 후 수정 중(submitted + 마감 전): edit_draft 에만 저장 — 심사는 마지막 제출본.
//   * 그 외(심사 진행됨) 는 거부.
// =====================================================================
export async function saveApplicationDraft(
  slug: string,
  formData: FormData
): Promise<SaveOk | SaveErr> {
  try {
    const posting = await loadOpenPosting(slug);
    const kakaoId = await requireKakaoId();
    const person = await ensurePerson(kakaoId);

    const existing = await findExistingApplication(posting.id, person.id);
    const formRow = buildApplicationFormRow(formData, kakaoId);
    const nowIso = new Date().toISOString();

    if (existing && existing.status === "submitted") {
      // 제출본 수정 중 — 사진·첨부는 지금 수정 내용(없으면 제출본)의 것을 그대로.
      const base = editDraftOf(existing) ?? existing;
      const draft = {
        ...applicationSnapshot(base),
        ...formRow,
      };
      const { error } = await supabaseAdmin
        .from("recruitment_applications")
        .update({ edit_draft: draft, updated_at: nowIso })
        .eq("id", String(existing.id));
      if (error) throw new Error(error.message);
      revalidatePath(`/recruitment/${slug}/apply`);
      return {
        ok: true,
        applicantId: person.id,
        applicationId: String(existing.id),
        applicantNumber: person.applicant_number,
      };
    }
    if (existing && existing.status !== "draft") {
      return {
        ok: false,
        message: "심사가 시작된 지원서는 수정할 수 없습니다.",
      };
    }

    // recruitment_applications upsert(draft) — 이 공고 지원서에만 저장.
    const { data: appRow, error: appErr } = await supabaseAdmin
      .from("recruitment_applications")
      .upsert(
        {
          posting_id: posting.id,
          applicant_id: person.id,
          status: "draft",
          ...formRow,
          updated_at: nowIso,
        },
        { onConflict: "posting_id,applicant_id" }
      )
      .select("*")
      .single();
    if (appErr) throw new Error(appErr.message);
    const applicationId = String((appRow as { id: unknown }).id);

    // 작성 이력 — 저장된 지원서 전체를 스냅샷(같은 내용이면 건너뜀, 최근 10개). 실패해도 저장은 성공.
    try {
      await recordApplicationSnapshot(applicationId, "autosave", appRow as Record<string, unknown>);
    } catch (snapErr) {
      console.warn(
        "[recruitment] 작성 이력 저장 실패:",
        snapErr instanceof Error ? snapErr.message : snapErr
      );
    }

    // 이 공고 지원서가 방금 처음 생겼으면 관장에게 '작성 시작' 알림.
    if (!existing) await notifyDraftStart(posting, slug, formRow.name);

    revalidatePath(`/recruitment/${slug}/apply`);
    return {
      ok: true,
      applicantId: person.id,
      applicationId,
      applicantNumber: person.applicant_number,
    };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "저장 중 오류가 발생했습니다.",
    };
  }
}

// =====================================================================
// 제출 — 탭 9 동의 확인 후 호출.
//   * 처음 제출(draft → submitted) 과 수정 재제출(submitted 그대로) 둘 다 여기로.
//   * 필수 입력값(이름/생년월일/연락처/이메일) 및 필수 첨부서류 검증.
//   * 동의 3종 모두 true 여야 통과. 마감 시각 지났으면 거부.
// =====================================================================
export async function submitApplication(
  slug: string,
  formData: FormData
): Promise<SaveOk | SaveErr> {
  try {
    const posting = await loadOpenPosting(slug);
    const kakaoId = await requireKakaoId();

    const email = strOrNull(formData, "email");
    const name = strOrNull(formData, "name");
    const birth_date = strOrNull(formData, "birth_date");
    const phone = strOrNull(formData, "phone");

    if (!email) return { ok: false, message: "이메일을 입력해주세요." };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { ok: false, message: "이메일 형식이 올바르지 않습니다." };
    }
    if (!name) return { ok: false, message: "이름을 입력해주세요." };
    if (!birth_date)
      return { ok: false, message: "생년월일을 입력해주세요." };
    if (!phone) return { ok: false, message: "연락처를 입력해주세요." };

    const agreedPrivacy = boolOn(formData, "agreed_privacy");
    const agreedCriminal = boolOn(formData, "agreed_criminal_check");
    const agreedTruth = boolOn(formData, "agreed_truth");
    if (!agreedPrivacy || !agreedCriminal || !agreedTruth) {
      return { ok: false, message: "모든 동의 항목에 체크해주세요." };
    }

    // 지원 불가(결격사유)가 적힌 공고 — '해당하지 않음' 확인 필수.
    const agreedNoDisq = boolOn(formData, "agreed_no_disqualification");
    if (posting.disqualifications && !agreedNoDisq) {
      return {
        ok: false,
        message: "공고의 지원 불가 사항에 해당하지 않음을 확인해주세요.",
      };
    }

    const person = await ensurePerson(kakaoId);
    const existing = await findExistingApplication(posting.id, person.id);
    const formRow = buildApplicationFormRow(formData, kakaoId);
    // 확인 여부와 그때 공고에 적혀 있던 지원 불가 문구를 동의 스냅샷에 함께(서버 값으로) 기록.
    if (posting.disqualifications) {
      const snap = (formRow.consent_snapshot as Record<string, unknown> | null) ?? {};
      const agreed =
        snap.agreed != null && typeof snap.agreed === "object" && !Array.isArray(snap.agreed)
          ? (snap.agreed as Record<string, unknown>)
          : {};
      const texts =
        snap.consent_texts != null && typeof snap.consent_texts === "object" && !Array.isArray(snap.consent_texts)
          ? (snap.consent_texts as Record<string, unknown>)
          : {};
      formRow.consent_snapshot = {
        ...snap,
        agreed: { ...agreed, no_disqualification: true },
        consent_texts: {
          ...texts,
          no_disqualification: `${NO_DISQUALIFICATION_TEXT}\n[공고의 지원 불가 사항]\n${posting.disqualifications}`,
        },
      };
    }

    if (existing && existing.status === "submitted") {
      return await resubmit(posting, slug, person, existing, formRow);
    }
    if (existing && existing.status !== "draft") {
      return { ok: false, message: "이미 접수 완료된 지원서입니다." };
    }

    // 필수 첨부서류 검증 — 이 공고 지원서에 저장된 documents 확인.
    const documents = normalizeDocumentMap(existing?.documents);
    const missingDocs = posting.required_documents
      .filter((d) => d.required && !documents[d.key])
      .map((d) => d.label);
    if (missingDocs.length > 0) {
      return {
        ok: false,
        message: `필수 첨부서류가 누락되었습니다: ${missingDocs.join(", ")}`,
      };
    }

    const nowIso = new Date().toISOString();
    const { data: appRow, error: appErr } = await supabaseAdmin
      .from("recruitment_applications")
      .upsert(
        {
          posting_id: posting.id,
          applicant_id: person.id,
          ...formRow,
          status: "submitted",
          submitted_at: nowIso,
          last_submitted_at: nowIso,
          status_changed_by: APPLICANT_ACTOR,
          status_changed_at: nowIso,
          status_note: "지원서 제출",
          updated_at: nowIso,
        },
        { onConflict: "posting_id,applicant_id" }
      )
      .select("id")
      .single();
    if (appErr) throw new Error(appErr.message);
    const applicationId = String((appRow as { id: unknown }).id);

    revalidatePath(`/recruitment/${slug}/apply`);

    // 지원자 접수완료 메일(부가기능) — 슬랙 알림과 같은 원칙으로 완전 격리합니다.
    //   * 이 지점은 draft → submitted 전이에서만 도달합니다 → 중복 발송 없음.
    try {
      await sendApplicationReceiptMail({
        to: email,
        applicantName: name,
        applicantNumber: person.applicant_number,
        postingTitle: posting.title,
        postingField: posting.field,
        slug,
      });
    } catch (mailErr) {
      console.warn(
        "[mail] 접수완료 안내 발송 실패:",
        mailErr instanceof Error ? mailErr.message : mailErr
      );
    }

    // 접수 안내 문자(부가기능) — 처음 제출 때만(수정 재제출은 위 resubmit 으로 빠져 여기 안 옴).
    //   번호가 없거나 형식이 틀리면 조용히 건너뜁니다. 실패해도 제출은 성공.
    try {
      if (!smsPhoneProblem(phone)) {
        await sendRecruitmentSms({
          to: phone,
          text: receiptSmsText({
            name,
            applicantNumber: person.applicant_number,
            applicationEnd: posting.application_end,
            myUrl: recruitmentMyUrl(slug),
          }),
          template: "receipt",
          applicationId,
          sentBy: null,
          sentByName: "자동(지원서 제출)",
          purpose: `채용 지원서 접수 안내 — ${posting.slug}`,
        });
      }
    } catch (smsErr) {
      console.warn(
        "[sms] 접수 안내 문자 실패:",
        smsErr instanceof Error ? smsErr.message : smsErr
      );
    }

    await notifyAdmins(posting, slug, `${name}님 지원 완료`);

    return {
      ok: true,
      applicantId: person.id,
      applicationId,
      applicantNumber: person.applicant_number,
    };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "제출 중 오류가 발생했습니다.",
    };
  }
}

// 수정 재제출 — 직전 제출본을 이력(recruitment_application_versions)에 보관하고 본문 교체.
//   * 동시에 두 번 눌러도 이력 번호(unique)와 revision_count 조건으로 한 번만 반영.
async function resubmit(
  posting: ApplyPosting,
  slug: string,
  person: { id: string; applicant_number: string },
  existing: Record<string, unknown>,
  formRow: Record<string, unknown>
): Promise<SaveOk | SaveErr> {
  const applicationId = String(existing.id);
  const source = editDraftOf(existing) ?? existing;
  const documents = normalizeDocumentMap(source.documents);
  const missingDocs = posting.required_documents
    .filter((d) => d.required && !documents[d.key])
    .map((d) => d.label);
  if (missingDocs.length > 0) {
    return {
      ok: false,
      message: `필수 첨부서류가 누락되었습니다: ${missingDocs.join(", ")}`,
    };
  }

  const prevCount = Number(existing.revision_count ?? 0) || 0;
  const version = prevCount + 1;
  const { data: verRow, error: verErr } = await supabaseAdmin
    .from("recruitment_application_versions")
    .insert({
      application_id: applicationId,
      version,
      data: applicationSnapshot(existing),
      submitted_at:
        (existing.last_submitted_at as string | null) ??
        (existing.submitted_at as string | null) ??
        null,
    })
    .select("id")
    .single();
  if (verErr) {
    if (/duplicate|unique/i.test(verErr.message))
      return { ok: false, message: "이미 다시 제출되었습니다. 새로 고침해 주세요." };
    throw new Error(verErr.message);
  }
  const versionId = String((verRow as { id: unknown }).id);

  const nowIso = new Date().toISOString();
  const { data: updated, error: upErr } = await supabaseAdmin
    .from("recruitment_applications")
    .update({
      ...formRow,
      photo_url: (source.photo_url as string | null) ?? null,
      documents,
      edit_draft: null,
      revision_count: version,
      last_submitted_at: nowIso,
      updated_at: nowIso,
    })
    .eq("id", applicationId)
    .eq("status", "submitted")
    .eq("revision_count", prevCount)
    .select("id")
    .maybeSingle();
  if (upErr || !updated) {
    await supabaseAdmin
      .from("recruitment_application_versions")
      .delete()
      .eq("id", versionId);
    if (upErr) throw new Error(upErr.message);
    return { ok: false, message: "심사가 시작되었거나 이미 다시 제출되었습니다. 새로 고침해 주세요." };
  }

  // 상태는 그대로(submitted)라 트리거가 남기지 않으므로 직접 한 줄.
  const { error: logErr } = await supabaseAdmin.from("recruitment_status_logs").insert({
    application_id: applicationId,
    from_status: "submitted",
    to_status: "submitted",
    changed_by: APPLICANT_ACTOR,
    note: `수정 재제출 (${version}회)`,
  });
  if (logErr) console.warn("[recruitment] 수정 재제출 기록 실패:", logErr.message);

  revalidatePath(`/recruitment/${slug}/apply`);
  await notifyAdmins(
    posting,
    slug,
    `${String(formRow.name ?? "")}님 지원서 수정 재제출(${version}회)`
  );
  return {
    ok: true,
    applicantId: person.id,
    applicationId,
    applicantNumber: person.applicant_number,
  };
}

// =====================================================================
// 제출 후 수정 시작 / 취소 — 마감 전, 상태가 '접수완료(submitted)' 일 때만.
// =====================================================================
export async function startEditApplication(
  slug: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const posting = await loadOpenPosting(slug);
    const kakaoId = await requireKakaoId();
    const person = await findPerson(kakaoId);
    if (!person) return { ok: false, message: "지원서를 찾을 수 없습니다." };
    const existing = await findExistingApplication(posting.id, person.id);
    if (!existing || existing.status !== "submitted")
      return { ok: false, message: "접수완료 상태의 지원서만 수정할 수 있습니다." };
    if (!editDraftOf(existing)) {
      const { error } = await supabaseAdmin
        .from("recruitment_applications")
        .update({
          edit_draft: applicationSnapshot(existing),
          updated_at: new Date().toISOString(),
        })
        .eq("id", String(existing.id));
      if (error) throw new Error(error.message);
    }
    revalidatePath(`/recruitment/${slug}/apply`);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "수정을 시작하지 못했습니다." };
  }
}

export async function cancelEditApplication(
  slug: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const posting = await getApplyPosting(slug);
    if (!posting) return { ok: false, message: "공고를 찾을 수 없습니다." };
    const kakaoId = await requireKakaoId();
    const person = await findPerson(kakaoId);
    if (!person) return { ok: false, message: "지원서를 찾을 수 없습니다." };
    const existing = await findExistingApplication(posting.id, person.id);
    if (!existing) return { ok: false, message: "지원서를 찾을 수 없습니다." };
    const draft = editDraftOf(existing);
    if (!draft) return { ok: true };

    // 수정 중에 새로 올린 파일만 정리(제출본이 쓰는 파일은 그대로).
    const keep = new Set(applicationFilePaths({ ...existing, edit_draft: null }));
    const orphan = applicationFilePaths({ photo_url: draft.photo_url, documents: draft.documents })
      .filter((p) => !keep.has(p) && isInPostingFolder(p, posting.id, person.id));

    const { error } = await supabaseAdmin
      .from("recruitment_applications")
      .update({ edit_draft: null, updated_at: new Date().toISOString() })
      .eq("id", String(existing.id));
    if (error) throw new Error(error.message);
    if (orphan.length > 0) await removeHrDocuments(orphan);
    revalidatePath(`/recruitment/${slug}/apply`);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "수정 취소 중 오류가 발생했습니다." };
  }
}

// =====================================================================
// 이전 지원서 불러오기 — 2026-12 긴급 수정: '빈 칸만 채우기'
//   * 원본: 다른 공고의 '제출된 적 있는' 지원서만(findPreviousApplication). 원본은 바뀌지 않음.
//   * 지금 지원서에서 비어 있는 칸만 채움. 값이 있는 칸·목록은 절대 덮어쓰지 않음.
//     목록(학력·경력 등)은 지금이 비어 있을 때만 통째로 채움. 동의·서명은 손대지 않음.
//   * 파일: 이 함수는 어떤 파일도 지우지 않습니다. 지금 사진·서류 칸이 비어 있을 때만
//     이전 파일을 이 공고 폴더의 새 이름(…-p{시각})으로 복사(기존 파일과 겹치지 않음).
//   * 채우기 직전 지금 지원서를 스냅샷(before_load_previous)으로 남김 — 못 남기면 아무것도 안 바꿈.
//     [되돌리기](undoLoadPreviousApplication)가 이 스냅샷으로 복구.
//   * 이 공고 지원서를 이미 제출했다면 거부(수정하기를 쓰면 됨).
// =====================================================================
export async function loadPreviousApplication(
  slug: string
): Promise<
  | { ok: true; filled: number; filledFields: string[]; copiedFiles: number; snapshotId: string | null }
  | { ok: false; message: string }
> {
  try {
    const posting = await loadOpenPosting(slug);
    const kakaoId = await requireKakaoId();
    const person = await findPerson(kakaoId);
    if (!person) return { ok: false, message: "불러올 이전 지원서가 없습니다." };

    let current = await findExistingApplication(posting.id, person.id);
    if (current && current.status !== "draft")
      return { ok: false, message: "이미 제출한 지원서에는 불러올 수 없습니다." };

    const prev = await findPreviousApplication(person.id, posting.id);
    if (!prev)
      return { ok: false, message: "불러올 이전 지원서가 없습니다(제출한 지원서만 불러올 수 있어요)." };

    const plan = fillEmptyFromPrevious(
      current,
      prev,
      posting.required_documents.map((d) => d.key)
    );
    if (plan.filledFields.length === 0 && plan.filesToCopy.length === 0) {
      return { ok: true, filled: 0, filledFields: [], copiedFiles: 0, snapshotId: null };
    }

    // 이 공고 지원서가 아직 없으면 빈 작성 중 지원서부터(되돌리기 = 빈 지원서).
    const isNew = !current;
    if (!current) {
      const { data: created, error: cErr } = await supabaseAdmin
        .from("recruitment_applications")
        .upsert(
          {
            posting_id: posting.id,
            applicant_id: person.id,
            status: "draft",
            updated_at: new Date().toISOString(),
          },
          { onConflict: "posting_id,applicant_id" }
        )
        .select("*")
        .single();
      if (cErr) throw new Error(cErr.message);
      current = created as Record<string, unknown>;
    }
    const applicationId = String(current.id);

    // 되돌리기용 스냅샷 — 실패하면 여기서 멈춤(아무것도 바꾸지 않음).
    const snap = await recordApplicationSnapshot(applicationId, "before_load_previous", current);

    // 파일 복사 — 빈 칸만, 새 이름으로. 실패한 것은 건너뜁니다(지원자가 다시 올리면 됨). 삭제 없음.
    const stamp = Date.now().toString(36);
    let copiedFiles = 0;
    const filePatch: { photo_url?: string; documents?: Record<string, string> } = {};
    const beforeDocs = normalizeDocumentMap(current.documents);
    const docs = { ...beforeDocs };
    for (const f of plan.filesToCopy) {
      const kind = applicantFileKindOf(f.from);
      const slot = `${f.slot}-p${stamp}`;
      if (!kind || !isSafeSlot(slot)) continue;
      const to = applicantStoragePath(posting.id, person.id, slot, kind);
      const { error } = await supabaseAdmin.storage.from(HR_DOCUMENTS_BUCKET).copy(f.from, to);
      if (error) continue;
      copiedFiles += 1;
      if (f.slot === "photo") filePatch.photo_url = to;
      else docs[f.slot] = to;
    }
    if (Object.keys(docs).length !== Object.keys(beforeDocs).length) filePatch.documents = docs;

    // 바꿀 칸만 update(동의·서명·이미 쓴 칸은 건드리지 않음).
    const { error } = await supabaseAdmin
      .from("recruitment_applications")
      .update({ ...plan.patch, ...filePatch, updated_at: new Date().toISOString() })
      .eq("id", applicationId)
      .eq("status", "draft");
    if (error) throw new Error(error.message);

    if (isNew) await notifyDraftStart(posting, slug, plan.patch.name ?? null);

    revalidatePath(`/recruitment/${slug}/apply`);
    return {
      ok: true,
      filled: plan.filledFields.length + copiedFiles,
      filledFields: plan.filledFields,
      copiedFiles,
      snapshotId: snap.id,
    };
  } catch (e) {
    return {
      ok: false,
      message: e instanceof Error ? e.message : "이전 지원서를 불러오지 못했습니다.",
    };
  }
}

// [되돌리기] — 불러오기 직전 스냅샷으로 복구. 파일은 지우지 않습니다(불러오며 복사한 파일은 남음).
//   복구 직전 지금 내용도 before_restore 스냅샷으로 남겨, 되돌리기도 관리자가 다시 되돌릴 수 있게.
export async function undoLoadPreviousApplication(
  slug: string,
  snapshotId: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    if (!snapshotId) return { ok: false, message: "되돌릴 내용이 없습니다." };
    const posting = await loadOpenPosting(slug);
    const kakaoId = await requireKakaoId();
    const person = await findPerson(kakaoId);
    if (!person) return { ok: false, message: "되돌릴 내용이 없습니다." };
    const current = await findExistingApplication(posting.id, person.id);
    if (!current || current.status !== "draft")
      return { ok: false, message: "작성 중인 지원서만 되돌릴 수 있습니다." };
    const data = await getApplicationSnapshotData(String(current.id), snapshotId, "before_load_previous");
    if (!data) return { ok: false, message: "되돌릴 내용을 찾지 못했습니다." };

    await recordApplicationSnapshot(String(current.id), "before_restore", current);
    const { error } = await supabaseAdmin
      .from("recruitment_applications")
      .update({
        ...applicationSnapshot(data),
        updated_at: new Date().toISOString(),
      })
      .eq("id", String(current.id))
      .eq("status", "draft");
    if (error) throw new Error(error.message);
    revalidatePath(`/recruitment/${slug}/apply`);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "되돌리지 못했습니다." };
  }
}

// =====================================================================
// 지원자 첨부(사진·서류) — 업로드·삭제·열람
//   * 2026-10: Storage 접근을 service_role 로 옮겼습니다(공개 정책 제거 대비).
//     Storage 가 더 이상 막아 주지 않으므로 모든 액션이 requireOwnEditable 을
//     먼저 통과해야 합니다:
//       · 접수 기간 안의 게시된 공고
//       · 카카오 세션(서명 쿠키) — 지원자 행은 세션의 kakao_id 로만 찾습니다
//       · 폼의 applicant_id 는 세션 지원자와 같은지 대조만(다르면 거부)
//       · 그 공고의 지원서가 '작성 중(draft)' 이거나 '제출 후 수정 중(edit_draft 있음)'
//   * 수정 중에 올린 파일은 이름 뒤에 -r{n}(다음 제출 번호)을 붙여 제출본 파일을 덮지 않습니다.
//   * 저장 경로는 서버가 만듭니다 — lib/applicantUpload applicantStoragePath.
//   * 파일은 MIME 과 실제 바이트 시그니처가 모두 맞아야 합니다.
// =====================================================================

type OwnEditable = {
  posting: ApplyPosting;
  applicantId: string;
  applicationId: string;
  mode: "draft" | "edit";
  // 이번 저장 대상(작성 중 본문 또는 수정 내용)의 사진·첨부.
  photoPath: string | null;
  documents: Record<string, string>;
  // 수정 중일 때 — 제출본이 쓰는 파일(지우면 안 됨)과 다음 제출 번호.
  submittedPaths: Set<string>;
  nextRevision: number;
  draft: Record<string, unknown> | null;
};

async function requireOwnEditable(
  slug: string | null,
  clientApplicantId: string | null
): Promise<OwnEditable> {
  if (!slug) throw new Error("공고 정보가 누락되었습니다.");
  const posting = await loadOpenPosting(slug);
  const kakaoId = await requireKakaoId();

  const person = await findPerson(kakaoId);
  const own = resolveOwnApplicant(person?.id ?? null, clientApplicantId);
  if (!own.ok) throw new Error(own.message);

  const application = await findExistingApplication(posting.id, own.applicantId);
  if (!application)
    throw new Error("먼저 임시저장으로 이 공고의 지원서를 만들어주세요.");

  if (application.status === "draft") {
    return {
      posting,
      applicantId: own.applicantId,
      applicationId: String(application.id),
      mode: "draft",
      photoPath: typeof application.photo_url === "string" ? application.photo_url : null,
      documents: normalizeDocumentMap(application.documents),
      submittedPaths: new Set(),
      nextRevision: 0,
      draft: null,
    };
  }
  const draft = editDraftOf(application);
  if (application.status === "submitted" && draft) {
    return {
      posting,
      applicantId: own.applicantId,
      applicationId: String(application.id),
      mode: "edit",
      photoPath: typeof draft.photo_url === "string" ? draft.photo_url : null,
      documents: normalizeDocumentMap(draft.documents),
      submittedPaths: new Set(applicationFilePaths({ ...application, edit_draft: null })),
      nextRevision: (Number(application.revision_count ?? 0) || 0) + 1,
      draft,
    };
  }
  throw new Error(
    application.status === "submitted"
      ? "먼저 [수정하기]를 눌러주세요."
      : "이미 접수 완료된 지원서는 수정할 수 없습니다."
  );
}

// 수정 중이면 -r{n} 을 붙인 저장 칸 이름.
function slotFor(own: OwnEditable, slot: string): string {
  return own.mode === "edit" ? `${slot}-r${own.nextRevision}` : slot;
}

// 이번 저장 대상에 사진·첨부 반영 — 작성 중이면 본문, 수정 중이면 edit_draft.
async function writeOwnFiles(
  own: OwnEditable,
  patch: { photo_url?: string | null; documents?: Record<string, string> }
): Promise<void> {
  const nowIso = new Date().toISOString();
  const update =
    own.mode === "draft"
      ? { ...patch, updated_at: nowIso }
      : { edit_draft: { ...(own.draft ?? {}), ...patch }, updated_at: nowIso };
  const { error } = await supabaseAdmin
    .from("recruitment_applications")
    .update(update)
    .eq("id", own.applicationId);
  if (error) throw new Error(error.message);
}

// 옛 파일 정리 — 이 공고·본인 폴더 것이고, 제출본이 쓰지 않을 때만.
async function removeIfOwnLoose(own: OwnEditable, path: string | null, keep?: string) {
  if (!path || path === keep) return;
  if (own.submittedPaths.has(path)) return;
  if (!isInPostingFolder(path, own.posting.id, own.applicantId)) return;
  await removeHrDocuments([path]);
}

async function readApplicantFile(
  formData: FormData,
  field: string,
  allowed: Record<string, ApplicantFileKind>,
  maxBytes: number
): Promise<{ bytes: Uint8Array; type: string; ext: ApplicantFileKind }> {
  const file = formData.get(field);
  if (!(file instanceof File) || file.size === 0) throw new Error("업로드할 파일을 선택해주세요.");
  // 크기를 먼저 본 뒤에 읽습니다(큰 파일을 메모리에 올리지 않게).
  if (file.size > maxBytes)
    throw new Error(`파일 용량은 ${Math.round(maxBytes / 1024 / 1024)}MB 이하여야 합니다.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const checked = checkApplicantFile(
    { type: file.type, size: bytes.byteLength, head: bytes.subarray(0, 16) },
    allowed,
    maxBytes
  );
  if (!checked.ok) throw new Error(checked.message);
  return { bytes, type: file.type, ext: checked.ext };
}

// 증명사진 업로드 — formData: slug, applicant_id(대조용), photo
export async function uploadApplicantPhoto(
  formData: FormData
): Promise<
  { ok: true; photoUrl: string | null } | { ok: false; message: string }
> {
  try {
    const own = await requireOwnEditable(
      strOrNull(formData, "slug"),
      strOrNull(formData, "applicant_id")
    );
    const f = await readApplicantFile(formData, "photo", APPLICANT_PHOTO_TYPES, APPLICANT_PHOTO_MAX);

    const oldPath = own.photoPath;
    const newPath = applicantStoragePath(own.posting.id, own.applicantId, slotFor(own, "photo"), f.ext);
    const { error: upErr } = await supabaseAdmin.storage
      .from(HR_DOCUMENTS_BUCKET)
      .upload(newPath, f.bytes, { contentType: f.type, upsert: true });
    if (upErr) throw new Error(`사진 업로드 실패: ${upErr.message}`);

    await writeOwnFiles(own, { photo_url: newPath });
    await removeIfOwnLoose(own, oldPath, newPath);

    revalidatePath(`/recruitment/${own.posting.slug}/apply`);
    return { ok: true, photoUrl: await signHrDocument(newPath) };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error
          ? e.message
          : "사진 업로드 중 오류가 발생했습니다.",
    };
  }
}

export async function deleteApplicantPhoto(
  slug: string,
  applicantId: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const own = await requireOwnEditable(slug || null, applicantId || null);
    const oldPath = own.photoPath;
    await writeOwnFiles(own, { photo_url: null });
    await removeIfOwnLoose(own, oldPath);
    revalidatePath(`/recruitment/${own.posting.slug}/apply`);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "사진 삭제 중 오류가 발생했습니다.",
    };
  }
}

// =====================================================================
// 첨부서류 업로드 — formData: slug, applicant_id(대조용), doc_key, file
//   * documents jsonb 의 {doc_key: path} 매핑을 갱신합니다.
// =====================================================================
export async function uploadApplicantDocument(
  formData: FormData
): Promise<
  | { ok: true; docKey: string; signedUrl: string | null }
  | { ok: false; message: string }
> {
  try {
    const own = await requireOwnEditable(
      strOrNull(formData, "slug"),
      strOrNull(formData, "applicant_id")
    );
    const docKey = strOrNull(formData, "doc_key");
    if (!docKey) throw new Error("서류 종류가 지정되지 않았습니다.");
    // 공고의 required_documents 에 정의된 항목이고, 경로에 써도 안전한 글자인지.
    if (!own.posting.required_documents.some((d) => d.key === docKey) || !isSafeSlot(docKey))
      throw new Error("허용되지 않은 서류 종류입니다.");

    const f = await readApplicantFile(formData, "file", APPLICANT_DOC_TYPES, APPLICANT_DOC_MAX);

    const oldPath = own.documents[docKey] ?? null;
    const newPath = applicantStoragePath(own.posting.id, own.applicantId, slotFor(own, docKey), f.ext);
    const { error: upErr } = await supabaseAdmin.storage
      .from(HR_DOCUMENTS_BUCKET)
      .upload(newPath, f.bytes, { contentType: f.type, upsert: true });
    if (upErr) throw new Error(`업로드 실패: ${upErr.message}`);

    await writeOwnFiles(own, { documents: { ...own.documents, [docKey]: newPath } });
    await removeIfOwnLoose(own, oldPath, newPath);

    revalidatePath(`/recruitment/${own.posting.slug}/apply`);
    return {
      ok: true,
      docKey,
      signedUrl: await signHrDocument(newPath),
    };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "업로드 중 오류가 발생했습니다.",
    };
  }
}

export async function deleteApplicantDocument(
  slug: string,
  applicantId: string,
  docKey: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    if (!docKey) throw new Error("요청 정보가 누락되었습니다.");
    const own = await requireOwnEditable(slug || null, applicantId || null);
    const oldPath = own.documents[docKey] ?? null;
    if (!oldPath) return { ok: true };

    const nextDocs = { ...own.documents };
    delete nextDocs[docKey];
    await writeOwnFiles(own, { documents: nextDocs });
    await removeIfOwnLoose(own, oldPath);

    revalidatePath(`/recruitment/${own.posting.slug}/apply`);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "서류 삭제 중 오류가 발생했습니다.",
    };
  }
}

// 임시 열람 URL 발급 — 지원 화면의 사진·서류 미리보기용.
//   카카오 세션 본인의 지원서들(수정 중 내용 포함)에 기록된 경로만 서명합니다
//   (다른 지원자·직원 서류 차단). 접수 완료 뒤 다시 열어볼 수 있어야 하므로
//   기간·draft 조건은 걸지 않습니다.
export async function signApplicantStoragePath(
  path: string | null
): Promise<string | null> {
  if (!path) return null;
  const session = await getKakaoSession();
  if (!session) return null;
  const person = await findPerson(session.kakaoId);
  if (!person) return null;
  const { data } = await supabaseAdmin
    .from("recruitment_applications")
    .select("photo_url, documents, edit_draft")
    .eq("applicant_id", person.id);
  const recorded = ((data ?? []) as Record<string, unknown>[]).flatMap((r) =>
    applicationFilePaths(r)
  );
  const own = {
    applicantId: person.id,
    photoPath: null,
    documents: Object.fromEntries(recorded.map((p, i) => [String(i), p])),
  };
  if (!canSignApplicantPath(path, own)) return null;
  return signHrDocument(path);
}

// =====================================================================
// 내가 올린 파일 다시 받기 (2026-12) — 내 지원서·지원서 작성(첨부 단계) [보기]/[내려받기]
//   · 카카오 본인 + "이 공고" 본인 지원서 행(본문·수정 중 edit_draft)에 기록된 파일만.
//     다른 사람 파일·다른 공고 지원서에만 있는 파일은 거부(canSignApplicantPath 규칙 그대로).
//   · 화면은 경로를 모릅니다 — (slot, version) 만 보내고 서버가 행에서 경로를 다시 찾습니다.
//   · 링크는 10분짜리 서명 URL. 내려받기는 "이력서.pdf" 같은 이름으로.
// =====================================================================
const MY_FILE_URL_SECONDS = 600;

export type MyApplicationFile = {
  slot: string;
  label: string;
  hasSubmitted: boolean; // 마지막 제출본에 있음
  hasCurrent: boolean; // 지금 쓰는(수정 중이면 수정 중) 지원서에 있음
  same: boolean; // 제출본과 수정 중이 같은 파일
  submittedKind: "image" | "pdf" | null;
  currentKind: "image" | "pdf" | null;
};

async function myApplicationRow(
  slug: string
): Promise<{ posting: ApplyPosting; applicantId: string; row: Record<string, unknown> } | null> {
  const session = await getKakaoSession();
  if (!session || !slug) return null;
  const posting = await getApplyPosting(slug);
  if (!posting) return null;
  const person = await findPerson(session.kakaoId);
  if (!person) return null;
  const row = await findExistingApplication(posting.id, person.id);
  if (!row) return null;
  return { posting, applicantId: person.id, row };
}

function fileKind(path: string | null): "image" | "pdf" | null {
  if (!path) return null;
  return path.toLowerCase().endsWith(".pdf") ? "pdf" : "image";
}

export async function listMyApplicationFiles(slug: string): Promise<MyApplicationFile[]> {
  const mine = await myApplicationRow(slug);
  if (!mine) return [];
  return applicationFileSlots(mine.row, mine.posting.required_documents).map((s) => ({
    slot: s.slot,
    label: s.label,
    hasSubmitted: !!s.submitted,
    hasCurrent: !!s.current,
    same: !!s.submitted && s.submitted === s.current,
    submittedKind: fileKind(s.submitted),
    currentKind: fileKind(s.current),
  }));
}

export async function signMyApplicationFile(
  slug: string,
  slot: string,
  version: ApplicationFileVersion,
  mode: "view" | "download"
): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  const denied = { ok: false as const, message: "파일을 열 수 없어요. 다시 로그인해 주세요." };
  if (!slot || (slot !== APPLICATION_PHOTO_SLOT && !isSafeSlot(slot))) return denied;
  if (version !== "submitted" && version !== "current") return denied;
  const mine = await myApplicationRow(slug);
  if (!mine) return denied;
  const path = applicationSlotPath(mine.row, slot, version);
  if (!path) return { ok: false, message: "올린 파일이 없어요." };
  // 이 공고 지원서 행에 기록된 경로 + 본인 폴더 안일 때만(기존 규칙).
  const recorded = applicationFilePaths(mine.row);
  const own = {
    applicantId: mine.applicantId,
    photoPath: null,
    documents: Object.fromEntries(recorded.map((p, i) => [String(i), p])),
  };
  if (!canSignApplicantPath(path, own)) return denied;
  const label =
    slot === APPLICATION_PHOTO_SLOT
      ? "증명사진"
      : mine.posting.required_documents.find((d) => d.key === slot)?.label ?? "첨부서류";
  const { data, error } = await supabaseAdmin.storage
    .from(HR_DOCUMENTS_BUCKET)
    .createSignedUrl(
      path,
      MY_FILE_URL_SECONDS,
      mode === "download" ? { download: applicationDownloadName(label, path) } : undefined
    );
  if (error || !data?.signedUrl) return { ok: false, message: "링크를 만들지 못했어요. 잠시 뒤 다시 눌러 주세요." };
  return { ok: true, url: data.signedUrl };
}

// =====================================================================
// 내 지원서 요약 — 공고 상세 화면의 상태 배지용(카카오 로그인 상태에서만).
//   작성 중 / 제출 완료 / 수정 중 + 마지막 제출 시각. 지원서가 없으면 null.
// =====================================================================
export async function getMyApplicationSummary(slug: string): Promise<{
  state: "draft" | "submitted" | "editing";
  name: string; // 지원서에 적은 이름(수정 중이면 수정 중 이름) — 로그인 표시용
  
  lastSubmittedAt: string | null;
  updatedAt: string | null;
} | null> {
  const session = await getKakaoSession();
  if (!session || !slug) return null;
  const posting = await getApplyPosting(slug);
  if (!posting) return null;
  const person = await findPerson(session.kakaoId);
  if (!person) return null;
  const row = await findExistingApplication(posting.id, person.id);
  if (!row) return null;
  const app = normalizeApplication(row);
  return {
    state: app.status === "draft" ? "draft" : app.editing ? "editing" : "submitted",
    name: String((editDraftOf(row) ?? row).name ?? "").trim(),
    lastSubmittedAt: app.last_submitted_at ?? app.submitted_at,
    updatedAt: app.updated_at,
  };
}
