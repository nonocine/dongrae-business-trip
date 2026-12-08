import "server-only";

// =====================================================================
// 홈페이지 기관방문 신청 읽기 — erp_institution_visits 만 읽습니다(ERP 호출·쓰기 없음).
//   * 달력(복무 현황판 /duties·메인): 전 직원 — 기관명·시간·인원·목적만(신청자 정보 없음).
//   * 목록(시설관리 › 기관방문): facility 직무·M0 — 신청자 이름 + 가림 연락처 + 정리 칸.
//   * 상세(/institution-visits/[id]): 전 직원이 열 수 있고, 신청자 이름·연락처 칸과 정리 칸 수정은
//     facility·M0 에게만. 연락처 전체는 [보기](actions.revealInstitutionApplicantTel)로만.
//   * 기관방문 대장(2026-12): 정리 칸(visit_status·실제 인원·목적 분류·기관 유형·메모)을 함께 읽습니다.
//     정리 칸 SQL(erp_institution_visit_ledger) 적용 전이면 칸 없이 읽고 기본값(예정·자동 추정)으로 채웁니다.
//   * 표가 아직 없거나(마이그레이션 전) 읽기에 실패해도 달력은 살아 있어야 하므로
//     그쪽 함수는 빈 값으로 돌려줍니다.
// =====================================================================

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import type { CalendarDuty } from "@/lib/erp/view";
import { kstTodayYmd } from "@/lib/erp/duty";
import { personText, startTimeOf, visitName } from "@/lib/erp/institutionFormat";
import {
  guessOrgType,
  guessPurposeCategory,
  isOrgType,
  isPurposeCategory,
  isTestCandidate,
  isVisitStatus,
  needsVisitCheck,
  parsePersons,
  type OrgType,
  type PurposeCategory,
  type VisitStatus,
} from "@/lib/erp/institutionClassify";
import { canRevealApplicantTel, resolveSensitiveActor, type SensitiveActor } from "@/lib/sensitiveServer";

const TABLE = "erp_institution_visits";
const PUBLIC_COLS = "institution_visit_id, institution_name, visit_date, visit_time_text, person_count_text, purpose, registered_at, removed_at";
const LEDGER_COLS =
  "persons_auto, persons_actual, visit_status, purpose_category, org_type, reviewed_by, reviewed_at, staff_note";
// 연도별 대장 번호·마감(SQL erp_institution_visit_ledger_close) — 적용 전이면 빼고 읽습니다.
const CLOSE_COLS = "ledger_no, ledger_closed";
// 직접 등록(SQL erp_institution_visit_manual) — 적용 전이면 빼고 읽습니다(모두 홈페이지 신청으로 봄).
const MANUAL_COLS = "source, created_by";
const YEARS_TABLE = "erp_institution_visit_ledger_years";

export type InstitutionVisitPublic = {
  id: number;
  institutionName: string;
  visitDate: string | null;
  visitTime: string | null;
  persons: string | null;
  purpose: string | null;
  registeredAt: string | null;
  removed: boolean;
};

// 기관방문 대장 정리 칸.
export type InstitutionVisitLedger = {
  visitStatus: VisitStatus;
  personsAuto: number | null;
  personsActual: number | null;
  purposeCategory: PurposeCategory;
  orgType: OrgType;
  // 저장된 분류가 없어 화면에서 추정한 값인지(아직 아무도 정리하지 않음).
  categoryGuessed: boolean;
  reviewedBy: string | null;
  reviewedAt: string | null;
  staffNote: string | null;
  testCandidate: boolean; // 기관명·목적이 한두 글자 — 시험 신청 '후보'(표시만)
  needsCheck: boolean; // 지난 방문인데 아직 '예정'
  ledgerReady: boolean; // 정리 칸 SQL 적용됨(수정 가능)
  ledgerNo: string | null; // 마감 때 고정한 대장 번호
  ledgerClosed: boolean; // 그 해 대장이 마감됨(상태·인원 수정 막힘)
  closeReady: boolean; // 대장 마감 SQL 적용됨
  manual: boolean; // 직접 등록(홈페이지 신청 없이 직원이 등록, 신청번호 음수)
  createdBy: string | null;
  manualReady: boolean; // 직접 등록 SQL 적용됨
};

