// =====================================================================
// 채용 문자 서식·대상(lib/recruitmentSms) 검증 — 실제 발송 없음.
//   실행: npm run test:recruitment-sms
// =====================================================================
import {
  bulkSmsText,
  isInTarget,
  judgeLoginSmsText,
  kstShortDateTime,
  kstMonthDayHour,
  receiptSmsText,
  reopenSmsText,
  smsPhoneProblem,
} from "../lib/recruitmentSms";
import { reopenBlockReason } from "../lib/recruitmentReopen";

let passed = 0;
function assert(cond: unknown, message: string) {
  if (!cond) throw new Error(`FAIL: ${message}`);
  passed++;
}

const posting = { title: "2099년 테스트 채용", interview_datetime: "2099.12.20.(토) 14:00", interview_location: "센터 3층" };

// 대상
assert(isInTarget("screening_passed", "final_rejected", false), "서류 합격자에 최종 불합격자도 포함(서류는 통과)");
assert(!isInTarget("screening_passed", "screening_failed", false), "서류 불합격자는 서류 합격자 아님");
assert(isInTarget("interview", "screening_passed", false) && !isInTarget("interview", "interview_passed", false), "면접 대상자 = 면접 결과 전");
assert(isInTarget("final_passed", "final_passed", false) && !isInTarget("final_passed", "interview_passed", false), "최종 합격자");
assert(isInTarget("selected", "submitted", true) && !isInTarget("selected", "submitted", false), "선택한 지원자");
assert(!isInTarget("selected", "draft", true), "작성 중 지원서는 선택해도 제외");

// 서류 결과 — 상태별 문구
const pass = bulkSmsText("screening_result", { name: "홍길동", status: "screening_passed" }, posting);
assert("text" in pass && pass.text.includes("홍길동님") && pass.text.includes("합격하셨습니다"), "서류 합격 문구");
const fail = bulkSmsText("screening_result", { name: "홍길동", status: "screening_failed" }, posting);
assert("text" in fail && fail.text.includes("합격하지 못하셨습니다"), "서류 불합격 문구");
assert("skip" in bulkSmsText("screening_result", { name: "a", status: "submitted" }, posting), "결과 전이면 건너뜀");

// 면접 안내 — 공고 값 자동
const iv = bulkSmsText("interview_notice", { name: "홍길동", status: "screening_passed" }, posting);
assert("text" in iv && iv.text.includes("일시: 2099.12.20.(토) 14:00") && iv.text.includes("장소: 센터 3층"), "면접 일시·장소");
assert("skip" in bulkSmsText("interview_notice", { name: "a", status: "screening_passed" }, { ...posting, interview_datetime: "" }), "면접 일시 없으면 건너뜀");
assert("skip" in bulkSmsText("interview_notice", { name: "a", status: "screening_failed" }, posting), "서류 불합격자에게 면접 안내 안 함");

// 최종 결과
const fin = bulkSmsText("final_result", { name: "홍길동", status: "final_passed" }, posting);
assert("text" in fin && fin.text.includes("최종 합격"), "최종 합격 문구");
const finNo = bulkSmsText("final_result", { name: "홍길동", status: "interview_failed" }, posting);
assert("text" in finNo && finNo.text.includes("합격하지 못하셨습니다"), "면접 불합격 → 최종 불합격 문구");
assert("skip" in bulkSmsText("final_result", { name: "a", status: "screening_passed" }, posting), "최종 결과 전 건너뜀");

