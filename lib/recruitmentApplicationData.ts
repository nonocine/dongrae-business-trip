// =====================================================================
// 채용 지원서 — 공고별 지원(recruitment_applications) 한 행의 '지원서 입력값' (2026-12)
//
//   지원서 화면의 모든 입력값(인적사항·학력·자격·경력·수상·교육·자기소개·첨부·동의)은
//   recruitment_applications 에 지원(공고)별로 저장합니다. 카카오 계정 행
//   (recruitment_applicants)은 '같은 사람' 확인(kakao_id)과 접수번호(applicant_number)만.
//
//   · APPLICATION_FORM_COLUMNS — 지원서 입력값 칸 목록(조회 select 에 그대로 씀)
//   · applicationSnapshot      — 그 칸들만 뽑은 객체(수정 재제출 이력 data, 수정 중 edit_draft 모양)
//   · applicationFilePaths     — 행(+수정 중 내용)에 기록된 사진·첨부 경로 전부
//
//   순수 함수만 — 클라이언트·서버·스크립트 어디서나 import 가능.
// =====================================================================

export const APPLICATION_FORM_FIELDS = [
  "name",
  "name_hanja",
  "birth_date",
  "gender",
  "address",
  "email",
  "phone",
  "photo_url",
  "education",
  "licenses",
  "career",
  "awards",
  "trainings",
  "motivation",
  "self_development",
  "career_summary",
  "philosophy",
  "documents",
  "agreed_privacy",
  "agreed_criminal_check",
  "agreed_truth",
  "agreed_unique_id",
  "consent_signature",
  "consent_signature_type",
  "consent_snapshot",
  "consent_at",
] as const;

export type ApplicationFormField = (typeof APPLICATION_FORM_FIELDS)[number];

// select 문자열용 — "name, name_hanja, …".
export const APPLICATION_FORM_COLUMNS = APPLICATION_FORM_FIELDS.join(", ");

// 지원서 입력값만 뽑은 객체. 없는 칸은 null.
export function applicationSnapshot(
  row: Record<string, unknown> | null | undefined
): Record<ApplicationFormField, unknown> {
  const out = {} as Record<ApplicationFormField, unknown>;
  for (const k of APPLICATION_FORM_FIELDS) out[k] = row?.[k] ?? null;
  return out;
}

// jsonb {key: path} → 비어 있지 않은 문자열 값만.
export function normalizeDocumentMap(raw: unknown): Record<string, string> {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === "string" && v.trim().length > 0) out[k] = v;
  }
  return out;
}

function asObject(v: unknown): Record<string, unknown> | null {
  return v != null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

// 한 지원서(행 본문 + 수정 중 edit_draft)에 기록된 사진·첨부 경로.
export function applicationFilePaths(row: Record<string, unknown> | null | undefined): string[] {
  if (!row) return [];
  const paths: string[] = [];
  const take = (r: Record<string, unknown> | null) => {
    if (!r) return;
    if (typeof r.photo_url === "string" && r.photo_url) paths.push(r.photo_url);
    paths.push(...Object.values(normalizeDocumentMap(r.documents)));
  };
  take(row);
  take(asObject(row.edit_draft));
  return [...new Set(paths)];
}

// 지원자 화면이 보여 줄 값 — 수정 중이면 edit_draft, 아니면 행 본문.
export function effectiveApplicationForm(
  row: Record<string, unknown>
): Record<ApplicationFormField, unknown> {
  const draft = asObject(row.edit_draft);
  return applicationSnapshot(draft ?? row);
}

// =====================================================================
// 내가 올린 파일(사진·첨부서류) 목록 — 지원자 화면 [보기]/[내려받기] (2026-12)
//   submitted : 마지막 제출본(행 본문)의 경로 — 아직 한 번도 안 냈으면(draft) null
//   current   : 지금 쓰는 지원서의 경로 — 수정 중이면 edit_draft, 아니면 행 본문
//   경로 자체는 화면에 내보내지 않고, 서버가 (slot, version) 으로 다시 찾아 서명합니다.
// =====================================================================
export type ApplicationFileVersion = "submitted" | "current";
export const APPLICATION_PHOTO_SLOT = "photo";

export type ApplicationFileSlot = {
  slot: string; // "photo" 또는 서류 key
  label: string;
  submitted: string | null;
  current: string | null;
};

function slotPathOf(src: Record<string, unknown> | null, slot: string): string | null {
  if (!src) return null;
  if (slot === APPLICATION_PHOTO_SLOT) {
    return typeof src.photo_url === "string" && src.photo_url ? src.photo_url : null;
  }
  return normalizeDocumentMap(src.documents)[slot] ?? null;
}

// 한 지원서 행에서 (slot, version) 의 경로. 없으면 null.
export function applicationSlotPath(
  row: Record<string, unknown> | null | undefined,
  slot: string,
  version: ApplicationFileVersion
): string | null {
  if (!row || !slot) return null;
  const draft = asObject(row.edit_draft);
  if (version === "submitted") {
    return row.status && row.status !== "draft" ? slotPathOf(row, slot) : null;
  }
  return slotPathOf(draft ?? row, slot);
}

// 사진 → 공고의 서류 순서 → 공고에 없는 key(예전 데이터) 순. 파일이 하나도 없는 칸은 뺍니다.
export function applicationFileSlots(
  row: Record<string, unknown> | null | undefined,
  docs: { key: string; label: string }[]
): ApplicationFileSlot[] {
  if (!row) return [];
  const draft = asObject(row.edit_draft);
  const keys = new Set<string>([
    ...Object.keys(normalizeDocumentMap(row.documents)),
    ...Object.keys(normalizeDocumentMap(draft?.documents)),
  ]);
  const ordered: { slot: string; label: string }[] = [
    { slot: APPLICATION_PHOTO_SLOT, label: "증명사진" },
    ...docs.map((d) => ({ slot: d.key, label: d.label })),
    ...[...keys]
      .filter((k) => k !== APPLICATION_PHOTO_SLOT && !docs.some((d) => d.key === k))
      .map((k) => ({ slot: k, label: "기타 서류" })),
  ];
  return ordered
    .map((o) => ({
      ...o,
      submitted: applicationSlotPath(row, o.slot, "submitted"),
      current: applicationSlotPath(row, o.slot, "current"),
    }))
    .filter((s) => s.submitted || s.current);
}

// 내려받을 때 파일 이름 — "이력서.pdf". 파일 이름에 못 쓰는 글자는 뺍니다.
export function applicationDownloadName(label: string, path: string): string {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  const base = label.replace(/[\/:*?"<>|\u0000-\u001f]/g, "").trim() || "첨부파일";
  return /^[a-z0-9]{1,5}$/.test(ext) ? `${base}.${ext}` : base;
}
