"use server";

import { revalidatePath } from "next/cache";
import { requireFacilityAccess } from "@/lib/facilityAccess";
import { runRentalSync, readRentalLastSyncAt } from "@/lib/rentalSync";
import {
  rentalFacility,
  type RentalPageData,
  type RentalRow,
  type RentalSummaryBreakdown,
  type RentalTypeFilter,
  type RentalStatusFilter,
  type RentalFacilityFilter,
} from "@/lib/rental";
import {
  RENTAL_SUMMARY_COLUMNS,
  fetchAllRentalsInMonth,
  fetchRentalListPage,
  summarizeRentals,
} from "@/lib/rentalData";
import type { PageSize } from "@/lib/paging";
import {
  formatRentalSyncSummary,
  syncRentalToBusinessResults,
} from "@/lib/businessRentalSync";

// =====================================================================
// 시설관리 > 대관예약 — /hr/facility/rentals
//   * rental_reservations 는 홈페이지(onnainna.kr)가 원본입니다.
//     ⚠️ 이 모듈은 SELECT 전용입니다. INSERT/UPDATE/DELETE 를 추가하지
//       마세요 — 예약 작성·수정·취소는 홈페이지에서만 합니다. 유일한 쓰기는
//       lib/rentalSync.ts 의 동기화(복제)이고, 아래 [지금 동기화] 버튼은
//       그 복제를 수동 실행할 뿐 예약 자체를 건드리지 않습니다.
//   * RLS on · anon 차단 → 전부 service_role(supabaseAdmin) 경유.
//     이 게이트가 유일한 방어선이라 export 된 모든 액션이 진입 시
//     requireFacilityAccess() 로 권한을 재검증합니다(운행기록과 동일).
//   * applicant(신청자명)는 개인정보입니다. 화면 표시까지만 하고, 엑셀
//     내보내기 등 반출 경로는 이번에 만들지 않았습니다 — 필요해지면 별건으로
//     검토하세요(반출은 표시와 위험도가 다릅니다).
// =====================================================================

// 월 단위 전량 조회(1,000행 페이지 루프)와 확정 기준 요약은 lib/rentalData
//   단일 출처입니다(MCP 와 공유).

// 화면 한 번에 필요한 것(요약·목록·마지막 동기화 시각)을 함께 냅니다.
//   ★ 요약은 상태 필터와 무관하게 "그 달 전체" 로 계산합니다. '확정만' 을
//     보고 있어도 신청 중·취소가 몇 건인지는 알아야 하고, 필터를 바꿀 때마다
//     합계가 흔들리면 숫자를 믿을 수 없게 됩니다.
//   ★ 시설(센터/온나)은 space_name 에서 파생되는 값이라 DB 조건으로 걸 수
//     없습니다 — 월+구분으로 받아온 뒤 JS 에서 나눕니다. 요약은 선택한 시설
//     기준(selected)이고, 센터/온나 소계도 함께 내어 '전체' 탭에서 병기합니다.
export async function loadRentalPage(params: {
  month: string;
  facility: RentalFacilityFilter;
  type: RentalTypeFilter;
  status: RentalStatusFilter;
  page: number;
  size: PageSize;
}): Promise<RentalPageData> {
  await requireFacilityAccess();

  // 2026-12 — 목록은 그 페이지만(DB 조건: 월·구분·시설·확정), 요약은 그대로 그 달 전체
  //   (집계 칸만 읽어 가볍게). 두 조회를 함께 돌립니다.
  const [all, list, lastSyncAt] = await Promise.all([
    fetchAllRentalsInMonth(params.month, params.type, RENTAL_SUMMARY_COLUMNS),
    fetchRentalListPage(
      {
        month: params.month,
        type: params.type,
        facility: params.facility,
        confirmedOnly: params.status === "confirmed",
      },
      { page: params.page, size: params.size }
    ),
    readRentalLastSyncAt(),
  ]);

  // 요약 — 시설별로 한 번 갈라 세 개. '전체' 탭의 selected 는 센터+온나 합이라 all 로.
  const centerRows: RentalRow[] = [];
  const onnaRows: RentalRow[] = [];
  for (const r of all) {
    (rentalFacility(r) === "onna" ? onnaRows : centerRows).push(r);
  }
  const inFacility =
    params.facility === "center"
      ? centerRows
      : params.facility === "onna"
        ? onnaRows
        : all;

  const summary: RentalSummaryBreakdown = {
    selected: summarizeRentals(inFacility),
    center: summarizeRentals(centerRows),
    onna: summarizeRentals(onnaRows),
  };

  return {
    rows: list.rows,
    summary,
    filtered: list.total,
    page: list.page,
    size: list.size,
    lastSyncAt,
  };
}

// [지금 동기화] — Cron 과 같은 동기화 코어를 수동 실행합니다.
//   읽기 전용 데이터의 재복제라 M0 전용으로 두지 않았습니다(시설 담당도 실행
//   가능). 예약을 바꾸는 동작이 아니므로 되돌릴 것도 없습니다.
//   중복 클릭은 화면 버튼의 pending 비활성으로 막고, 겹쳐 실행돼도 upsert 라
//   결과는 같습니다(멱등).
export async function syncRentalsNow(): Promise<
  | {
      ok: true;
      upserted: number;
      byType: Record<string, number>;
      incomplete: string[];
      message?: string;
    }
  | { ok: false; message: string }
> {
  try {
    await requireFacilityAccess();
    const summary = await runRentalSync();
    if (!summary.ok) {
      return {
        ok: false,
        message: summary.message ?? "대관예약을 가져오지 못했습니다.",
      };
    }
    // 홈페이지에서 삭제(또는 복구)된 예약이 있던 달은 사업실적 자동 행도 바로
    //   다시 계산합니다 — 표시는 이번 한 번만 일어나므로, 여기서 넘기면 Cron 은
    //   그 달(이번 달·지난달이 아니면)을 다시 보지 않습니다. 실패해도 동기화
    //   결과는 그대로 돌려줍니다(로그만).
    for (const ym of summary.changedMonths) {
      const [year, month] = ym.split("-").map(Number);
      try {
        const r = await syncRentalToBusinessResults({ year, month });
        console.log(`[대관 지금 동기화 → 사업실적] ${formatRentalSyncSummary(r)}`);
      } catch (e) {
        console.error(
          `[대관 지금 동기화 → 사업실적] ${ym} 실패:`,
          e instanceof Error ? e.message : e,
        );
      }
    }
    revalidatePath("/hr/facility/rentals");
    if (summary.changedMonths.length > 0) revalidatePath("/business-results");
    return {
      ok: true,
      upserted: summary.upserted,
      byType: summary.byType,
      incomplete: summary.incomplete,
      message: summary.message,
    };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "동기화 중 오류가 발생했습니다.",
    };
  }
}
