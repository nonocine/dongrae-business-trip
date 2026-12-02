// =====================================================================
// 이전 지원서 불러오기(빈 칸만 채우기)·작성 이력 순수 함수 검증 — lib/recruitmentDraftHistory
//   실행: npm run test:recruitment-draft-history
// =====================================================================
import {
  fillEmptyFromPrevious,
  isEmptyValue,
  isLoadablePrevious,
  pickPreviousApplication,
  snapshotHash,
  snapshotSummary,
} from "../lib/recruitmentDraftHistory";

let passed = 0;
function assert(cond: unknown, message: string) {
  if (!cond) throw new Error(`FAIL: ${message}`);
  passed++;
}

// 빈 값
assert(isEmptyValue(null) && isEmptyValue("  ") && isEmptyValue([]) && isEmptyValue({}), "빈 값 판정");
assert(!isEmptyValue("a") && !isEmptyValue([1]) && !isEmptyValue(false) && !isEmptyValue(0), "값 있음 판정");

// 원본 자격 — 제출된 적 있어야(이름만 있는 draft 는 X)
assert(!isLoadablePrevious({ status: "draft", name: "이름만" }), "draft(제출 이력 없음) → 원본 X");
assert(isLoadablePrevious({ status: "draft", last_submitted_at: "2026-01-01" }), "draft 라도 last_submitted_at 있으면 O");
assert(isLoadablePrevious({ status: "final_rejected" }), "제출 후 단계 → O");
assert(!isLoadablePrevious({ status: "submitted", anonymized_at: "2026-01-01" }), "개인정보 삭제됨 → X");
const picked = pickPreviousApplication([
  { id: "d", status: "draft", name: "최근 draft", updated_at: "2026-12-01" },
  { id: "old", status: "submitted", last_submitted_at: "2026-03-01" },
  { id: "new", status: "screening_failed", last_submitted_at: "2026-06-01" },
]);
assert(picked?.id === "new", "제출된 것 중 가장 최근");
assert(pickPreviousApplication([{ status: "draft", name: "x" }]) === null, "draft 만 → 없음");

// 빈 칸만 채우기
const current = {
  name: "지금 이름",
  phone: "",
  motivation: null,
  education: [{ school: "지금" }],
  career: [],
  photo_url: "recruitment/p/a/photo.jpg",
  documents: { resume: "recruitment/p/a/resume.pdf" },
  agreed_privacy: false,
  consent_signature: null,
};
const prev = {
  name: "예전 이름",
  phone: "01011112222",
  motivation: "예전 동기",
  education: [{ school: "예전" }],
  career: [{ org: "예전" }],
  photo_url: "recruitment/old/a/photo.jpg",
  documents: { resume: "recruitment/old/a/resume.pdf", cert: "recruitment/old/a/cert.pdf", other: "recruitment/old/a/x.pdf" },
  agreed_privacy: true,
  consent_signature: "예전 서명",
};
const plan = fillEmptyFromPrevious(current, prev, ["resume", "cert"]);
assert(!("name" in plan.patch), "값 있는 이름은 안 바꿈");
assert(plan.patch.phone === "01011112222" && plan.patch.motivation === "예전 동기", "빈 글 칸만 채움");
assert(!("education" in plan.patch), "값 있는 목록은 안 바꿈");
assert(JSON.stringify(plan.patch.career) === JSON.stringify([{ org: "예전" }]), "빈 목록은 이전 목록으로");
assert(!("agreed_privacy" in plan.patch) && !("consent_signature" in plan.patch), "동의·서명 복사 안 함");
assert(!("photo_url" in plan.patch) && !("documents" in plan.patch), "파일 칸은 patch 로 직접 안 바꿈");
assert(
  JSON.stringify(plan.filesToCopy) === JSON.stringify([{ slot: "cert", from: "recruitment/old/a/cert.pdf" }]),
  `빈 서류 칸(이 공고 항목)만 복사 대상: ${JSON.stringify(plan.filesToCopy)}`
);
(plan.patch.career as unknown[]).push("x");
assert((prev.career as unknown[]).length === 1, "복사본 — 원본 목록을 건드리지 않음");

const full = fillEmptyFromPrevious(prev, current, ["resume"]);
assert(Object.keys(full.patch).length === 0 && full.filesToCopy.length === 0, "다 채워진 지원서 → 바꿀 것 없음");
const fromNothing = fillEmptyFromPrevious(null, prev, ["resume"]);
assert(fromNothing.patch.name === "예전 이름" && fromNothing.filesToCopy.length === 2, "지원서 없음 → 전부 빈 칸");

// 해시 — 키 순서와 무관, 내용이 다르면 다름
assert(snapshotHash({ a: 1, b: [1, { c: 2 }] }) === snapshotHash({ b: [1, { c: 2 }], a: 1 }), "키 순서 무관");
assert(snapshotHash({ a: 1 }) !== snapshotHash({ a: 2 }), "내용 다르면 해시 다름");

// 요약
const sum = snapshotSummary({ ...prev });
assert(sum.startsWith("이름 예전 이름") && sum.includes("학력 1") && sum.includes("파일 4"), `요약: ${sum}`);

console.log(`✓ recruitment-draft-history: ${passed}개 확인 통과`);
