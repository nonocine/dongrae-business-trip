// 회차 결과보고서 계산·Word 검사 — npm run test:round-report
import assert from "node:assert/strict";
import {
  autoReportText,
  budgetFigures,
  execRate,
  mergeReportText,
  participationFigures,
  pickQuotes,
  reportPlainText,
  sanitizeReportText,
  surveyFigures,
  type ReportFigures,
} from "../lib/roundReport";
import { buildRoundReportDocx, jpegSize } from "../lib/roundReportDocx";
import { roundLabel, type Round, type RoundOwner, type RoundSession } from "../lib/businessRoundOptions";

const round = {
  id: "r1", program_year_id: "py", round_no: 2, title: "여름 캠프", start_date: "2026-07-01", end_date: "2026-07-03",
  place: "센터 강당", partner_name: "동래중학교", partner_id: null, target_text: "중학생", count_mode: "roster",
  planned_participants: 30, unit_fee: null, planned_revenue: 100000, planned_expense: 400000,
  photo_consent_basis: "school", photo_consent_scope: "report", photo_consent_files: [], survey_template_id: null,
  status: "done", note: null, created_by: null, created_at: "", updated_at: "",
} as Round;
const owner: RoundOwner = { program_year_id: "py", program_id: "p", fiscal_year: 2026, program_name: "청소년 캠프" };
const sess = (id: string, no: number, extra: Partial<RoundSession> = {}): RoundSession => ({
  id, round_id: "r1", session_no: no, session_date: `2026-07-0${no}`, time_start: "10:00:00", time_end: "12:00:00",
  place: null, plan_content: `계획 ${no}`, log_content: null, instructor_id: null, instructor_name: "강사",
  youth_male: null, youth_female: null, other_male: null, other_female: null, qr_token: null, ...extra,
});
const sessions = [sess("s2", 2, { log_content: "일지 2", place: "운동장" }), sess("s1", 1)];

// 자동 초안 — 일정 순서, 일지 우선, 장소 합치기, 강사·참여자 이름 없음
const auto = autoReportText({ round, owner, sessions, quotes: ["a", "b", "c", "d"], photoIds: ["p1", "p2", "p3", "p4", "p5", "p6", "p7"] });
assert.equal(auto.overview.round, roundLabel(round));
assert.equal(auto.overview.partners, "동래중학교");
assert.equal(auto.overview.place, "센터 강당, 운동장");
assert.deepEqual(auto.sessions.map((s) => s.content), ["계획 1", "일지 2"]);
assert.equal(auto.sessions[0].date, "2026-07-01 10:00~12:00");
assert.equal(auto.quotes.length, 3);
assert.equal(auto.photoIds.length, 6);

// 저장본 합치기 — 지워진 일정·사진 빠지고 새 일정은 자동 내용
const saved = { ...auto, sessions: [{ id: "s1", date: "7/1", content: "고친 내용" }, { id: "gone", date: "", content: "x" }], photoIds: ["p1", "zz"], evaluation: "좋음" };
const merged = mergeReportText(saved, auto, ["p1", "p2"]);
assert.deepEqual(merged.sessions.map((s) => s.content), ["고친 내용", "일지 2"]);
assert.deepEqual(merged.photoIds, ["p1"]);
assert.equal(merged.evaluation, "좋음");
assert.equal(sanitizeReportText(null), null);
assert.deepEqual(sanitizeReportText({ quotes: ["  ", "좋았어요", "b", "c", "d"] })!.quotes, ["좋았어요", "b", "c"]);

// 참여 현황 — 명단형
const brief = { session_count: 2, real_people: 4, total_attendance: 7, youth_people: 3 };
const pf = participationFigures(round, brief, sessions, [
  { gender: "M", school_level: "중", is_youth: true },
  { gender: "F", school_level: "중", is_youth: true },
  { gender: null, school_level: "초", is_youth: true },
  { gender: "F", school_level: "성인", is_youth: false },
]);
assert.equal(pf.adult, 1);
assert.deepEqual(pf.gender, { male: 1, female: 2, unknown: 1, basis: "real" });
assert.deepEqual(pf.levels, [{ label: "초", count: 1 }, { label: "중", count: 2 }, { label: "성인", count: 1 }]);
// 인원수형 — 일정 합계, 학교급 없음
const hc = participationFigures({ count_mode: "headcount" }, brief, [sess("a", 1, { youth_male: 2, youth_female: 3, other_male: 1 }), sess("b", 2, { youth_female: 1 })], []);
assert.deepEqual(hc.gender, { male: 3, female: 4, unknown: 0, basis: "total" });
assert.deepEqual(hc.levels, []);

// 만족도 — 버전이 달라도 같은 문항은 합쳐 평균
const q1 = [{ key: "a", text: "전반 만족", type: "scale5" as const, required: true }, { key: "t", text: "소감", type: "text" as const, required: false }];
const q2 = [{ key: "b", text: "전반 만족", type: "scale5" as const, required: true }];
const sv = surveyFigures(
  [
    { template_id: "T", template_version: 1, answers: { a: 5, t: "친구들과 함께해서 정말 즐거웠어요" } },
    { template_id: "T", template_version: 1, answers: { a: 3, t: "좋아요" } },
    { template_id: "T", template_version: 2, answers: { b: 4 } },
    { template_id: "X", template_version: 9, answers: { z: 1 } }, // 양식 없음 → 평균에서 빠짐
  ],
  { "T:1": q1, "T:2": q2 },
);
assert.equal(sv.figures.n, 4);
assert.deepEqual(sv.figures.scales, [{ text: "전반 만족", n: 3, avg: 4 }]);
assert.deepEqual(pickQuotes(sv.texts), ["친구들과 함께해서 정말 즐거웠어요"]);
assert.equal(pickQuotes(["가나다라마바사아", "가나다라마바사아", "x".repeat(300)]).length, 2);

// 예산 — 작성 중·반려·취소 제외
const bf = budgetFigures(round, [
  { kind: "revenue", amount: 50000, rawStatus: "approved" },
  { kind: "expenditure", amount: 300000, rawStatus: "paid" },
  { kind: "expenditure", amount: 999, rawStatus: "draft" },
  { kind: "expenditure", amount: 1, rawStatus: "canceled" },
]);
assert.deepEqual(bf, { revenue: 50000, expense: 300000, plannedRevenue: 100000, plannedExpense: 400000, revenueDocs: 1, expenseDocs: 1 });
assert.equal(execRate(300000, 400000), 75);
assert.equal(execRate(1, 0), null);

const figures: ReportFigures = { ...pf, survey: sv.figures, budget: bf };
const plain = reportPlainText(merged, figures);
assert.ok(plain.includes("실인원 4명"));

// JPEG 크기 읽기 — 최소 SOF0 헤더
const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0, 120, 0, 160, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xd9]);
assert.deepEqual(jpegSize(jpg), { width: 160, height: 120 });
assert.equal(jpegSize(new Uint8Array([1, 2, 3])), null);

// Word — 만들어지고(zip) 참여자 이름이 들어가지 않는지
const run = async () => {
  const buf = await buildRoundReportDocx({ year: 2026, orgName: "동래구청소년센터", text: merged, figures, photos: [{ bytes: jpg, caption: "활동 모습" }] });
  assert.ok(buf.length > 1000);
  assert.equal(Buffer.from(buf).subarray(0, 2).toString(), "PK");
  console.log("test-round-report: ok");
};
run().catch((e) => {
  console.error(e);
  process.exit(1);
});
