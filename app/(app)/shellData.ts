// =====================================================================
// (app) 껍데기가 쓰는 공용 서버 데이터 — 메뉴 권한 + 배지 숫자.
//
//   왜 따로 두는가:
//     같은 값을 레이아웃(좌측 사이드바)과 대시보드(카드) 두 곳이 씁니다.
//     각자 계산하면 한 요청에 DB 를 두 번 훑고, 나중에 한쪽만 고쳐 숫자가
//     어긋납니다. React 의 cache() 로 감싸 '요청 하나당 한 번' 만 돕니다.
//     레이아웃은 페이지에 props 를 내려줄 수 없으므로(App Router), 양쪽이
//     같은 캐시된 함수를 부르는 것이 유일하게 깨끗한 방법입니다.
//
//   ★ 메뉴 '정의'(라벨·경로·아이콘·권한조건)는 여기 없습니다 — lib/menu.ts 가
//     단일 출처입니다. 여기는 '데이터'(누구인가 · 숫자 몇 건)만 담습니다.
//
//   서버 전용 모듈("use server" 아님) — 레이아웃·서버 컴포넌트가 import 합니다.
// =====================================================================

import { cache } from "react";
import { getGoogleSession, isManagerAdmin } from "@/app/actions";
import { getMyProfile, getMyEmployeeRoles, getMyPhotoUrl } from "@/app/(app)/profile/hr/actions";
import { loadMenuFavorites } from "@/lib/menuFavorites";
import {
  getMyTrainingSummary,
  type MyTrainingSummary,
} from "@/app/(app)/profile/hr/trainingActions";
import { getMailTodoCounts } from "@/lib/mailTodo";
import { mailTodoTotal } from "@/lib/mail";
import { getTrainingsAdminSummary } from "@/app/(app)/hr/trainings/actions";
import { getPendingCertRequestCount } from "@/app/(app)/hr/certificates/actions";
import { countPendingAbsences } from "@/app/(app)/bangka/absences/actions";
import { isM0Grant } from "@/lib/authLevels";
import {
  SEAL_APPROVER_RANKS,
  countPendingSealRequests,
  resolveSealRegisterAccess,
} from "@/lib/sealRegisterServer";
import { hasPersonnelAccess, resolvePersonnelViewer } from "@/lib/personnelAccess";
import { pendingTasksFor, type PendingTask } from "@/lib/pendingTasks";
import { approvalCountTotal, loadApprovalCounts } from "@/lib/approvalCounts";
import { smsSendAllowed } from "@/lib/sms/access";
import type { MenuContext } from "@/lib/menu";

export type ShellData = {
  ctx: MenuContext;
  // 경로별 배지 숫자. undefined = "아직 못 셌다"(0건과 다릅니다 — 의무교육
  //   문구가 둘을 다르게 씁니다).
  badges: Record<string, number | undefined>;
  // 대시보드가 이어서 쓰는 값들(다시 조회하지 않게 함께 돌려줍니다).
  rank: string | null;
  authLevel: string | null;
  // 직원 줄(drivers.id)과 이름 — 즐겨찾기·사이드바 사용자 카드. 구글 master 등 직원 줄이 없으면 null.
  driverId: string | null;
  driverName: string | null;
  // 내 의무교육 요약 — 메뉴 '내 의무교육' 의 표시 조건(ctx.hasMyTrainings)과
  //   대시보드 카드 문구가 같은 값을 쓰도록 여기서 한 번만 셉니다.
  myTrainingSummary: MyTrainingSummary | null;
};

