import assert from "node:assert/strict";
import {
  assignInterviewSlots,
  fmtInterviewDate,
  parseInterviewSchedule,
  validateInterviewSchedule,
} from "../lib/recruitmentInterviewSchedule";

assert.equal(fmtInterviewDate("2026-12-22"), "2026. 12. 22. (화)");
assert.equal(parseInterviewSchedule(null), null);
assert.equal(parseInterviewSchedule({ date: "2026-12-22", start: "25:00", interval: 15 }), null);
const s = parseInterviewSchedule({ date: "2026-12-22", start: "10:00", interval: 15, place: " 청동거울실 " });
assert.ok(s);
assert.equal(s!.place, "청동거울실");
assert.equal(validateInterviewSchedule({ ...s!, interval: 3 }), "간격은 5분~120분 사이로 적어 주세요.");

const people = [
  { name: "윤승민", status: "screening_passed", applicant_number: "B" },
  { name: "고은비", status: "screening_passed", applicant_number: "A" },
  { name: "김다정", status: "screening_failed", applicant_number: "C" },
  { name: "엄예지", status: "screening_passed", applicant_number: "D" },
  { name: "권재연", status: "submitted", applicant_number: "E" },
];
const slots = assignInterviewSlots(people, { start: "10:00", interval: 15 });
assert.deepEqual(
  slots.map((x) => [x.person.name, x.time]),
  [["고은비", "10:00"], ["엄예지", "10:15"], ["윤승민", "10:30"]]
);
assert.equal(assignInterviewSlots(people, { start: "11:50", interval: 15 })[1].time, "12:05");
console.log("interview schedule: ok");

// 면접 안내 문자 — 일정이 있으면 개인별 시간.
import { bulkSmsText } from "../lib/recruitmentSms";
const sch = { date: "2026-12-22", start: "10:00", interval: 15, place: "청동거울실", note: "" };
const t = bulkSmsText(
  "interview_notice",
  { name: "고은비", status: "screening_passed", slotTime: "10:15" },
  { title: "직원채용", interview_datetime: "13:00", interview_location: "x", schedule: sch }
);
assert.ok("text" in t && t.text.includes("2026. 12. 22. (화) 10:15") && t.text.includes("장소: 청동거울실"));
assert.ok("text" in t && t.text.includes("미리 오실 필요 없이"));
const t2 = bulkSmsText(
  "interview_notice",
  { name: "고은비", status: "screening_passed", slotTime: null },
  { title: "직원채용", interview_datetime: "13:00", interview_location: "x", schedule: sch }
);
assert.ok("skip" in t2);
console.log("interview sms: ok");
import { phoneLast4 } from "../lib/recruitmentInterviewSchedule";
assert.equal(phoneLast4("010-1234-5678"), "5678");
assert.equal(phoneLast4(""), "----");
console.log("phone last4: ok");
