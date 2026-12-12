// 방과후아카데미(방카, bk_*) 연도 요약 — '방과후아카데미 이음Z음' 연도별 사업 상세의 읽기 전용 카드.
//   * 학생 수: 그해에 재원했던 학생(입소일 ≤ 연말, 퇴소일 없음 또는 ≥ 연초) — 반별(이음·지음).
//   * 출석률: 방카에는 학생별 출석 기록이 없어(수업 일지 bk_class_sessions · 결석 신고 bk_absences 만)
//     '결석 신고 기준'으로 셉니다 = 1 − (승인된 결석 신고가 겹친 수업일 ÷ 학생별 수업일 합).
//     신고하지 않은 결석은 빠지므로 실제보다 높게 나올 수 있습니다(카드에 적어 둠).
//   * 이름·명단은 내보내지 않습니다(숫자만).

export type BkStudent = { class_code: string | null; status: string | null; enrolled_on: string | null; left_on: string | null; id: string };
export type BkSession = { session_date: string; scope: string | null };
export type BkAbsence = { student_id: string; start_date: string; end_date: string | null; status: string };

export type BangkaYearSummary = {
  year: number;
  students: number;
  byClass: { ieum: number; jieum: number; other: number };
  activeNow: number;
  classDays: number;
  studentDays: number;
  absentDays: number;
  attendanceRate: number | null; // 0~100, 소수 1자리
  approvedAbsences: number;
};

export function summarizeBangkaYear(year: number, students: BkStudent[], sessions: BkSession[], absences: BkAbsence[]): BangkaYearSummary {
  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  const inYear = students.filter((s) => (!s.enrolled_on || s.enrolled_on <= end) && (!s.left_on || s.left_on >= start));
  const byClass = { ieum: 0, jieum: 0, other: 0 };
  for (const s of inYear) {
    if (s.class_code === "ieum") byClass.ieum++;
    else if (s.class_code === "jieum") byClass.jieum++;
    else byClass.other++;
  }
  // 날짜별 수업 범위(all · ieum · jieum)
  const daysByScope = new Map<string, Set<string>>();
  for (const x of sessions) {
    if (x.session_date < start || x.session_date > end) continue;
    const k = x.scope ?? "all";
    if (!daysByScope.has(k)) daysByScope.set(k, new Set());
    daysByScope.get(k)!.add(x.session_date);
  }
  const allDays = new Set<string>();
  for (const set of daysByScope.values()) for (const d of set) allDays.add(d);
  const daysFor = (code: string | null) => {
    const out = new Set<string>(daysByScope.get("all") ?? []);
    if (code) for (const d of daysByScope.get(code) ?? []) out.add(d);
    return out;
  };
  const approved = absences.filter((a) => a.status === "approved");
  let studentDays = 0;
  let absentDays = 0;
  for (const s of inYear) {
    const days = [...daysFor(s.class_code)].filter((d) => (!s.enrolled_on || d >= s.enrolled_on) && (!s.left_on || d <= s.left_on));
    studentDays += days.length;
    const mine = approved.filter((a) => a.student_id === s.id);
    absentDays += days.filter((d) => mine.some((a) => d >= a.start_date && d <= (a.end_date ?? a.start_date))).length;
  }
  return {
    year,
    students: inYear.length,
    byClass,
    activeNow: students.filter((s) => s.status === "active").length,
    classDays: allDays.size,
    studentDays,
    absentDays,
    attendanceRate: studentDays > 0 ? Math.round(((studentDays - absentDays) / studentDays) * 1000) / 10 : null,
    approvedAbsences: approved.filter((a) => a.start_date <= end && (a.end_date ?? a.start_date) >= start).length,
  };
}
