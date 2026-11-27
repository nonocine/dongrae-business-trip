// 월별 수강료 납부 확인 — 순수 도우미 검증(DB 없음).
//   실행: npm run test:monthly-fee
import {
  countPaid,
  feeCheckTitle,
  isYearMonth,
  kstShortStamp,
  kstYearMonth,
  monthOnlyLabel,
  shiftYearMonth,
  yearMonthLabel,
} from "../lib/saemMonthlyFee";

let failed = 0;
function chk(label: string, ok: boolean, extra = "") {
  console.log(`${ok ? "✔" : "✘"} ${label}${extra ? ` — ${extra}` : ""}`);
  if (!ok) failed += 1;
}

chk("월 형식", isYearMonth("2026-11") && !isYearMonth("2026-13") && !isYearMonth("2026-1"));
chk("다음 달 해 넘김", shiftYearMonth("2026-12", 1) === "2027-01");
chk("이전 달 해 넘김", shiftYearMonth("2026-01", -1) === "2025-12");
chk("여러 달 이동", shiftYearMonth("2026-11", -13) === "2025-10");
chk("라벨", yearMonthLabel("2026-11") === "2026년 11월" && monthOnlyLabel("2026-03") === "3월");
// 2026-11-30 16:00 UTC = 12월 1일 01:00 KST — 이번 달은 한국 시간 기준.
chk("이번 달(한국 시간)", kstYearMonth(new Date("2026-11-30T16:00:00Z")) === "2026-12");
chk("시각 표기", kstShortStamp("2026-11-27T06:30:00Z") === "11/27 15:30", kstShortStamp("2026-11-27T06:30:00Z"));
chk(
  "마우스 올림 — 확인",
  feeCheckTitle({ enrollment_id: "a", paid: true, checked_by_name: "이민정", checked_at: "2026-11-27T06:30:00Z" }) ===
    "확인: 이민정 · 11/27 15:30",
);
chk(
  "마우스 올림 — 해제 기록",
  feeCheckTitle({ enrollment_id: "a", paid: false, checked_by_name: "이민정", checked_at: "2026-11-27T06:30:00Z" }).startsWith("해제: 이민정"),
);
chk("마우스 올림 — 기록 없음", feeCheckTitle(null) === "미확인");
const checks = {
  a: { enrollment_id: "a", paid: true, checked_by_name: null, checked_at: null },
  b: { enrollment_id: "b", paid: false, checked_by_name: null, checked_at: null },
  x: { enrollment_id: "x", paid: true, checked_by_name: null, checked_at: null }, // 취소 수강생
};
chk("납부 인원 — 활성만 · paid 만", countPaid(["a", "b", "c"], checks) === 1);
chk("기록 없는 달 — 0", countPaid(["a", "b"], {}) === 0);

console.log(failed ? `\n✘ 실패 ${failed}건` : "\n✔ 모두 통과");
process.exit(failed ? 1 : 0);