export type InstitutionVisitListRow = InstitutionVisitPublic &
  InstitutionVisitLedger & {
    applicantName: string | null;
    applicantTelMask: string | null;
    past: boolean;
  };

export type InstitutionVisitDetail = InstitutionVisitPublic &
  InstitutionVisitLedger & {
    // canSeeApplicant 가 false 면 둘 다 null(서버에서 아예 싣지 않음).
    canSeeApplicant: boolean;
    applicantName: string | null;
    applicantTelMask: string | null;
    hasTel: boolean;
    firstSeenAt: string | null;
  };

type Raw = Record<string, unknown>;

function toPublic(r: Raw): InstitutionVisitPublic {
  return {
    id: Number(r.institution_visit_id),
    institutionName: visitName({ institution_name: (r.institution_name as string | null) ?? null }),
    visitDate: (r.visit_date as string | null) ?? null,
    visitTime: (r.visit_time_text as string | null) ?? null,
    persons: personText(r.person_count_text as string | null),
    purpose: (r.purpose as string | null) ?? null,
    registeredAt: (r.registered_at as string | null) ?? null,
    removed: r.removed_at != null,
  };
}

const intOrNull = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Math.trunc(Number(v)));

function toLedger(r: Raw, ledgerReady: boolean, today: string, closeReady = false, manualReady = false): InstitutionVisitLedger {
  const name = (r.institution_name as string | null) ?? null;
  const purpose = (r.purpose as string | null) ?? null;
  const status: VisitStatus = isVisitStatus(r.visit_status) ? r.visit_status : "scheduled";
  const pc = isPurposeCategory(r.purpose_category) ? r.purpose_category : null;
  const ot = isOrgType(r.org_type) ? r.org_type : null;
  // 저장된 값이 없으면(과거분 저장 전·SQL 적용 전) 글자에서 바로 뽑아 보여 줍니다.
  const personsAuto = (ledgerReady ? intOrNull(r.persons_auto) : null) ?? parsePersons(r.person_count_text as string | null);
  return {
    visitStatus: status,
    personsAuto,
    personsActual: intOrNull(r.persons_actual),
    purposeCategory: pc ?? guessPurposeCategory(purpose, name),
    orgType: ot ?? guessOrgType(name, purpose),
    categoryGuessed: !pc || !ot,
    reviewedBy: (r.reviewed_by as string | null) ?? null,
    reviewedAt: (r.reviewed_at as string | null) ?? null,
    staffNote: (r.staff_note as string | null) ?? null,
    testCandidate: status !== "test" && isTestCandidate(name, purpose),
    needsCheck: needsVisitCheck(
      { visit_status: status, visit_date: (r.visit_date as string | null) ?? null, removed_at: (r.removed_at as string | null) ?? null },
      today,
    ),
    ledgerReady,
    ledgerNo: closeReady ? ((r.ledger_no as string | null) ?? null) : null,
    ledgerClosed: closeReady && r.ledger_closed === true,
    closeReady,
    manual: r.source === "manual" || Number(r.institution_visit_id) < 0,
    createdBy: (r.created_by as string | null) ?? null,
    manualReady,
  };
}

// SQL 적용 전이면(42703 = 없는 칸) 칸을 줄여 다시 읽습니다 — 직접 등록 칸 → 마감 칸 → 정리 칸 순.
type Ready = { ledgerReady: boolean; closeReady: boolean; manualReady: boolean };
const TIERS: { extra: string; ready: Ready }[] = [
  { extra: `, ${LEDGER_COLS}, ${CLOSE_COLS}, ${MANUAL_COLS}`, ready: { ledgerReady: true, closeReady: true, manualReady: true } },
  { extra: `, ${LEDGER_COLS}, ${CLOSE_COLS}`, ready: { ledgerReady: true, closeReady: true, manualReady: false } },
  { extra: `, ${LEDGER_COLS}`, ready: { ledgerReady: true, closeReady: false, manualReady: false } },
  { extra: "", ready: { ledgerReady: false, closeReady: false, manualReady: false } },
];
async function selectWithLedger<T>(
  run: (cols: string) => PromiseLike<{ data: T | null; error: { code?: string; message: string } | null }>,
  baseCols: string,
): Promise<{ data: T | null; error: { code?: string; message: string } | null } & Ready> {
  let last: { data: T | null; error: { code?: string; message: string } | null } = { data: null, error: null };
  for (const t of TIERS) {
    last = await run(`${baseCols}${t.extra}`);
    if (last.error?.code !== "42703") return { ...last, ...t.ready };
  }
  return { ...last, ...TIERS[TIERS.length - 1].ready };
}

