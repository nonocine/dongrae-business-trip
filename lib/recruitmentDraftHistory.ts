// =====================================================================
// 채용 지원서 — 이전 지원서 불러오기(빈 칸만 채우기) · 작성 이력 스냅샷 (2026-12 긴급 수정)
//
//   사고: [이전 지원서 불러오기]가 작성 중 지원서를 통째로 덮어쓰고 이 공고 파일까지 지움.
//   바뀐 규칙
//   · 원본은 다른 공고의 '제출된 적 있는' 지원서만(isLoadablePrevious).
//   · 지금 지원서에서 비어 있는 칸만 이전 값으로 채움(fillEmptyFromPrevious).
//     값이 있는 칸·목록은 절대 덮어쓰지 않음. 목록(학력·경력 등)은 지금이 비어 있을 때만.
//     동의·서명은 복사하지 않음. 사진·서류는 지금 칸이 비어 있을 때만 '복사 대상'으로 알려 줌.
//   · 불러오기 직전·자동 저장 때 스냅샷(recruitment_application_snapshots)을 남겨 되돌릴 수 있게.
//
//   순수 함수만 — 서버 액션·관리자 화면·테스트 공용.
// =====================================================================

import {
  applicationSnapshot,
  normalizeDocumentMap,
  type ApplicationFormField,
} from "./recruitmentApplicationData";

// 스냅샷 종류 — recruitment_application_snapshots.kind
export type SnapshotKind = "autosave" | "before_load_previous" | "before_restore";
export const SNAPSHOT_KIND_LABEL: Record<SnapshotKind, string> = {
  autosave: "자동 저장",
  before_load_previous: "이전 지원서 불러오기 직전",
  before_restore: "복구 직전",
};
// 자동 저장 스냅샷은 지원서마다 최근 몇 개만.
export const AUTOSAVE_KEEP = 10;

// 불러오기로 채울 수 있는 글·목록 칸(동의·서명·파일 제외).
export const FILLABLE_TEXT_FIELDS = [
  "name",
  "name_hanja",
  "birth_date",
  "gender",
  "address",
  "email",
  "phone",
  "motivation",
  "self_development",
  "career_summary",
  "philosophy",
] as const satisfies readonly ApplicationFormField[];
export const FILLABLE_LIST_FIELDS = [
  "education",
  "licenses",
  "career",
  "awards",
  "trainings",
] as const satisfies readonly ApplicationFormField[];

export const FIELD_LABEL: Record<string, string> = {
  name: "이름",
  name_hanja: "한자 이름",
  birth_date: "생년월일",
  gender: "성별",
  address: "주소",
  email: "이메일",
  phone: "휴대폰",
  motivation: "지원 동기",
  self_development: "자기계발",
  career_summary: "경력 요약",
  philosophy: "직업관",
  education: "학력",
  licenses: "자격증",
  career: "경력",
  awards: "수상",
  trainings: "교육",
  photo_url: "증명사진",
};

// 비어 있음 — null·빈 글자(공백만)·빈 목록·빈 객체.
export function isEmptyValue(v: unknown): boolean {
  if (v == null) return true;
  if (typeof v === "string") return v.trim().length === 0;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.keys(v as object).length === 0;
  return false;
}

// 불러오기 원본이 될 수 있는 다른 공고 지원서 — 제출된 적이 있어야 함(작성 중 draft 만 있던 것은 X).
export function isLoadablePrevious(row: Record<string, unknown> | null | undefined): boolean {
  if (!row) return false;
  if (row.anonymized_at) return false;
  const submittedOnce =
    (typeof row.status === "string" && row.status !== "draft") ||
    !!row.last_submitted_at ||
    !!row.submitted_at;
  return submittedOnce;
}