// 접수 안내(자동) — 요청 문구 그대로
assert(kstShortDateTime("2026-12-16T06:00:00.000Z") === "12/16 15:00", "마감 KST 표기");
assert(kstMonthDayHour("2026-12-16T06:00:00.000Z") === "12월 16일 15시", "마감 '월 일 시' 표기");
assert(kstMonthDayHour("2026-12-16T06:30:00.000Z") === "12월 16일 15시 30분", "분이 있으면 분까지");
const rc = receiptSmsText({ name: "홍길동", applicantNumber: "20261234", applicationEnd: "2026-12-16T06:00:00.000Z", myUrl: "https://x/recruitment/t/my" });
assert(
  rc === "[동래구청소년센터] 채용 접수 안내 — 홍길동님 지원서가 접수되었습니다. 접수번호 20261234. 내 지원서 확인: https://x/recruitment/t/my",
  "접수 안내 문구(2026-12 — 제출 후 수정 안내 없음)"
);
assert(!rc.includes("수정"), "접수 안내에 '수정' 언급 없음");
// 관리자 [작성 중으로 되돌리기] 뒤 수정 열림 안내
const ro = reopenSmsText({ name: "홍길동", applicationEnd: "2026-12-16T06:00:00.000Z", applyUrl: "https://x/recruitment/t/apply" });
assert(
  ro === "[동래구청소년센터] 채용 수정 안내 — 홍길동님 요청하신 지원서 수정이 열렸어요. 12월 16일 15시까지 다시 제출해 주세요: https://x/recruitment/t/apply",
  "수정 열림 안내 문구"
);
assert(judgeLoginSmsText({ name: "김위원", title: "t", url: "https://x/recruitment/t/judge-login" }).includes("judge-login"), "위원 로그인 문구");

// 이름이 앞 20자(문자 이력 화면에서 모든 직원에게 보이는 부분) 안에 오지 않음 — 모든 서식.
{
  const nm = "홍길동";
  const all = [
    rc,
    ro,
    judgeLoginSmsText({ name: "김위원", title: "t", url: "u" }),
    bulkSmsText("screening_result", { name: nm, status: "screening_passed" }, posting),
    bulkSmsText("screening_result", { name: nm, status: "screening_failed" }, posting),
    bulkSmsText("interview_notice", { name: nm, status: "screening_passed" }, posting),
    bulkSmsText("final_result", { name: nm, status: "final_passed" }, posting),
    bulkSmsText("final_result", { name: nm, status: "final_rejected" }, posting),
  ].map((t) => (typeof t === "string" ? t : "text" in t ? t.text : ""));
  for (const t of all) {
    const head = [...t].slice(0, 20).join("");
    assert(t.startsWith("[동래구청소년센터] 채용 ") && t.includes(" 안내 — "), `머리 모양: ${t.slice(0, 30)}`);
    assert(!head.includes(nm) && !head.includes("김위원"), `앞 20자에 이름 없음: ${head}`);
  }
}

// 번호
assert(smsPhoneProblem("") === "no_phone" && smsPhoneProblem(null) === "no_phone", "번호 없음");
assert(smsPhoneProblem("010-1234-5678") === null, "하이픈 번호 허용");
assert(smsPhoneProblem("051-123-4567") === "invalid_phone" && smsPhoneProblem("0101234") === "invalid_phone", "형식 오류");

// 관리자 [작성 중으로 되돌리기] 조건 — 관장·부장 · 마감 전 · 접수 완료 · 서류 점수 없음 · 사유 필수
{
  const now = Date.parse("2026-12-10T00:00:00.000Z");
  const base = { isM0: true, status: "submitted", applicationEnd: "2026-12-16T06:00:00.000Z", screeningScoreCount: 0, now };
  assert(reopenBlockReason(base) === null, "되돌리기 가능");
  assert(reopenBlockReason({ ...base, reason: "지원자 요청" }) === null, "사유 있으면 가능");
  assert(reopenBlockReason({ ...base, reason: "  " }) !== null, "사유 없으면 거부");
  assert(reopenBlockReason({ ...base, isM0: false }) !== null, "M0 아니면 거부");
  assert(reopenBlockReason({ ...base, status: "screening_passed" }) !== null, "서류 결과 나온 뒤 거부");
  assert(reopenBlockReason({ ...base, status: "draft" }) !== null, "이미 작성 중이면 거부");
  assert(reopenBlockReason({ ...base, screeningScoreCount: 1 }) !== null, "서류 점수 있으면 거부");
  assert(reopenBlockReason({ ...base, now: Date.parse("2026-12-16T06:00:01.000Z") }) !== null, "마감 후 거부");
}

console.log(`✓ recruitment-sms: ${passed}개 확인 통과`);
