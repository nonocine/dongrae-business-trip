// =====================================================================
// 기관방문 대장 통계 — 순수 함수(화면 통계 탭·엑셀 공용, DB 접근 없음).
//   기준(2026-12 관장 지시)
//   · 실적 = visit_status 'visited'(방문함). 인원 = 실제 인원 → 없으면 글자에서 뽑은 인원.
//   · 미확인 = 방문일이 지났는데 아직 '예정' — 따로 셉니다(실적에 넣지 않음).
//   · 시험 신청(test)·취소(cancelled)·홈페이지에서 삭제된 신청은 뺍니다.
//   · 방문률 = 방문함 ÷ (방문일이 지난 신청 중 시험·취소 제외 = 방문함 + 노쇼 + 미확인).
//   · 청소년/기타 인원 = 사업실적과 같은 기준(isYouthOrgType: 학교·대학 → 청소년).
// =====================================================================

import {
  isYouthOrgType,
  ORG_TYPES,
  PURPOSE_CATEGORIES,
  visitPersons,
  type OrgType,
  type PurposeCategory,
  type VisitStatus,
} from "@/lib/erp/institutionClassify";

export type StatsVisit = {
  id: number;
  institutionName: string;
  visitDate: string | null;
  removed: boolean;
  visitStatus: VisitStatus;
  personsAuto: number | null;
  personsActual: number | null;
  purposeCategory: PurposeCategory;
  orgType: OrgType;
  needsCheck: boolean;
};

export type MonthStat = { month: number; visits: number; persons: number; youth: number; other: number; unconfirmed: number; scheduled: number };

export type VisitYearStats = {
  year: number;
  applications: number; // 그 해 신청(시험·삭제 제외, 취소 포함)
  visited: number;
  visitedPersons: number;
  youthPersons: number; // 방문함 인원 중 청소년(학교·대학)
  otherPersons: number;
  unconfirmed: number;
  noShow: number;
  cancelled: number;
  upcoming: number; // 방문일이 아직 안 온 예정
  test: number;
  visitRate: number | null; // 0~1, 분모 0 이면 null
  months: MonthStat[]; // 1~12
  byPurpose: { key: PurposeCategory; count: number; persons: number }[];
  byOrgType: { key: OrgType; count: number; persons: number }[];
  topInstitutions: { name: string; count: number; persons: number }[];
};

const normName = (s: string) => s.replace(/\s+/g, "").replace(/[()（）·•,]/g, "");

export function visitYears(rows: Pick<StatsVisit, "visitDate">[], today: string): number[] {
  const set = new Set<number>([Number(today.slice(0, 4))]);
  for (const r of rows) if (r.visitDate) set.add(Number(r.visitDate.slice(0, 4)));
  return [...set].sort((a, b) => b - a);
}

export function computeVisitStats(all: StatsVisit[], year: number, today: string): VisitYearStats {
  const rows = all.filter((r) => !r.removed && r.visitDate && Number(r.visitDate.slice(0, 4)) === year);
  const months: MonthStat[] = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, visits: 0, persons: 0, youth: 0, other: 0, unconfirmed: 0, scheduled: 0 }));
  const purpose = new Map<PurposeCategory, { count: number; persons: number }>();
  const org = new Map<OrgType, { count: number; persons: number }>();
  const inst = new Map<string, { name: string; count: number; persons: number }>();
  let visited = 0,
    visitedPersons = 0,
    youthPersons = 0,
    otherPersons = 0,
    unconfirmed = 0,
    noShow = 0,
    cancelled = 0,
    upcoming = 0,
    test = 0;

  for (const r of rows) {
    const m = months[Number(r.visitDate!.slice(5, 7)) - 1];
    if (r.visitStatus === "test") {
      test++;
      continue;
    }
    if (r.visitStatus === "cancelled") {
      cancelled++;
      continue;
    }
    if (r.visitStatus === "no_show") {
      noShow++;
      continue;
    }
    if (r.visitStatus === "scheduled") {
      if (r.needsCheck || r.visitDate! < today) {
        unconfirmed++;
        m.unconfirmed++;
      } else {
        upcoming++;
        m.scheduled++;
      }
      continue;
    }
    // visited
    const n = visitPersons({ persons_actual: r.personsActual, persons_auto: r.personsAuto });
    visited++;
    visitedPersons += n;
    m.visits++;
    m.persons += n;
    if (isYouthOrgType(r.orgType)) {
      youthPersons += n;
      m.youth += n;
    } else {
      otherPersons += n;
      m.other += n;
    }
    const p = purpose.get(r.purposeCategory) ?? { count: 0, persons: 0 };
    p.count++;
    p.persons += n;
    purpose.set(r.purposeCategory, p);
    const o = org.get(r.orgType) ?? { count: 0, persons: 0 };
    o.count++;
    o.persons += n;
    org.set(r.orgType, o);
    const key = normName(r.institutionName);
    const i = inst.get(key) ?? { name: r.institutionName, count: 0, persons: 0 };
    i.count++;
    i.persons += n;
    inst.set(key, i);
  }

  const denom = visited + noShow + unconfirmed;
  return {
    year,
    applications: rows.length - test,
    visited,
    visitedPersons,
    youthPersons,
    otherPersons,
    unconfirmed,
    noShow,
    cancelled,
    upcoming,
    test,
    visitRate: denom > 0 ? visited / denom : null,
    months,
    byPurpose: PURPOSE_CATEGORIES.map((k) => ({ key: k, ...(purpose.get(k) ?? { count: 0, persons: 0 }) })),
    byOrgType: ORG_TYPES.map((k) => ({ key: k, ...(org.get(k) ?? { count: 0, persons: 0 }) })),
    topInstitutions: [...inst.values()].sort((a, b) => b.count - a.count || b.persons - a.persons || a.name.localeCompare(b.name, "ko")).slice(0, 10),
  };
}
