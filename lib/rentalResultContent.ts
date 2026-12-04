// =====================================================================
// 홈페이지 대관 → 사업실적 자동 행의 운영내용·청소년/기타 나눔 (한지형 요청 2026-12)
//
//   lib/businessRentalSync 가 쓰는 순수 함수만 둡니다(DB 접근 없음 — 단위 테스트용).
//
//   ① 운영내용(business_result_details.content, 화면 '세부 실적 > 운영내용')
//        대상: 단체명(team_name) — 없으면 "개인"(신청자 이름은 넣지 않음)
//        내용: 이용 목적(purpose) — 없으면 프로그램명(program_name)
//        장소: 대관 시설(space_name · room_name)
//        일정: 대관 날짜 "12/3, 12/10" — 많으면 "12/3 외 n일"
//      여러 예약이 한 칸에 묶이면 중복을 빼고 쉼표로 잇고, 길면 "외 n건".
//
//   ② 청소년/기타 나눔 — 홈페이지 API 에 연령 칸이 없어(person_total 만) 자동 행은
//      연결의 기본 구분에 전부 넣습니다. 직원이 자동 행에서 청소년/기타를 직접 나누면
//      (합계는 그대로) 그 나눔을 source_snapshot.audience_split 에 남기고, 다음 동기화는
//      나눔을 유지한 채 총인원만 맞춥니다. 총인원이 바뀌면 '나눈 값 확인 필요'.
//
//   ③ rentalAgeAudience — 업체 API 에 연령 칸이 생기면 쓸 규칙(지금은 쓰지 않음).
// =====================================================================

export type RentalContentSource = {
  reservation_date: string; // YYYY-MM-DD
  team_name?: string | null;
  purpose?: string | null;
  program_name?: string | null;
  space_name?: string | null;
  room_name?: string | null;
};

// 한 칸에 이어 쓸 최대 항목 수·글자 수. 넘으면 "외 n건".
const MAX_ITEMS = 3;
const MAX_CHARS = 40;
// 일정에 날짜를 나열할 최대 개수. 넘으면 "첫날 외 n일".
const MAX_DATES = 6;

const clean = (s: string | null | undefined) =>
  (s ?? "").replace(/\s+/g, " ").trim();

