// =====================================================================
// 확인할 일(lib/pendingTasks) → 문(door) — 첫 화면 문 타일·사이드바 문 목록의 빨간 숫자.
//
//   ★ 순수 모듈(DB·세션 없음) — lib/pendingTasks 는 server-only 라 종류 이름(타입)만 가져옵니다.
//     scripts/test-menu.ts 가 이 표를 검사합니다.
//   ★ 새 종류를 lib/pendingTasks 에 추가하면 여기도 채워야 합니다(Record 라 빠지면 타입 오류).
// =====================================================================

import type { PendingTaskKind } from "@/lib/pendingTasks";
import type { MenuDoor } from "@/lib/menu";

export const PENDING_TASK_DOOR: Record<PendingTaskKind, MenuDoor> = {
  seal: "docs", // 직인 결재 대기 → 결재·문서
  leavePromotionOverdue: "people", // 연차 사용촉진 → 사람
  leavePromotionSoon: "people",
  leavePromotionPlanMissing: "people",
  institutionVisitCheck: "facility", // 기관방문 결과 확인 → 시설·안전
  instructorSeal: "business", // 강사 계약서 관장 날인 → 사업
  lectureCertificate: "business", // 강사 강의확인증 → 사업
  certificate: "people", // 증명서 발급 승인 → 사람
  employmentContractSign: "people", // 근로계약서 센터장 서명 → 사람
  salaryContractSign: "people", // 연봉계약서 센터장 서명 → 사람
  appointment: "people", // 인사발령 정정 요청 → 사람
  approvalTurn: "docs", // 전자결재 — 결재 차례·협조·공람·후결·반려 → 결재·문서
  approvalCooperate: "docs",
  approvalViewer: "docs",
  approvalPostConfirm: "docs",
  approvalRejected: "docs",
};

// 확인할 일이 이미 세고 있는 메뉴 배지 — 문 합계에서 두 번 더하지 않습니다
//   (증명서 승인 대기 = /hr/certificates 배지, 직인 결재 대기 = /seal-register 배지).
//   (전자결재 = /approvals 결재함 배지).
export const TASK_COVERED_HREFS: ReadonlySet<string> = new Set(["/hr/certificates", "/seal-register", "/approvals"]);

export type DoorTaskInput = readonly { kind: PendingTaskKind; count: number }[];

export function doorTaskCounts(tasks: DoorTaskInput): Partial<Record<MenuDoor, number>> {
  const out: Partial<Record<MenuDoor, number>> = {};
  for (const t of tasks) {
    const door = PENDING_TASK_DOOR[t.kind];
    if (!door || !(t.count > 0)) continue;
    out[door] = (out[door] ?? 0) + t.count;
  }
  return out;
}
