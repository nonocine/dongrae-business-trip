import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  RENTAL_TABLE,
  rentalMonthRange,
  isConfirmed,
  isCancelled,
  type RentalRow,
  type RentalSummary,
  type RentalTypeFilter,
  ONNA_SPACE_PREFIX,
} from "@/lib/rental";
import { RENTAL_AGE_COLUMNS } from "@/lib/rentalAge";
import { fetchPage, type PageResult, type PageSize } from "@/lib/paging";

// =====================================================================
// 대관예약 조회 — 화면(hr/facility/rentals/actions.loadRentalPage)과 MCP 가
//   같은 쿼리·같은 집계 규칙을 씁니다. 권한 확인은 호출부 책임입니다.
//   ⚠️ 행에는 신청자명(applicant, 개인정보)이 있습니다. MCP 는 summarizeRentals
//     결과(건수·인원)만 내보냅니다.
// =====================================================================

// PostgREST 한 번 응답의 행 상한. ★ 이 프로젝트 Supabase 는 1,000 행에서
//   자릅니다(실측). .range(0, 9999) 로도 안 늘어납니다 — 서버쪽 max-rows 라
//   클라이언트에서 못 올립니다.
//   ★ 그냥 select 하면 8월(2,511건)이 1,000건으로 조용히 잘려, 화면 건수가
//     홈페이지와 다른데 아무 오류도 안 납니다. 반드시 아래처럼 페이지를
//     돌며 다 받아야 합니다(lib/backupEngine.ts 와 같은 방식).
const FETCH_PAGE = 1000;

// 연령·성별 14칸(lib/rentalAge)도 함께 — 목록의 '청소년 n · 기타 n'·상세 표에 씁니다.
const COLUMNS =
  "reservation_no, reservation_type, reservation_date, start_time, end_time, space_name, room_name, purpose, program_name, applicant, team_name, person_total, person_disabled, status, status_name, reg_date, synced_at, " +
  RENTAL_AGE_COLUMNS.join(", ");

// 월(+구분) 조건의 행을 1,000건씩 나눠 전부 받습니다.
//   정렬을 고정하지 않으면 페이지 경계에서 행이 새거나 겹치므로
//   (날짜 → 시작시각 → 예약번호)로 완전 결정적 순서를 만듭니다.
export async function fetchAllRentalsInMonth(
  month: string,
  type: RentalTypeFilter,
  // 요약만 필요할 때는 집계에 쓰는 칸만(2026-12 — 대관 화면 요약). 기본은 화면 목록 칸 전부.
  columns: string = COLUMNS
): Promise<RentalRow[]> {
  const range = rentalMonthRange(month);
  const out: RentalRow[] = [];

  for (let from = 0; ; from += FETCH_PAGE) {
    let q = supabaseAdmin
      .from(RENTAL_TABLE)
      .select(columns)
      // 홈페이지에서 삭제된 예약(lib/rentalSync 가 표시)은 화면·MCP 어디서도 안 셉니다.
      .is("removed_at", null)
      .order("reservation_date", { ascending: true })
      .order("start_time", { ascending: true, nullsFirst: true })
      .order("reservation_no", { ascending: true })
      .range(from, from + FETCH_PAGE - 1);

    if (range) {
      q = q
        .gte("reservation_date", range.start)
        .lt("reservation_date", range.end);
    }
    if (type !== "all") q = q.eq("reservation_type", type);

    const { data, error } = await q;
    // 조회 실패는 삼키지 않고 그대로 올립니다 — 빈 화면 대신 오류를 보여야
    //   "예약이 없는 것" 과 "못 불러온 것" 을 구분할 수 있습니다.
    if (error) throw new Error(error.message);

    const page = (data ?? []) as unknown as RentalRow[];
    out.push(...page);
    if (page.length < FETCH_PAGE) break;
  }

  return out;
}

// 요약은 "확정(Y)" 기준입니다 — 신청 중·취소는 실제 이용이 아니므로 건수·
//   인원 합계에 넣지 않고, 몇 건인지만 따로 보여줍니다.
export function summarizeRentals(rows: RentalRow[]): RentalSummary {
  let confirmed = 0;
  let personTotal = 0;
  let personDisabled = 0;
  let pending = 0;
  let cancelled = 0;

  for (const r of rows) {
    if (isConfirmed(r)) {
      confirmed += 1;
      personTotal += Number(r.person_total) || 0;
      personDisabled += Number(r.person_disabled) || 0;
    } else if (isCancelled(r)) {
      cancelled += 1;
    } else {
      pending += 1;
    }
  }

  return { confirmed, personTotal, personDisabled, pending, cancelled };
}

// 요약(건수·인원·시설 구분)에 쓰는 칸만 — 월 전체를 읽어도 가볍게.
export const RENTAL_SUMMARY_COLUMNS = "reservation_no, space_name, status, person_total, person_disabled";

// 화면 목록 한 페이지 — 2026-12 Pager. 월·구분·시설·상태를 DB 조건으로 걸고 그 페이지만 읽습니다.
//   시설은 lib/rental rentalFacility 와 같은 규칙(공간 이름이 "온나"로 시작하면 온나).
//   상태 '확정만'은 isConfirmed 와 같은 status = 'Y'(DB 값이 Y·C·N 으로 정리돼 있음).
//   정렬은 예전 목록 그대로(날짜 → 시작시각 → 예약번호).
export async function fetchRentalListPage(
  params: {
    month: string;
    type: RentalTypeFilter;
    facility: "all" | "center" | "onna";
    confirmedOnly: boolean;
  },
  pageParams: { page: number; size: PageSize }
): Promise<PageResult<RentalRow>> {
  const range = rentalMonthRange(params.month);
  return fetchPage<RentalRow>(pageParams, (from, to) => {
    let q = supabaseAdmin
      .from(RENTAL_TABLE)
      .select(COLUMNS, { count: "exact" })
      .is("removed_at", null);
    if (range) q = q.gte("reservation_date", range.start).lt("reservation_date", range.end);
    if (params.type !== "all") q = q.eq("reservation_type", params.type);
    if (params.facility === "onna") q = q.like("space_name", `${ONNA_SPACE_PREFIX}%`);
    else if (params.facility === "center")
      q = q.or(`space_name.is.null,space_name.not.like.${ONNA_SPACE_PREFIX}*`);
    if (params.confirmedOnly) q = q.eq("status", "Y");
    return q
      .order("reservation_date", { ascending: true })
      .order("start_time", { ascending: true, nullsFirst: true })
      .order("reservation_no", { ascending: true })
      .range(from, to) as unknown as PromiseLike<{
      data: RentalRow[] | null;
      count: number | null;
      error: { message: string; code?: string } | null;
    }>;
  });
}