// 원본 고르기 — 제출된 적 있는 것 중 가장 최근 제출.
export function pickPreviousApplication(
  rows: Record<string, unknown>[]
): Record<string, unknown> | null {
  const ok = rows.filter(isLoadablePrevious);
  if (ok.length === 0) return null;
  const time = (r: Record<string, unknown>) =>
    new Date(String(r.last_submitted_at ?? r.submitted_at ?? r.updated_at ?? 0)).getTime() || 0;
  return [...ok].sort((a, b) => time(b) - time(a))[0];
}

export type FillPlan = {
  // 이 공고 지원서에 덮어쓸 글·목록 칸(지금 비어 있는 칸만).
  patch: Partial<Record<ApplicationFormField, unknown>>;
  filledFields: string[];
  // 복사할 파일 — 지금 칸이 비어 있을 때만. slot = "photo" 또는 서류 key.
  filesToCopy: { slot: string; from: string }[];
};

// 지금 지원서(current, 없으면 빈 지원서)의 빈 칸만 이전 지원서(prev)로 채우는 계획.
//   allowedDocKeys — 이 공고가 받는 서류 항목만 복사.
export function fillEmptyFromPrevious(
  current: Record<string, unknown> | null | undefined,
  prev: Record<string, unknown>,
  allowedDocKeys: string[]
): FillPlan {
  const cur = applicationSnapshot(current ?? null);
  const src = applicationSnapshot(prev);
  const patch: FillPlan["patch"] = {};
  const filledFields: string[] = [];
  for (const k of [...FILLABLE_TEXT_FIELDS, ...FILLABLE_LIST_FIELDS]) {
    if (isEmptyValue(cur[k]) && !isEmptyValue(src[k])) {
      patch[k] = structuredClone(src[k]);
      filledFields.push(k);
    }
  }
  const filesToCopy: FillPlan["filesToCopy"] = [];
  const curPhoto = typeof cur.photo_url === "string" && cur.photo_url ? cur.photo_url : null;
  const srcPhoto = typeof src.photo_url === "string" && src.photo_url ? src.photo_url : null;
  if (!curPhoto && srcPhoto) filesToCopy.push({ slot: "photo", from: srcPhoto });
  const curDocs = normalizeDocumentMap(cur.documents);
  const srcDocs = normalizeDocumentMap(src.documents);
  for (const key of allowedDocKeys) {
    if (!curDocs[key] && srcDocs[key]) filesToCopy.push({ slot: key, from: srcDocs[key] });
  }
  return { patch, filledFields, filesToCopy };
}

// 같은 내용인지 비교용 — 키를 정렬한 JSON 의 FNV-1a(53비트) 해시. 암호용 아님.
export function stableJson(v: unknown): string {
  if (v === undefined) return "null";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .filter((k) => o[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
    .join(",")}}`;
}
export function snapshotHash(snapshot: unknown): string {
  const s = stableJson(snapshot);
  let h1 = 0xdeadbeef ^ s.length;
  let h2 = 0x41c6ce57 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// 관리자 화면 한 줄 요약 — "이름 홍길동 · 학력 2 · 경력 1 · 자기소개 4칸 · 파일 3".
export function snapshotSummary(data: Record<string, unknown> | null | undefined): string {
  const s = applicationSnapshot(data ?? null);
  const parts: string[] = [];
  const name = typeof s.name === "string" ? s.name.trim() : "";
  parts.push(name ? `이름 ${name}` : "이름 없음");
  for (const k of FILLABLE_LIST_FIELDS) {
    const n = Array.isArray(s[k]) ? (s[k] as unknown[]).length : 0;
    if (n > 0) parts.push(`${FIELD_LABEL[k]} ${n}`);
  }
  const essays = (["motivation", "self_development", "career_summary", "philosophy"] as const).filter(
    (k) => !isEmptyValue(s[k])
  ).length;
  if (essays > 0) parts.push(`자기소개 ${essays}칸`);
  const files =
    (typeof s.photo_url === "string" && s.photo_url ? 1 : 0) +
    Object.keys(normalizeDocumentMap(s.documents)).length;
  if (files > 0) parts.push(`파일 ${files}`);
  return parts.join(" · ");
}
