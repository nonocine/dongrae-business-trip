// 사업실적 프로그램 관리 권한 — 서버 전용(클라이언트 import 금지).
//   대상: [프로그램 관리] 탭(?tab=registry), 분야·표시순서·대관 연결 설정과
//   그 서버 액션(app/(app)/business-results/programAdminActions·actions 의 레지스트리·대관 연결).
//   보유 = 관장·부장 등 M0(ctxIsM0) · master · employee_roles 의 'business_admin'
//   (2026-11 — 김혜지 팀장 요청으로 직무 보유자까지 넓힘).
//   ⚠️ 사업실적의 다른 관리자 판정(남의 실적 삭제 등, isManagerAdmin)은 그대로입니다.
import { getGoogleSession, getSession } from "@/app/actions";
import { ctxIsM0, resolveAuthContext } from "@/lib/authContext";
import { hasRole } from "@/lib/employeeRolesServer";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const BUSINESS_ADMIN_ROLE_KEY = "business_admin";

export async function canManageBusinessPrograms(): Promise<boolean> {
  const g = await getGoogleSession();
  if (g?.isMaster) return true;
  const s = await getSession();
  const ctx = await resolveAuthContext(
    g,
    s && s.kind === "employee" ? { name: s.name } : null,
  );
  if (!ctx) return false;
  if (ctxIsM0(ctx)) return true;
  return !!ctx.driverId && (await hasRole(ctx.driverId, BUSINESS_ADMIN_ROLE_KEY));
}

// =====================================================================
// 프로그램 조회·등록·수정 권한 (2026-12 김혜지 팀장 요청 #08)
//   보유 = 동업자씨에 로그인한 재직 직원(drivers.is_active) 누구나 + master.
//   범위 = business_programs 목록·상세 조회, 새 등록, 수정(이름·분야·담당자·
//   다른 이름·메모·정렬 순서).
//   ⚠️ 사용 중지(is_active)·합치기·분야·대관 연결·실적 연결은 그대로
//     canManageBusinessPrograms(위) 입니다. 공통 권한 함수(isM0 등)는 건드리지 않습니다.
//   ⚠️ 강사 앱(동래샘들) 등 외부 계정은 직원 세션이 아니므로 여기서 걸립니다.
// =====================================================================
export type BusinessProgramActor = {
  driverId: string | null; // master(구글)만 null 일 수 있음
  name: string;
  canManage: boolean; // canManageBusinessPrograms 결과(사용 중지 등 화면 표시용)
};

export async function resolveBusinessProgramEditor(): Promise<BusinessProgramActor | null> {
  const g = await getGoogleSession();
  const s = await getSession();
  const ctx = await resolveAuthContext(
    g,
    s && s.kind === "employee" ? { name: s.name } : null,
  );
  if (g?.isMaster)
    return {
      driverId: ctx?.driverId ?? null,
      name: ctx?.name ?? g.name,
      canManage: true,
    };
  if (!ctx?.driverId || !s || s.kind !== "employee") return null;
  const { data, error } = await supabaseAdmin
    .from("drivers")
    .select("id, name, is_active")
    .eq("id", ctx.driverId)
    .maybeSingle();
  if (error || !data) return null;
  const drv = data as { id: string; name: string | null; is_active: boolean | null };
  if (drv.is_active !== true) return null; // 퇴직·비활성 직원은 불가
  return {
    driverId: drv.id,
    name: drv.name ?? ctx.name,
    canManage: await canManageBusinessPrograms(),
  };
}
