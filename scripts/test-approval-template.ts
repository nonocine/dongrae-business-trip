// 내부기안 작성 도우미(lib/approvalTemplate) 시험 — 자리표시·지난달 이어 쓰기·관련근거·공문 번호.
import {
  applyRelatedBasis,
  dateValues,
  fillPlaceholders,
  hasPlaceholder,
  kstYm,
  markerOf,
  nextMarker,
  rollMonth,
  unwrapMarks,
} from "../lib/approvalTemplate";

let n = 0;
function eq(got: unknown, want: unknown, msg: string) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) throw new Error(`${msg}\n  got:  ${g}\n  want: ${w}`);
  n++;
}

// 자리표시
eq(dateValues("2026-12-12"), { 연도: "2026", 월: "12" }, "dateValues");
eq(dateValues("2027-01-05"), { 연도: "2027", 월: "1" }, "dateValues 앞 0 빼기");
eq(fillPlaceholders("{{사업명}} {{월}}월 강사비", { 사업명: "온나고", 월: "3" }, false), "온나고 3월 강사비", "제목 채우기(텍스트)");
eq(fillPlaceholders("<p>{{품목}} 구매</p>", {}), '<p><mark data-kind="ph">{{품목}}</mark> 구매</p>', "못 채운 자리 노란 강조");
eq(fillPlaceholders('<p><mark data-kind="ph">{{사업명}}</mark></p>', { 사업명: "A&B" }), "<p>A&amp;B</p>", "강조 풀고 채우기 + 이스케이프");
eq(hasPlaceholder("제목 {{월}}"), true, "hasPlaceholder 있음");
eq(hasPlaceholder("제목 {월}"), false, "hasPlaceholder 없음");
eq(unwrapMarks('<p>a<mark data-kind="flash">1</mark>\n<mark data-kind="ph">b</mark></p>'), "<p>a1\nb</p>", "unwrapMarks 전부");
eq(unwrapMarks('<mark data-kind="flash">1</mark><mark data-kind="ph">b</mark>', "ph"), '<mark data-kind="flash">1</mark>b', "unwrapMarks 종류별");

// 한국 시간 연·월
eq(kstYm("2026-11-30T16:00:00Z"), { y: 2026, m: 12 }, "kstYm 자정 넘김");
eq(kstYm(null), null, "kstYm 빈 값");

// 지난달 이어 쓰기
eq(rollMonth("온나고 11월 강사비 지급의 건", { y: 2026, m: 11 }).text, "온나고 12월 강사비 지급의 건", "N월 → 다음 달");
eq(rollMonth("2026. 11. 30.까지, 3월 계획", { y: 2026, m: 11 }), { text: "2026. 12. 30.까지, 3월 계획", count: 1 }, "날짜 달만, 다른 달은 그대로");
eq(rollMonth("2026년 12월 결과", { y: 2026, m: 12 }).text, "2027년 1월 결과", "12월 → 다음 해 1월");
eq(rollMonth("2026년 11월", { y: 2026, m: 11 }).text, "2026년 12월", "12월 아니면 연도 그대로");
eq(rollMonth("<p>11월</p>", { y: 2026, m: 11 }, { flash: true }).text, '<p><mark data-kind="flash">12</mark>월</p>', "바뀐 곳 노란 표시");
eq(rollMonth("2.11월", { y: 2026, m: 11 }).count, 0, "소수점 뒤 숫자는 달로 보지 않음");

// 관련근거
const ref = { doc_no_label: "동래26-1486", completed_at: "2026-11-03T01:00:00Z", title: "강사비 지급" };
const v = unwrapMarks(applyRelatedBasis("<p>1. 관련근거 : {{관련근거}}</p>", ref));
eq(v.startsWith("<p>1. 관련근거 : 동래26-1486") && !v.includes("{{"), true, "자리표시 채움");
const v2 = applyRelatedBasis("<p>1. 관련근거 : 예전 문서</p><p>2. 내용</p>", ref);
eq(v2.includes("예전 문서"), false, "기존 관련근거 줄 바꿈");
eq(v2.includes("<p>2. 내용</p>"), true, "다른 줄은 그대로");
eq(applyRelatedBasis("<p>본문</p>", ref).startsWith("<p>관련근거 : 동래26-1486"), true, "없으면 맨 위 새 줄");

// 공문 번호
eq(markerOf("1. 목적")?.level, 0, "1. 단계 0");
eq(markerOf("　가. 대상")?.level, 1, "가. 단계 1");
eq(markerOf("가나다. 글"), null, "가나다는 번호 아님");
eq(nextMarker(["1. 목적", "가. 대상", "나. 기간", "2. 내용"], 1), "가.", "상위 번호 뒤에는 처음부터");
eq(nextMarker(["1. 목적", "가. 대상"], 1), "나.", "같은 단계 다음");

console.log(`test-approval-template: ok (${n})`);

// 직인 발급 결재 문서 본문
import { sealApprovalHtml, sealApprovalTitle } from "../lib/sealApprovalDoc";
import { SEAL_DOC_TYPES, SEAL_FINAL_RANK, SEAL_TEMPLATES, sealOrgUnit } from "../lib/sealRegister";
import { isSealSubtype, normalizeSubtype, subtypeLabel } from "../lib/approval";
{
  const src = {
    docType: "completion",
    title: "수료증",
    certDate: "2026-12-12",
    purpose: "겨울 캠프 수료",
    defs: SEAL_TEMPLATES.completion.items.map((d) => (d.scope === "common" ? { ...d, value: d.label === "과 정 명" ? "온나고 <캠프>" : "12.1~12.5" } : d)),
    recipients: [
      { name: "김가", items: [], body: "본문" },
      { name: "이나", items: [], body: "본문" },
    ],
  };
  eq(sealApprovalTitle(src), "수료증 발급(직인 사용)의 건 — 김가 외 1명", "직인 결재 제목");
  const h = sealApprovalHtml(src);
  eq(h.includes("온나고 &lt;캠프&gt;"), true, "본문 이스케이프");
  eq((h.match(/<tr>/g) ?? []).length, 3, "대상자 표(머리 + 2줄)");
  eq(normalizeSubtype("seal_completion"), "seal_completion", "seal 종류 유지");
  eq(normalizeSubtype("seal_<x>"), "general", "이상한 값은 일반");
  eq(isSealSubtype("seal_prize") && !isSealSubtype("general"), true, "isSealSubtype");
  eq(subtypeLabel("seal_absence_confirm"), "직인 발급 · 공결확인서", "subtypeLabel");
  eq(sealOrgUnit("absence_confirm") + sealOrgUnit("completion"), "G3G1", "기관");
  eq(SEAL_DOC_TYPES.every((d) => SEAL_TEMPLATES[d.key] && SEAL_FINAL_RANK[d.key]), true, "모든 종류에 틀·전결");
  eq(SEAL_DOC_TYPES.every((d) => d.key === "custom" || SEAL_TEMPLATES[d.key].items.filter((i) => i.isName).length === 1), true, "이름 칸 하나");
  console.log(`test-approval-template(seal): ok (${n})`);
}