// 신청자 정보(이름·연락처)·정리 칸 수정 — 시설관리(facility) 직무·M0.
export async function resolveVisitApplicantViewer(): Promise<SensitiveActor | null> {
  const a = await resolveSensitiveActor();
  return canRevealApplicantTel(a) ? a : null;
}

// 달력 칩 — 기간 안 방문일, 홈페이지에서 삭제된 것 제외.
export async function institutionCalendarItems(start: string, end: string): Promise<CalendarDuty[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from(TABLE)
      .select(PUBLIC_COLS)
      .is("removed_at", null)
      .gte("visit_date", start)
      .lte("visit_date", end)
      .order("visit_date", { ascending: true })
      .limit(500);
    if (error) return [];
    return ((data ?? []) as Raw[]).map((r) => {
      const v = toPublic(r);
      const t = startTimeOf(v.visitTime);
      return {
        // 복무 칩 id 와 겹치지 않게 음수로 — 직접 등록(음수 번호)은 더 먼 음수 대역.
        id: v.id > 0 ? -v.id : -1_000_000_000 + v.id,
        people: [],
        type: "기관방문",
        color: "visit",
        start: v.visitDate!,
        end: v.visitDate!,
        time: v.visitTime ?? "",
        location: null,
        inProgress: false,
        visit: {
          href: `/institution-visits/${v.id}`,
          label: `🏢 ${v.institutionName}${t ? ` ${t}` : ""}`,
          name: v.institutionName,
          persons: v.persons,
          purpose: v.purpose,
        },
      } satisfies CalendarDuty;
    });
  } catch {
    return [];
  }
}

// 목록(시설관리) — 다가오는 방문(가까운 순) → 지난 방문(최근 순). 호출부가 권한 확인.
export async function listInstitutionVisits(): Promise<InstitutionVisitListRow[]> {
  const rowsRaw: Raw[] = [];
  let ledgerReady = true;
  let closeReady = true;
  let manualReady = true;
  for (let from = 0; ; from += 1000) {
    const r = await selectWithLedger<Raw[]>(
      (cols) =>
        supabaseAdmin
          .from(TABLE)
          .select(cols)
          .order("visit_date", { ascending: false, nullsFirst: false })
          .order("institution_visit_id", { ascending: false })
          .range(from, from + 999) as unknown as PromiseLike<{ data: Raw[] | null; error: { code?: string; message: string } | null }>,
      `${PUBLIC_COLS}, applicant_name, applicant_tel_mask`,
    );
    if (r.error) throw new Error(`기관방문 신청을 불러오지 못했습니다: ${r.error.message}`);
    ledgerReady = r.ledgerReady;
    closeReady = r.closeReady;
    manualReady = r.manualReady;
    rowsRaw.push(...(r.data ?? []));
    if (!r.data || r.data.length < 1000) break;
  }
  const today = kstTodayYmd();
  const rows = rowsRaw.map((r) => {
    const v = toPublic(r);
    return {
      ...v,
      ...toLedger(r, ledgerReady, today, closeReady, manualReady),
      applicantName: (r.applicant_name as string | null) ?? null,
      applicantTelMask: (r.applicant_tel_mask as string | null) ?? null,
      past: !!v.visitDate && v.visitDate < today,
    };
  });
  const upcoming = rows.filter((r) => !r.past).sort((a, b) => (a.visitDate ?? "9999").localeCompare(b.visitDate ?? "9999") || a.id - b.id);
  const past = rows.filter((r) => r.past); // 이미 최근 순
  return [...upcoming, ...past];
}

