// 대관 자동 실적 — 운영내용 문구·청소년/기타 나눔·연령 규칙 단위 테스트(DB 접근 없음).
//   실행: node --import tsx scripts/test-rental-result-content.ts
import {
  applyAudienceSplit,
  buildRentalContent,
  distributeYouth,
  formatScheduleDates,
  isAudienceSplitOnly,
  joinLimited,
  rentalAgeAudience,
  scalePair,
  splitFromRow,
  splitNeedsCheck,
} from "../lib/rentalResultContent";

let failed = 0;
function eq(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? "✔" : "✘"} ${label}${ok ? "" : ` — 실제 ${JSON.stringify(actual)} / 기대 ${JSON.stringify(expected)}`}`);
  if (!ok) failed += 1;
}

// ① 운영내용
eq(
  "단일 예약 — 단체명·목적·시설·날짜",
  buildRentalContent([
    {
      reservation_date: "2026-12-03",
      team_name: "동래중 댄스부",
      purpose: "공연 연습",
      program_name: "청소년 공간",
      space_name: "3층",
      room_name: "댄스연습실",
    },
  ]),
  "대상: 동래중 댄스부\n내용: 공연 연습\n장소: 3층 댄스연습실\n일정: 12/3",
);
eq(
  "단체명 없으면 '개인'(신청자 이름 안 씀), 목적 없으면 프로그램명",
  buildRentalContent([
    {
      reservation_date: "2026-12-10",
      team_name: "  ",
      purpose: null,
      program_name: "밥 해달레",
      space_name: "요리실",
      room_name: "요리실",
    },
  ]),
  "대상: 개인\n내용: 밥 해달레\n장소: 요리실\n일정: 12/10",
);
eq(
  "여러 예약 — 중복 제거·날짜 나열",
  buildRentalContent(
    ["2026-12-17", "2026-12-03", "2026-12-10", "2026-12-03"].map((d) => ({
      reservation_date: d,
      team_name: "A단체",
      purpose: "연습",
      space_name: "강당",
    })),
  ),
  "대상: A단체\n내용: 연습\n장소: 강당\n일정: 12/3, 12/10, 12/17",
);
eq(
  "날짜가 많으면 '외 n일'",
  formatScheduleDates(
    Array.from({ length: 9 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`),
  ),
  "12/1 외 8일",
);
eq("항목 많으면 '외 n건'", joinLimited(["가", "나", "다", "라", "마"]), "가, 나, 다 외 2건");
eq(
  "글자 길면 '외 n건'",
  joinLimited(["아주아주긴단체이름입니다첫번째청소년동아리", "두번째로긴단체이름청소년봉사단정기모임", "셋"]),
  "아주아주긴단체이름입니다첫번째청소년동아리 외 2건",
);
eq("빈 묶음은 빈 문자열", buildRentalContent([]), "");

// ② 나눔
const prev = {
  sessions: 4,
  operating_days: 4,
  participants_youth: 100,
  participants_other: 0,
  attendance_youth: 100,
  attendance_other: 0,
  youth_uses: 100,
  other_uses: 0,
};
const next = { ...prev, participants_youth: 60, participants_other: 40, youth_uses: 70, other_uses: 30, attendance_youth: 60, attendance_other: 40 };
eq("합계 같으면 나눔만 바꾼 것", isAudienceSplitOnly(prev, next), true);
eq("합계 바뀌면 나눔 아님", isAudienceSplitOnly(prev, { ...next, other_uses: 31 }), false);
eq("횟수 바뀌면 나눔 아님", isAudienceSplitOnly(prev, { ...next, sessions: 5 }), false);

const split = splitFromRow(next, 100, "테스트");
eq("총인원 같으면 나눔 그대로", applyAudienceSplit(split, 100), {
  participants_youth: 60,
  participants_other: 40,
  attendance_youth: 60,
  attendance_other: 40,
  youth_uses: 70,
  other_uses: 30,
});
eq("총인원 바뀌면 비율 유지", applyAudienceSplit(split, 110), {
  participants_youth: 66,
  participants_other: 44,
  attendance_youth: 66,
  attendance_other: 44,
  youth_uses: 77,
  other_uses: 33,
});
eq("총인원 바뀌면 확인 필요", [splitNeedsCheck(split, 110), splitNeedsCheck(split, 100), splitNeedsCheck(null, 1)], [true, false, false]);
eq("scalePair 0명", scalePair(3, 2, 0), [0, 0]);
eq("세부행 청소년 분배 합계", distributeYouth([30, 30, 40], 70).reduce((a, b) => a + b, 0), 70);
eq("세부행 청소년 분배 각 줄 상한", distributeYouth([1, 1, 1], 2).every((v) => v <= 1), true);

// ③ 연령 규칙
eq(
  "성인·영유아 = 기타, 그 밖 = 청소년",
  ["성인", "영유아", "유아", "초등학생", "중학생", "고등학생", "학교밖청소년", "대학생", "일반고", "일반인"].map(rentalAgeAudience),
  ["other", "other", "other", "youth", "youth", "youth", "youth", "youth", "youth", "other"],
);

if (failed > 0) {
  console.error(`\n실패 ${failed}건`);
  process.exit(1);
}
console.log("\n모두 통과");