// 중복 제거 후 쉼표로 잇기 — 항목 수·글자 수가 넘으면 앞 항목만 두고 "외 n건".
export function joinLimited(values: string[], suffix = "건"): string {
  const uniq: string[] = [];
  for (const v of values.map(clean)) if (v && !uniq.includes(v)) uniq.push(v);
  if (uniq.length === 0) return "";
  const shown: string[] = [];
  for (const v of uniq) {
    if (shown.length >= MAX_ITEMS) break;
    const next = [...shown, v].join(", ");
    if (shown.length > 0 && next.length > MAX_CHARS) break;
    shown.push(v);
  }
  const rest = uniq.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} 외 ${rest}${suffix}` : shown.join(", ");
}

// "2026-12-03" → "12/3"
export function shortDate(ymd: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(ymd);
  return m ? `${Number(m[1])}/${Number(m[2])}` : ymd;
}

// 날짜 나열 — 중복 제거·정렬. 많으면 "12/3 외 n일".
export function formatScheduleDates(dates: string[]): string {
  const uniq = [...new Set(dates.filter(Boolean))].sort();
  if (uniq.length === 0) return "";
  if (uniq.length > MAX_DATES)
    return `${shortDate(uniq[0])} 외 ${uniq.length - 1}일`;
  return uniq.map(shortDate).join(", ");
}

export function rentalTarget(r: RentalContentSource): string {
  return clean(r.team_name) || "개인";
}

export function rentalPurpose(r: RentalContentSource): string {
  return clean(r.purpose) || clean(r.program_name);
}

export function rentalPlace(r: RentalContentSource): string {
  const space = clean(r.space_name);
  const room = clean(r.room_name);
  if (!room || room === space) return space;
  if (!space) return room;
  return `${space} ${room}`;
}

// 예약 묶음 → 운영내용(4줄). 빈 칸은 줄을 빼되 '대상'은 항상 있습니다.
export function buildRentalContent(rows: RentalContentSource[]): string {
  if (rows.length === 0) return "";
  const lines: [string, string][] = [
    ["대상", joinLimited(rows.map(rentalTarget))],
    ["내용", joinLimited(rows.map(rentalPurpose))],
    ["장소", joinLimited(rows.map(rentalPlace))],
    ["일정", formatScheduleDates(rows.map((r) => r.reservation_date))],
  ];
  return lines
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
}

// ---------------------------------------------------------------------
// 청소년/기타 나눔
// ---------------------------------------------------------------------

// 직원이 나눈 값 — 자동 행 본 행의 세 쌍. total 은 나눌 당시의 총인원(대관 기준).
export type RentalAudienceSplit = {
  total: number;
  participants_youth: number;
  participants_other: number;
  attendance_youth: number;
  attendance_other: number;
  youth_uses: number;
  other_uses: number;
  set_by?: string;
  set_at?: string;
};

const SPLIT_PAIRS = [
  ["participants_youth", "participants_other"],
  ["attendance_youth", "attendance_other"],
  ["youth_uses", "other_uses"],
] as const;

// 나눔이 지금 총인원과 맞지 않으면 확인 필요.
export function splitNeedsCheck(
  split: RentalAudienceSplit | null | undefined,
  currentTotal: number,
): boolean {
  return Boolean(split) && split!.total !== currentTotal;
}

// youth : other 비율을 유지한 채 합계를 n 으로 — 반올림 오차는 기타 쪽이 받습니다.
export function scalePair(youth: number, other: number, n: number): [number, number] {
  const sum = youth + other;
  if (n <= 0) return [0, 0];
  if (sum <= 0) return [0, n];
  const y = Math.min(n, Math.max(0, Math.round((n * youth) / sum)));
  return [y, n - y];
}

// 동기화 숫자 칸에 나눔 적용 — 총인원 n 이 나눔 당시와 같으면 그대로, 다르면 비율 유지.
export function applyAudienceSplit(
  split: RentalAudienceSplit,
  n: number,
): Pick<
  RentalAudienceSplit,
  | "participants_youth"
  | "participants_other"
  | "attendance_youth"
  | "attendance_other"
  | "youth_uses"
  | "other_uses"
> {
  const out = {} as Record<string, number>;
  for (const [y, o] of SPLIT_PAIRS) {
    const [yy, oo] =
      split.total === n && split[y] + split[o] === n
        ? [split[y], split[o]]
        : scalePair(split[y], split[o], n);
    out[y] = yy;
    out[o] = oo;
  }
  return out as ReturnType<typeof applyAudienceSplit>;
}

// 세부행 인원을 청소년 합계 youthTotal 에 맞게 나눔(최대 나머지 방식).
//   values 합계와 youthTotal 이 같으면 전부 청소년, 0 이면 전부 기타.
export function distributeYouth(values: number[], youthTotal: number): number[] {
  const sum = values.reduce((a, b) => a + b, 0);
  if (sum <= 0) return values.map(() => 0);
  const target = Math.min(sum, Math.max(0, youthTotal));
  const raw = values.map((v) => (v * target) / sum);
  const base = raw.map(Math.floor);
  let left = target - base.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    if (base[i] < values[i]) {
      base[i] += 1;
      left -= 1;
    }
  }
  return base;
}

// 저장 화면에서 — 직원이 숫자를 바꿨을 때 '나눔만 바꾼 것'(세 쌍의 합이 이전과 같고
//   횟수·일수도 같음)인지. 그렇다면 수기 수정(manual_override) 대신 나눔으로 기록합니다.
export function isAudienceSplitOnly(
  prev: Record<string, unknown>,
  next: Record<string, unknown>,
): boolean {
  const n = (v: unknown) => Number(v ?? 0) || 0;
  if (n(prev.sessions) !== n(next.sessions)) return false;
  if (n(prev.operating_days) !== n(next.operating_days)) return false;
  return SPLIT_PAIRS.every(
    ([y, o]) => n(prev[y]) + n(prev[o]) === n(next[y]) + n(next[o]),
  );
}

export function splitFromRow(
  row: Record<string, unknown>,
  total: number,
  setBy?: string,
): RentalAudienceSplit {
  const n = (v: unknown) => Math.max(0, Number(v ?? 0) || 0);
  return {
    total,
    participants_youth: n(row.participants_youth),
    participants_other: n(row.participants_other),
    attendance_youth: n(row.attendance_youth),
    attendance_other: n(row.attendance_other),
    youth_uses: n(row.youth_uses),
    other_uses: n(row.other_uses),
    set_by: setBy,
    set_at: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------
// ③ 연령 칸 규칙 — 홈페이지 API 에 연령별 인원이 생기면 사용(지금은 호출하지 않음).
//   성인·영유아(유아·아동 미취학 포함) = 기타, 그 밖(초·중·고·학교밖·대학생 등) = 청소년.
// ---------------------------------------------------------------------
export function rentalAgeAudience(ageLabel: string | null | undefined): "youth" | "other" {
  const s = clean(ageLabel).replace(/\s/g, "");
  if (!s) return "other";
  // '일반고' 등과 헷갈리지 않게 '일반'이 아니라 '일반인'만 성인으로 봅니다.
  if (/성인|일반인|어른|노인|어르신|시니어|학부모|보호자/.test(s)) return "other";
  if (/영유아|영아|유아|미취학/.test(s)) return "other";
  return "youth";
}