// 상세 — 전 직원. 신청자 정보는 권한자에게만 싣습니다.
export async function getInstitutionVisit(id: number): Promise<InstitutionVisitDetail | null> {
  if (!Number.isFinite(id) || id === 0) return null;
  const viewer = await resolveVisitApplicantViewer();
  const r0 = await selectWithLedger<Raw>(
    (cols) =>
      supabaseAdmin.from(TABLE).select(cols).eq("institution_visit_id", id).maybeSingle() as unknown as PromiseLike<{
        data: Raw | null;
        error: { code?: string; message: string } | null;
      }>,
    `${PUBLIC_COLS}, applicant_name, applicant_tel_mask, applicant_tel_enc, first_seen_at`,
  );
  if (r0.error || !r0.data) return null;
  const r = r0.data;
  const can = !!viewer;
  return {
    ...toPublic(r),
    ...toLedger(r, r0.ledgerReady, kstTodayYmd(), r0.closeReady, r0.manualReady),
    canSeeApplicant: can,
    applicantName: can ? ((r.applicant_name as string | null) ?? null) : null,
    applicantTelMask: can ? ((r.applicant_tel_mask as string | null) ?? null) : null,
    hasTel: can && typeof r.applicant_tel_enc === "string" && r.applicant_tel_enc.length > 0,
    firstSeenAt: (r.first_seen_at as string | null) ?? null,
  };
}

// 연도별 대장 마감 상태 — 표가 없으면(SQL 적용 전) ready=false·빈 목록.
export type LedgerYearState = {
  year: number;
  closed: boolean;
  closedAt: string | null;
  closedBy: string | null;
  closedCount: number | null;
  reopenedAt: string | null;
  reopenedBy: string | null;
  reopenReason: string | null;
};

export async function ledgerYearStates(): Promise<{ ready: boolean; years: Map<number, LedgerYearState> }> {
  const years = new Map<number, LedgerYearState>();
  try {
    const { data, error } = await supabaseAdmin
      .from(YEARS_TABLE)
      .select("year, closed, closed_at, closed_by, closed_count, reopened_at, reopened_by, reopen_reason");
    if (error) return { ready: false, years };
    for (const r of (data ?? []) as Raw[]) {
      const y = Number(r.year);
      years.set(y, {
        year: y,
        closed: r.closed === true,
        closedAt: (r.closed_at as string | null) ?? null,
        closedBy: (r.closed_by as string | null) ?? null,
        closedCount: intOrNull(r.closed_count),
        reopenedAt: (r.reopened_at as string | null) ?? null,
        reopenedBy: (r.reopened_by as string | null) ?? null,
        reopenReason: (r.reopen_reason as string | null) ?? null,
      });
    }
    return { ready: true, years };
  } catch {
    return { ready: false, years };
  }
}

// '확인 필요'(지난 방문인데 아직 예정) — 확인할 일·목록 배지. 실패·SQL 적용 전이면 빈 목록.
export async function visitsNeedingCheck(): Promise<{ id: number; name: string; visitDate: string }[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from(TABLE)
      .select("institution_visit_id, institution_name, visit_date")
      .is("removed_at", null)
      .eq("visit_status", "scheduled")
      .lt("visit_date", kstTodayYmd())
      .order("visit_date", { ascending: true })
      .limit(500);
    if (error) return [];
    return ((data ?? []) as Raw[]).map((r) => ({
      id: Number(r.institution_visit_id),
      name: visitName({ institution_name: (r.institution_name as string | null) ?? null }),
      visitDate: String(r.visit_date),
    }));
  } catch {
    return [];
  }
}

// 대관 자료 '기관 방문 (방문, 회의, 협약 등)' 예약일 — 통계 탭의 대조(읽기만).
export async function rentalVisitDates(year: number): Promise<{ date: string; rooms: number; persons: number }[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from("rental_reservations")
      .select("reservation_date, person_total, program_name")
      .is("removed_at", null)
      .eq("status", "Y")
      .ilike("program_name", "기관%방문%")
      .gte("reservation_date", `${year}-01-01`)
      .lte("reservation_date", `${year}-12-31`)
      .limit(2000);
    if (error) return [];
    const byDate = new Map<string, { rooms: number; persons: number }>();
    for (const r of (data ?? []) as Raw[]) {
      const d = String(r.reservation_date);
      const cur = byDate.get(d) ?? { rooms: 0, persons: 0 };
      cur.rooms += 1;
      // 한 방문이 여러 공간을 잡으면 공간마다 같은 인원이 적혀 있어 큰 값만 봅니다.
      cur.persons = Math.max(cur.persons, Number(r.person_total) || 0);
      byDate.set(d, cur);
    }
    return [...byDate.entries()].map(([date, v]) => ({ date, ...v })).sort((a, b) => a.date.localeCompare(b.date));
  } catch {
    return [];
  }
}