export const getShellData = cache(async (): Promise<ShellData> => {
  const [my, roles, g, managerAdmin, myTrainingSummary, isPersonnel] = await Promise.all([
    getMyProfile(),
    getMyEmployeeRoles(),
    getGoogleSession(),
    // /admin 진입 기준 — isM0 보다 좁습니다(구글 세션 + master/관장).
    //   사이드바의 '관리자 대시보드' 를 가드와 같은 조건으로 걸기 위해 함께 봅니다.
    isManagerAdmin(),
    getMyTrainingSummary(),
    // 인사 파일 열람 — 인사기록·증명서·연차 메뉴 기준(가드와 같은 판정).
    hasPersonnelAccess(),
  ]);

  const rank = my?.driver?.rank ?? null;
  const authLevel = my?.profile?.auth_level ?? null;
  const isM0 = isM0Grant({ rank, email: g?.email, authLevel });

  // 증명서 승인 대기는 M0 배지라 M0 일 때만 셉니다(기존 대시보드와 동일).
  //   직인사용대장 결재 대기는 직급(관장·부장)으로만 — 화면 권한과 같은 판정.
  const isSealApprover = !!rank && (SEAL_APPROVER_RANKS as readonly string[]).includes(rank);
  // 방과후아카데미 처리할 공결 — 문을 볼 수 있는 사람(M0 · bangka 직무)만 셉니다(가드와 같은 판정).
  const canBangka = isM0 || roles.includes("bangka");
  const myDriverId = my?.driver?.id ?? null;
  const [mailTodo, trainingAdminSummary, pendingCertCount, pendingSealCount, pendingAbsenceCount, approvalCount] =
    await Promise.all([
      // 공용 메일 '할 일' — 내게 배정·미처리 + 담당자 미지정(둘 다 최근 30일). 전체 안 읽음이 아님(lib/mail).
      getMailTodoCounts(),
      getTrainingsAdminSummary(),
      isM0 ? getPendingCertRequestCount() : Promise.resolve(0),
      isSealApprover
        ? resolveSealRegisterAccess().then(countPendingSealRequests).catch(() => undefined)
        : Promise.resolve(0),
      canBangka ? countPendingAbsences().catch(() => undefined) : Promise.resolve(0),
      // 전자결재 — 결재할·협조·안 읽은 공람·후결·최근 반려(직원 누구나).
      myDriverId ? loadApprovalCounts(myDriverId).then(approvalCountTotal).catch(() => undefined) : Promise.resolve(0),
    ]);

  return {
    ctx: {
      isM0,
      roles,
      isManagerAdmin: managerAdmin,
      isPersonnel,
      // 대시보드가 예전에 쓰던 조건 그대로 — 올해 교육이 1건 이상.
      hasMyTrainings: (myTrainingSummary?.total ?? 0) > 0,
      // 문자 발송 — /sms 가드(resolveSmsAccess)와 같은 판정.
      canSendSms: smsSendAllowed({ email: g?.email }),
      // 직급 관장 — 로그인 방식(구글·직원·PIN)과 무관(전자결재 관리 메뉴).
      isDirector: rank === "관장",
    },
    badges: {
      "/mail": mailTodoTotal(mailTodo),
      "/hr/trainings": trainingAdminSummary?.totalNotMet,
      "/hr/certificates": pendingCertCount,
      "/seal-register": pendingSealCount,
      "/bangka/absences": pendingAbsenceCount,
      "/approvals": approvalCount,
    },
    rank,
    authLevel,
    driverId: my?.driver?.id ?? null,
    driverName: my?.driver?.name ?? null,
    myTrainingSummary,
  };
});

// 내 즐겨찾기(메뉴 key) — 사이드바·폰 드로어·첫 화면이 같은 요청 안에서 부르므로 한 번만 읽습니다.
export const getMyMenuFavorites = cache(async (): Promise<string[]> => {
  try {
    const shell = await getShellData();
    return await loadMenuFavorites(shell.driverId, shell.ctx);
  } catch {
    return [];
  }
});

// 사이드바 사용자 카드 사진 — 없거나 실패하면 null(이니셜로 그림).
export const getMyPhotoForShell = cache(async (): Promise<string | null> => {
  try {
    return await getMyPhotoUrl();
  } catch {
    return null;
  }
});

// =====================================================================
// 확인할 일(lib/pendingTasks) — 지금 로그인한 사람 기준. 메인 카드·헤더 배지·관리자
//   대시보드가 같은 요청 안에서 부르므로 cache() 로 한 번만 셉니다.
//   M0 판정은 메뉴와 같은 값(getShellData), 직급·직무·인사 파일 열람은 resolvePersonnelViewer.
//   전자결재 항목은 직원 누구나, 그 밖의 항목은 대상자(M0·hr·facility 직무)만. 실패해도 화면은 그립니다(빈 목록).
// =====================================================================
export const getMyPendingTasks = cache(async (): Promise<PendingTask[]> => {
  try {
    const [shell, viewer] = await Promise.all([getShellData(), resolvePersonnelViewer()]);
    if (!viewer) return [];
    return await pendingTasksFor({
      driverId: viewer.driverId,
      name: viewer.name,
      rank: viewer.rank,
      isM0: shell.ctx.isM0,
      // 관장 — 직급 관장 또는 관리자 대시보드와 같은 판정(isManagerAdmin).
      isDirector: viewer.rank === "관장" || shell.ctx.isManagerAdmin === true,
      roles: viewer.roles,
      isPersonnel: viewer.isPersonnel,
    });
  } catch {
    return [];
  }
});
