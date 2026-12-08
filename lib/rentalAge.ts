// =====================================================================
// 홈페이지 대관 연령·성별 인원 (업체 API 2026-12 추가) — 순수 함수만.
//
//   rentalExport 응답 14칸: person_{구간} = 남자, person_female_{구간} = 여자.
//     구간 7개: infant(영유아)·elementary(초)·middle(중)·high(고)·ground(학교밖)·
//     college(대학생)·adult(성인). 14칸 합계 = person_total(2026-12 실측 510건 전부 일치).
//   rental_reservations 의 같은 이름 칸(integer, null = 아직 받지 않음)에 저장합니다.
//
//   청소년/기타 구분(한지형 요청 2026-12)
//     기타   = 영유아 + 성인(남녀 합)
//     청소년 = 초 + 중 + 고 + 학교밖 + 대학생(남녀 합)
//   14칸이 모두 null 이거나, 합이 0 인데 person_total > 0 이면 '연령 자료 없음'(null) —
//     사업실적은 그 예약만 예전 방식(직원이 나눈 값 → 연결 기본 구분)으로 넣습니다.
//
//   화면(클라이언트)·서버가 함께 쓰므로 DB·서버 전용 import 를 두지 않습니다.
// =====================================================================

export type RentalAgeKey =
  | "infant"
  | "elementary"
  | "middle"
  | "high"
  | "ground"
  | "college"
  | "adult";

export type RentalAudience = "youth" | "other";

export const RENTAL_AGE_GROUPS: readonly {
  key: RentalAgeKey;
  label: string;
  audience: RentalAudience;
}[] = [
  { key: "infant", label: "영유아", audience: "other" },
  { key: "elementary", label: "초등학생", audience: "youth" },
  { key: "middle", label: "중학생", audience: "youth" },
  { key: "high", label: "고등학생", audience: "youth" },
  { key: "ground", label: "학교밖", audience: "youth" },
  { key: "college", label: "대학생", audience: "youth" },
  { key: "adult", label: "성인", audience: "other" },
];

export const maleColumn = (k: RentalAgeKey) => `person_${k}` as const;
export const femaleColumn = (k: RentalAgeKey) => `person_female_${k}` as const;

// rental_reservations 의 14칸 이름(구간 순서대로 남·여).
export const RENTAL_AGE_COLUMNS: readonly string[] = RENTAL_AGE_GROUPS.flatMap(
  (g) => [maleColumn(g.key), femaleColumn(g.key)],
);

// 14칸 값 — DB·API 어느 쪽 행이든 이 이름으로 읽습니다.
export type RentalAgeFields = {
  person_total?: number | string | null;
} & { [column: string]: unknown };

// API 값 → 저장 값. 숫자가 아니면 null(빈 문자열·null·문자 포함).
//   음수는 잘못 온 값으로 보고 null, 소수는 버림.
export function rentalAgeValue(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === "string" && v.trim() === "") return null;
  if (typeof v !== "number" && typeof v !== "string") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.trunc(n);
}

// API list 원소 → 14칸 저장 값.
export function pickRentalAgeColumns(
  item: Record<string, unknown>,
): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const c of RENTAL_AGE_COLUMNS) out[c] = rentalAgeValue(item[c]);
  return out;
}

export type RentalAgeCounts = {
  youth: number;
  other: number;
  // 14칸 합계(person_total 과 다를 수 있음 — mismatch 참고).
  ageTotal: number;
  // 14칸 합계 ≠ person_total. 사업실적은 person_total 을 합계로 쓰고 비율대로 맞춥니다.
  mismatch: boolean;
};

const num = (v: unknown) => rentalAgeValue(v) ?? 0;

// 한 예약의 청소년/기타 인원. '연령 자료 없음'이면 null.
export function rentalAgeCounts(row: RentalAgeFields): RentalAgeCounts | null {
  let any = false;
  let youth = 0;
  let other = 0;
  for (const g of RENTAL_AGE_GROUPS) {
    for (const col of [maleColumn(g.key), femaleColumn(g.key)]) {
      const v = rentalAgeValue(row[col]);
      if (v == null) continue;
      any = true;
      if (g.audience === "youth") youth += v;
      else other += v;
    }
  }
  if (!any) return null;
  const ageTotal = youth + other;
  const total = num(row.person_total);
  if (ageTotal === 0 && total > 0) return null;
  return { youth, other, ageTotal, mismatch: ageTotal !== total };
}

// 사업실적용 — 합계를 person_total 에 맞춘 청소년/기타. '연령 자료 없음'이면 null.
//   14칸 합계가 person_total 과 다르면 비율대로 맞추고 반올림 오차는 기타가 받습니다.
export function rentalAgeSplit(
  row: RentalAgeFields,
): { youth: number; other: number } | null {
  const c = rentalAgeCounts(row);
  if (!c) return null;
  const total = num(row.person_total);
  if (!c.mismatch) return { youth: c.youth, other: c.other };
  if (total <= 0) return { youth: 0, other: 0 };
  const youth = Math.min(total, Math.round((total * c.youth) / c.ageTotal));
  return { youth, other: total - youth };
}

export type RentalAgeTableRow = {
  key: RentalAgeKey;
  label: string;
  audience: RentalAudience;
  male: number;
  female: number;
  total: number;
};

// 대관예약 상세의 연령·성별 표(7구간 × 남·여·계). '연령 자료 없음'이면 null.
export function rentalAgeTable(row: RentalAgeFields): RentalAgeTableRow[] | null {
  if (!rentalAgeCounts(row)) return null;
  return RENTAL_AGE_GROUPS.map((g) => {
    const male = num(row[maleColumn(g.key)]);
    const female = num(row[femaleColumn(g.key)]);
    return { ...g, male, female, total: male + female };
  });
}

// "청소년 12 · 기타 3"
export function formatAudienceCounts(c: { youth: number; other: number }): string {
  const f = (n: number) => n.toLocaleString("ko-KR");
  return `청소년 ${f(c.youth)} · 기타 ${f(c.other)}`;
}
