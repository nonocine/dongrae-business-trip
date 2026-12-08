// 홈페이지 대관 연령·성별 인원 → 청소년/기타 구분 단위 테스트(DB·네트워크 접근 없음).
//   실행: node --import tsx scripts/test-rental-age.ts
//
//   ① lib/rentalAge — 저장 값 변환, 연령 구분(기타 = 영유아+성인, 청소년 = 초·중·고·
//      학교밖·대학생), '연령 자료 없음' 판정, 합계 불일치 보정, 상세 표.
//   ② lib/businessRentalSync audiencePlan — 예약 한 건씩 연령으로 나눠 본 행·세부행 합산,
//      연령 자료 없는 예약만 직원이 나눈 값 → 기본 구분.
import {
  RENTAL_AGE_COLUMNS,
  formatAudienceCounts,
  pickRentalAgeColumns,
  rentalAgeCounts,
  rentalAgeSplit,
  rentalAgeTable,
  rentalAgeValue,
} from "../lib/rentalAge";
import { audiencePart, audiencePlan, ageAudienceOf } from "../lib/businessRentalSync";
import type { RentalAudienceSplit } from "../lib/rentalResultContent";
import { toRentalUpsert } from "../lib/rental";

let failed = 0;
function eq(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? "✔" : "✘"} ${label}${ok ? "" : ` — 실제 ${JSON.stringify(actual)} / 기대 ${JSON.stringify(expected)}`}`);
  if (!ok) failed += 1;
}

// 14칸 모두 0 인 행 + 덮어쓸 값.
function row(total: number, values: Record<string, number | null> = {}) {
  const base: Record<string, number | null> = {};
  for (const c of RENTAL_AGE_COLUMNS) base[c] = 0;
  return { person_total: total, ...base, ...values };
}

// ① 저장 값
eq("14칸 이름·순서", RENTAL_AGE_COLUMNS, [
  "person_infant", "person_female_infant",
  "person_elementary", "person_female_elementary",
  "person_middle", "person_female_middle",
  "person_high", "person_female_high",
  "person_ground", "person_female_ground",
  "person_college", "person_female_college",
  "person_adult", "person_female_adult",
]);
eq(
  "숫자 아니면 null",
  [3, "7", "", " ", null, undefined, "abc", -1, 2.7, NaN, {}].map(rentalAgeValue),
  [3, 7, null, null, null, null, null, null, 2, null, null],
);
eq(
  "API 원소 → 14칸(없는 칸 null)",
  pickRentalAgeColumns({ person_infant: 1, person_female_adult: "2", applicant: "홍길동" }),
  Object.fromEntries(
    RENTAL_AGE_COLUMNS.map((c) => [c, c === "person_infant" ? 1 : c === "person_female_adult" ? 2 : null]),
  ),
);

// ① upsert 행에 14칸이 실리는지 — 빠지면 DB 칸이 null 로 남습니다(2026-12 백필 점검).
const up = toRentalUpsert(
  { reservation_no: 1, reservation_date: "2026-01-05", status: "Y", person_total: 3, person_middle: 2, person_female_adult: "1" },
  "2026-12-08T00:00:00Z",
) as Record<string, unknown> | null;
eq("upsert 행 14칸 포함", RENTAL_AGE_COLUMNS.every((c) => up != null && c in up), true);
eq("upsert 행 값", up && [up.person_middle, up.person_female_adult, up.person_infant], [2, 1, null]);
eq("upsert 행 연령 자료 있음", up && rentalAgeCounts(up), { youth: 2, other: 1, ageTotal: 3, mismatch: false });

// ① 연령 구분 — 7구간 각각 남·여 1명씩 넣어 어느 쪽으로 가는지
const each: [string, "youth" | "other"][] = [
  ["infant", "other"],
  ["elementary", "youth"],
  ["middle", "youth"],
  ["high", "youth"],
  ["ground", "youth"],
  ["college", "youth"],
  ["adult", "other"],
];
for (const [k, aud] of each) {
  const c = rentalAgeCounts(row(2, { [`person_${k}`]: 1, [`person_female_${k}`]: 1 }));
  eq(`${k} 남녀 합 → ${aud === "youth" ? "청소년" : "기타"}`, c && [c.youth, c.other], aud === "youth" ? [2, 0] : [0, 2]);
}
// 실측 예(ERP 응답 형태): 초 남 9·여 3, 성인 남 1 → 13명
eq(
  "혼합 — 청소년 12 · 기타 1",
  rentalAgeCounts(row(13, { person_elementary: 9, person_female_elementary: 3, person_adult: 1 })),
  { youth: 12, other: 1, ageTotal: 13, mismatch: false },
);

// ① 연령 자료 없음
const allNull = { person_total: 5, ...Object.fromEntries(RENTAL_AGE_COLUMNS.map((c) => [c, null])) };
eq("14칸 모두 null → 자료 없음", rentalAgeCounts(allNull), null);
eq("칸 자체가 없는 예전 행 → 자료 없음", rentalAgeCounts({ person_total: 5 }), null);
eq("합 0 인데 person_total > 0 → 자료 없음", rentalAgeCounts(row(5)), null);
eq("합 0 이고 person_total 0 → 0·0(자료 있음)", rentalAgeCounts(row(0)), { youth: 0, other: 0, ageTotal: 0, mismatch: false });
eq(
  "일부 칸만 null 이어도 나머지로 계산",
  rentalAgeCounts({ ...allNull, person_total: 3, person_middle: 2, person_female_adult: 1 }),
  { youth: 2, other: 1, ageTotal: 3, mismatch: false },
);

// ① 합계 불일치 → person_total 에 맞춰 비율(반올림 오차는 기타)
eq("불일치 표시", rentalAgeCounts(row(10, { person_high: 4, person_adult: 1 }))?.mismatch, true);
eq("불일치 보정 10명 = 8·2", rentalAgeSplit(row(10, { person_high: 4, person_adult: 1 })), { youth: 8, other: 2 });
eq("일치하면 그대로", rentalAgeSplit(row(5, { person_high: 4, person_adult: 1 })), { youth: 4, other: 1 });
eq("자료 없음 → null", rentalAgeSplit(row(5)), null);

// ① 상세 표
const table = rentalAgeTable(row(13, { person_elementary: 9, person_female_elementary: 3, person_adult: 1 }));
eq("표 7구간", table?.map((r) => r.label), ["영유아", "초등학생", "중학생", "고등학생", "학교밖", "대학생", "성인"]);
eq("표 초등 남·여·계", table && [table[1].male, table[1].female, table[1].total], [9, 3, 12]);
eq("표 — 자료 없음이면 null", rentalAgeTable(row(5)), null);
eq("표기", formatAudienceCounts({ youth: 1234, other: 5 }), "청소년 1,234 · 기타 5");

// ② audiencePlan — 세부행 2개(일자형): 1일 = 연령 있음(청 8·기 2), 2일 = 연령 없음 10명
const detail = (d: string) => ({
  entry_type: "date" as const,
  entry_date: d,
  session_no: null,
  session_days: null,
  content: "",
  participants_youth: 0,
  participants_other: 0,
  room_youth: 0,
  room_other: 0,
});
const r1 = row(10, { person_middle: 8, person_adult: 2 });
const r2 = row(10); // 합 0 + total 10 → 자료 없음
const p1 = audiencePart([r1]);
const p2 = audiencePart([r2]);
eq("audiencePart 연령 있음", [p1.ageYouth, p1.ageOther, p1.unknown], [8, 2, 0]);
eq("audiencePart 연령 없음", [p2.ageYouth, p2.ageOther, p2.unknown], [0, 0, 10]);
const agg = {
  sessions: 2,
  operating_days: 2,
  participants: 20,
  details: [detail("2026-12-01"), detail("2026-12-02")],
  parts: [p1, p2].map((p) => ({ ageYouth: p.ageYouth, ageOther: p.ageOther, unknown: p.unknown })),
  ageReservations: 1,
  unknownReservations: 1,
};

const youthLink = { default_audience: "youth" as const };
const otherLink = { default_audience: "other" as const };
let plan = audiencePlan(youthLink, agg, null);
eq("일부 연령 — 모드 partial", plan.ageMode, "partial");
eq(
  "일부 연령 + 기본 청소년 → 청 18·기 2(세 쌍 모두)",
  [plan.nums.participants_youth, plan.nums.participants_other, plan.nums.attendance_youth, plan.nums.youth_uses, plan.nums.other_uses],
  [18, 2, 18, 18, 2],
);
eq(
  "세부행 — 1일 연령(8·2), 2일 기본(10·0)",
  plan.details.map((d) => [d.participants_youth, d.participants_other, d.room_youth, d.room_other]),
  [[8, 2, 8, 2], [10, 0, 10, 0]],
);
plan = audiencePlan(otherLink, agg, null);
eq("일부 연령 + 기본 기타 → 청 8·기 12", [plan.nums.participants_youth, plan.nums.participants_other], [8, 12]);

// 직원이 나눈 값(전체 20명을 청 5·기 15) — 연령 없는 10명에만 그 비율로 씁니다.
const split: RentalAudienceSplit = {
  total: 20,
  participants_youth: 5,
  participants_other: 15,
  attendance_youth: 5,
  attendance_other: 15,
  youth_uses: 10,
  other_uses: 10,
};
plan = audiencePlan(youthLink, agg, split);
// 연령 없는 10명: 참가 5:15 → 3(반올림)·7, 실인원 10:10 → 5·5
eq(
  "나눈 값은 연령 없는 예약 몫에만 — 참가 8+3·2+7, 실인원 8+5·2+5",
  [plan.nums.participants_youth, plan.nums.participants_other, plan.nums.youth_uses, plan.nums.other_uses],
  [11, 9, 13, 7],
);
eq("세부행 — 2일만 나눈 값", plan.details.map((d) => [d.participants_youth, d.participants_other, d.room_youth, d.room_other]), [[8, 2, 8, 2], [3, 7, 5, 5]]);
eq("나눈 값 적용 인원", plan.splitApplied, 10);

// 전부 연령 있음 → 나눈 값 무시(연령 기준 우선)
const fullAgg = {
  ...agg,
  participants: 10,
  details: [detail("2026-12-01")],
  parts: [agg.parts[0]],
  ageReservations: 1,
  unknownReservations: 0,
};
plan = audiencePlan(otherLink, fullAgg, split);
eq("전부 연령 — 모드 full", plan.ageMode, "full");
eq("전부 연령 — 나눈 값·기본 구분 무시, 청 8·기 2", [plan.nums.participants_youth, plan.nums.participants_other, plan.nums.youth_uses, plan.nums.other_uses], [8, 2, 8, 2]);
eq("전부 연령 — 나눈 값 적용 0", plan.splitApplied, 0);
eq("snapshot age_audience", ageAudienceOf(plan), { mode: "full", youth: 8, other: 2, unknown_participants: 0 });

// 연령 자료 하나도 없음 → 예전과 같음(기본 구분 전부 / 나눈 값 그대로)
const noneAgg = { ...agg, parts: [p2, p2].map((p) => ({ ageYouth: 0, ageOther: 0, unknown: p.unknown })), ageReservations: 0, unknownReservations: 2 };
plan = audiencePlan(youthLink, noneAgg, null);
eq("연령 없음 — 모드 none, 기본 청소년 20·0", [plan.ageMode, plan.nums.participants_youth, plan.nums.participants_other], ["none", 20, 0]);
eq("연령 없음 — snapshot 없음", ageAudienceOf(plan), null);
plan = audiencePlan(youthLink, noneAgg, split);
eq("연령 없음 + 나눈 값 그대로(합계 같음)", [plan.nums.participants_youth, plan.nums.participants_other, plan.nums.youth_uses], [5, 15, 10]);
eq("세부행 합계 = 본 행", plan.details.reduce((a, d) => a + d.room_youth, 0), plan.nums.youth_uses);

if (failed > 0) {
  console.error(`\n실패 ${failed}건`);
  process.exit(1);
}
console.log("\n모두 통과");
