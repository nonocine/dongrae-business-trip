"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getSession, getGoogleSession } from "@/app/actions";
import {
  HR_ADMIN_RANKS,
  normalizeEmployeeProfile,
  EMPLOYEE_PROFILE_COLUMNS,
  parseEducationInput,
  parseFamilyInput,
  parseLicenseInput,
  parseCareerInput,
  parseTrainingInput,
  parseAppointmentInput,
  normalizeAppointmentList,
  signHrDocument,
  type Driver,
  type EmployeeRank,
  type EmployeeProfile,
  type EmploymentContract,
  type CertificateIssued,
} from "@/lib/supabase";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  RECRUITMENT_DOC_SLOTS,
  buildRequiredDocuments,
  requiredMapFromDocuments,
  type RecruitmentDocItem,
} from "@/lib/recruitmentDocs";
import { type EmployeeDocFiles } from "@/lib/employeeDocs";
import {
  deleteEmployeeDocFile,
  employeeDocFileUrl,
  listEmployeeDocFiles,
  uploadEmployeeDocFile,
} from "@/lib/employeeDocsServer";
import { AUTH_LEVELS, isM0Grant } from "@/lib/authLevels";
import { hashPassword, isHashed } from "@/lib/password";
import { isEmployeeRoleKey } from "@/lib/employeeRoles";
import { listRolesForDriver } from "@/lib/employeeRolesServer";
import { resolvePersonnelViewer } from "@/lib/personnelAccess";
import { PERSONNEL_ROLE_KEY } from "@/lib/personnel";
import { mergeAdminAppointments } from "@/lib/appointments";
import { withAppointmentIds } from "@/lib/appointmentsServer";
import {
  canRevealRrn,
  logSensitiveAccess,
  normalizeRrnPurpose,
  readEmployeeRrnFull,
  residentNumberPatch,
  resolveSensitiveActor,
} from "@/lib/sensitiveServer";

// =====================================================================
// HR 영역 접근 게이트
//
//   ★ 2026-09 개편 — 직급이 아니라 '직무·권한등급' 으로 엽니다.
//     예전에는 drivers.rank ∈ (관장·부장) 또는 Google master 만 통과했습니다.
//     그래서 (1) hr·recruitment 직무를 받은 팀원이 대시보드 카드를 눌러도
//     홈으로 튕겼고, (2) rank=팀원 + auth_level='M0' 인 직원도 튕겼습니다
//     (권한등급 모듈의 취지가 여기서만 안 먹었습니다).
//     '부장이 인사를 본다' 는 조직 전제에 묶여 있어 위임도, 다른 기관 적용도
//     불가능했습니다.
//
//   통과 조건 — 영역별:
//     · 인사(records) 영역 = 인사 파일 열람(personnel) 보유자만 — 관장·부장·master
//       자동 + 관장이 지정한 사람(lib/personnel.ts). ★ 2026-10 관장 결정: hr 직무·
//       권한등급 M0 만으로는 다른 직원 인사기록을 볼 수 없습니다.
//     · 채용(recruitment) 영역 = isM0Grant(관장·부장·master·auth_level M0) 또는 채용 직무
//
//   ★ 영역(scope)을 나눈 이유: 두 직무는 하는 일이 다릅니다. 채용 담당자에게
//     전 직원 인사기록카드를 열어 줄 이유가 없고, 인사 담당자에게 지원자
//     전형 화면을 열어 줄 이유도 없습니다. 판단이 갈리는 곳은 넓게 열지 않고
//     좁은 쪽을 택했습니다.
//
//   ★★ isM0 를 반드시 함께 돌려줍니다.
//     권한등급 변경·직무 변경·재직상태 변경·직원 전환처럼 '권한을 만드는'
//     동작은 M0 전용입니다. 예전에는 requireHrAdmin 통과자가 곧 M0 라
//     isM0Grant({ rank: me.rank }) 검사가 사실상 항상 참인 형식적 검사였는데,
//     문을 넓히면 그 전제가 깨져 hr 직무 팀원이 자기 auth_level 을 M0 로
//     올릴 수 있게 됩니다. 그래서 반환에서 rank 를 아예 빼고 isM0 로 바꿔
//     기존 호출부가 컴파일 에러로 드러나게 했습니다.
//
//   name 은 감사/작성자(reviewer_name·created_by) 식별에 쓰입니다.
//   공유비번(ADMIN_PASSWORD) 경로는 제거되었습니다.
// =====================================================================

// /hr 안에서 갈리는 영역. 탭과 1:1 은 아닙니다(계약서·증명서 탭은 인사에 속함).
// recordsView — 직원 인사기록카드 '열람'만(2026-11: hr 직무 보유자). 목록·카드 조회만 열고,
//   저장·삭제·첨부 다운로드·사진·발령 처리 등은 여전히 "records"(인사 파일 열람 보유자)만.
export type HrScope = "records" | "recordsView" | "recruitment";

export type HrAccess = {
  name: string;
  isM0: boolean;
  scopes: HrScope[];
};

// 직무 → 열어 줄 영역. (인사 영역은 직무가 아니라 personnel 판정 — 아래)
// ★ 2026-12 관장 결정: 채용 영역(recruitment)은 M0 만 — recruitment 직무로는 더 이상 열리지 않습니다.
//   (메뉴 lib/menu.ts recruitment-manage·검색·첫 화면 배너와 같은 기준. 배정된 면접 심사위원은
//    app/recruitment/[slug]/interview 가 judge 배정으로 따로 통과시킵니다.)
//   직무 → 영역 매핑이 다시 생기면 여기에 넣습니다.
const HR_SCOPE_BY_ROLE: Record<string, HrScope> = {};

// 접근 컨텍스트 — 권한이 없으면 null.
async function resolveHrAccess(): Promise<HrAccess | null> {
  let name = "";
  let rank: string | null = null;
  let email: string | null = null;
  let driverId: string | null = null;

  const g = await getGoogleSession();
  if (g) {
    email = g.email;
    name = g.driverName ?? g.name;
    rank = g.rank ?? null;
    driverId = g.driverId ?? null;
  } else {
    const session = await getSession();
    if (!session || session.kind !== "employee") return null;
    name = session.name;
    const { data, error } = await supabaseAdmin
      .from("drivers")
      .select("id, rank")
      .eq("name", session.name)
      .eq("is_active", true)
      .maybeSingle();
    if (error || !data) return null;
    driverId = String((data as { id: unknown }).id ?? "") || null;
    rank = (data as { rank?: string | null }).rank ?? null;
  }

  // 권한등급(auth_level)은 employee_profiles 에 있습니다. Google 세션 쿠키에는
  //   rank 만 들어 있어 여기서 따로 읽습니다.
  let authLevel: string | null = null;
  if (driverId) {
    const { data: prof } = await supabaseAdmin
      .from("employee_profiles")
      .select("auth_level")
      .eq("driver_id", driverId)
      .maybeSingle();
    authLevel =
      (prof as { auth_level?: string | null } | null)?.auth_level ?? null;
  }

  const isM0 = isM0Grant({ rank, email, authLevel });
  const personnel = !!(await resolvePersonnelViewer())?.isPersonnel;
  if (isM0) {
    if (personnel) return { name, isM0: true, scopes: ["records", "recruitment"] };
    // 인사 파일 열람이 없는 M0 라도 hr 직무가 있으면 카드 열람만.
    const m0Roles = driverId ? await listRolesForDriver(driverId) : [];
    return { name, isM0: true, scopes: m0Roles.includes("hr") ? ["recordsView", "recruitment"] : ["recruitment"] };
  }

  // --- 직무로 여는 경로 ---
  //   퇴사자는 직무 행이 남아 있어도 들어오지 못하게 재직 여부를 확인합니다.
  //   (비번 로그인 경로는 위에서 이미 is_active 로 걸렀고, 여기는 Google 경로
  //    때문에 필요합니다.)
  if (!driverId) return null;
  const { data: drv } = await supabaseAdmin
    .from("drivers")
    .select("is_active")
    .eq("id", driverId)
    .maybeSingle();
  if ((drv as { is_active?: unknown } | null)?.is_active === false) return null;

  const roles = await listRolesForDriver(driverId);
  const scopes = [
    ...new Set([
      ...(personnel ? (["records"] as HrScope[]) : []),
      // hr 직무 — 인사 파일 열람이 없으면 카드 '열람'만(recordsView).
      ...(!personnel && roles.includes("hr") ? (["recordsView"] as HrScope[]) : []),
      ...roles
        .map((r) => HR_SCOPE_BY_ROLE[r])
        .filter((s): s is HrScope => s !== undefined),
    ]),
  ];
  if (scopes.length === 0) return null;
  return { name, isM0: false, scopes };
}

// 페이지·액션 공용 게이트 — 미통과면 "/" 로 redirect.
//   scope 를 주면 그 영역까지 확인합니다(인사 담당자가 채용 액션을 부르는 등).
// 화면 분기용 — 해당 영역 접근 가능 여부만(redirect·throw 없음).
//   예: 면접 채점 화면의 [채용 관리로] 버튼을 들어갈 수 있는 사람에게만 보이기.
//   실제 차단은 그 화면의 requireHrAdmin(scope) 가 합니다.
export async function hasHrScope(scope: HrScope): Promise<boolean> {
  const ctx = await resolveHrAccess();
  return !!ctx && ctx.scopes.includes(scope);
}

export async function requireHrAdmin(scope?: HrScope): Promise<HrAccess> {
  const ctx = await resolveHrAccess();
  if (!ctx) redirect("/");
  if (scope && !ctx.scopes.includes(scope)) redirect("/");
  return ctx;
}

// 인사기록카드 삭제 권한 — master/관장·부장만 통과.
//   * requireHrAdmin 과 달리 redirect 가 아니라 throw 합니다
//     (클라이언트에서 에러 메시지를 표시할 수 있도록).
//   * 공유비번 경로 제거. master 는 employee_profiles 매핑이 없어도 관장으로 통과.
async function requireHrManagerOrAdmin(): Promise<void> {
  // 1) Google Workspace — master 또는 rank ∈ (관장·부장).
  const g = await getGoogleSession();
  if (g) {
    if (
      g.isMaster ||
      (g.rank && (HR_ADMIN_RANKS as readonly string[]).includes(g.rank))
    ) {
      return;
    }
    throw new Error(
      "삭제 권한이 없습니다. 관리자 또는 관장·부장만 삭제할 수 있습니다."
    );
  }

  // 2) 직원 비번 로그인 + 관장·부장 rank.
  const session = await getSession();
  if (!session || session.kind !== "employee") {
    throw new Error("삭제 권한이 없습니다.");
  }
  const { data } = await supabaseAdmin
    .from("drivers")
    .select("rank")
    .eq("name", session.name)
    .eq("is_active", true)
    .maybeSingle();
  const rank = (data?.rank as string | null) ?? "";
  if (!(HR_ADMIN_RANKS as readonly string[]).includes(rank)) {
    throw new Error(
      "삭제 권한이 없습니다. 관리자 또는 관장·부장만 삭제할 수 있습니다."
    );
  }
}

// =====================================================================
// 인사기록카드 (employee_profiles)
// =====================================================================

// 직원 카드 열람 — 인사 파일 열람(records) 또는 hr 직무의 열람 전용(recordsView).
//   목록·카드 조회 두 함수에만 씁니다. 그 밖의 인사기록 액션은 requireHrAdmin("records") 그대로.
async function requireHrRecordsView(): Promise<HrAccess> {
  const ctx = await resolveHrAccess();
  if (!ctx || !(ctx.scopes.includes("records") || ctx.scopes.includes("recordsView"))) redirect("/");
  return ctx;
}

// 인사기록카드 입력 대상 후보 — drivers 전체(활성/비활성).
export async function listDriversForHrProfile(): Promise<Driver[]> {
  await requireHrRecordsView();
  const { data, error } = await supabaseAdmin
    .from("drivers")
    .select("id,name,rank,is_active,created_at")
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({
    id: String((row as { id: unknown }).id ?? ""),
    name: String((row as { name: unknown }).name ?? ""),
    rank: ((row as { rank: unknown }).rank as EmployeeRank | null) ?? null,
    // 비밀번호는 인사 UI에 불필요 — 클라이언트로 내려보내지 않습니다.
    has_password: false,
    is_active: (row as { is_active: unknown }).is_active !== false,
    created_at: String((row as { created_at: unknown }).created_at ?? ""),
  }));
}

// 전체 인사기록카드 목록 (직원명은 drivers 목록으로 매칭).
export async function listEmployeeProfiles(): Promise<EmployeeProfile[]> {
  await requireHrRecordsView();
  // select("*") 금지 — 주민번호 전체·암호문을 클라이언트로 보내지 않습니다.
  const { data, error } = await supabaseAdmin.from("employee_profiles").select(EMPLOYEE_PROFILE_COLUMNS);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) =>
    normalizeEmployeeProfile(row as unknown as Record<string, unknown>)
  );
}

// 특정 직원의 인사기록카드 — 없으면 null.
export async function getEmployeeProfile(
  driverId: string
): Promise<EmployeeProfile | null> {
  await requireHrAdmin("records");
  if (!driverId) return null;
  const { data, error } = await supabaseAdmin
    .from("employee_profiles")
    .select(EMPLOYEE_PROFILE_COLUMNS)
    .eq("driver_id", driverId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return normalizeEmployeeProfile(data as unknown as Record<string, unknown>);
}

// [주민번호 보기] 버튼을 보여 줄지 — M0·hr 직무만(실제 차단은 revealEmployeeRrn).
export async function canRevealEmployeeRrn(): Promise<boolean> {
  return canRevealRrn(await resolveSensitiveActor());
}

// 주민번호 전체 보기 — M0·hr 직무만. 누를 때마다 sensitive_access_logs 1건.
//   목적 필수(4대보험/원천징수/증명서/"기타: 내용"). 기록에 실패하면 값을 내주지 않습니다.
//   화면은 30초 뒤 다시 가립니다(EmployeeProfileForm).
export async function revealEmployeeRrn(
  driverId: string,
  purpose: string
): Promise<{ ok: true; rrn: string } | { ok: false; message: string }> {
  const actor = await resolveSensitiveActor();
  if (!actor || !canRevealRrn(actor)) {
    return { ok: false, message: "주민번호 전체 보기는 관장·부장 또는 인사(hr) 직무만 할 수 있습니다." };
  }
  const p = normalizeRrnPurpose(purpose);
  if (!p) return { ok: false, message: "열람 목적을 선택하세요(기타는 내용 입력)." };
  if (!driverId) return { ok: false, message: "직원을 선택하세요." };
  const rrn = await readEmployeeRrnFull(driverId);
  if (!rrn) return { ok: false, message: "등록된 주민번호가 없습니다." };
  const logged = await logSensitiveAccess({
    actor,
    targetTable: "employee_profiles",
    targetId: driverId,
    field: "resident_number",
    purpose: p,
  });
  if (!logged) return { ok: false, message: "열람 기록을 남기지 못해 표시하지 않습니다. 잠시 뒤 다시 시도하세요." };
  return { ok: true, rrn };
}

// 인사기록카드 저장 — driver_id 기준 upsert (있으면 update, 없으면 insert).
export async function saveEmployeeProfile(formData: FormData) {
  await requireHrAdmin("records");

  const driver_id = String(formData.get("driver_id") ?? "").trim();
  if (!driver_id) throw new Error("직원을 선택해주세요.");

  // 잠긴 카드는 수정 불가 (관장도 잠금 해제 전에는 수정 불가).
  const { data: existing, error: exErr } = await supabaseAdmin
    .from("employee_profiles")
    .select("is_locked, appointments")
    .eq("driver_id", driver_id)
    .maybeSingle();
  if (exErr) throw new Error(exErr.message);
  if (existing && (existing as { is_locked?: unknown }).is_locked === true) {
    throw new Error("잠긴 인사기록카드입니다. 먼저 잠금을 해제하세요.");
  }

  const str = (key: string): string | null => {
    const v = formData.get(key);
    if (v == null) return null;
    const s = String(v).trim();
    return s.length > 0 ? s : null;
  };

  // 주민등록번호 — 화면에는 앞 7자리만 보이고, 칸은 '새로 입력할 때만' 채웁니다.
  //   비어 있으면 기존 번호·생년월일·성별을 그대로 둡니다(2026-11, 암호화 전환).
  //   새 13자리가 오면 암호문·앞 7자리·(전환 기간) 평문을 함께 쓰고 생년월일·성별을 다시 계산.
  const rrnPatch = residentNumberPatch(str("resident_number"));

  // 재직 중이면 퇴사일을 null 로 강제 저장.
  const employed = formData.get("employed") === "on";
  const leave_date = employed ? null : str("leave_date");

  const education = parseEducationInput(str("education"));
  const family = parseFamilyInput(str("family"));
  const licenses = parseLicenseInput(str("licenses"));
  const career = parseCareerInput(str("career"));
  const trainings = parseTrainingInput(str("trainings"));
  // 인사발령 — 폼은 확정된 발령만 편집합니다. 직원이 올린 대기·반려 건은 DB 값을
  //   그대로 살립니다(확정·반려는 appointmentReviewActions 버튼으로만).
  const appointments = withAppointmentIds(
    mergeAdminAppointments(
      parseAppointmentInput(str("appointments")),
      normalizeAppointmentList(
        (existing as { appointments?: unknown } | null)?.appointments ?? []
      )
    )
  );

  const row = {
    driver_id,
    name_chinese: str("name_chinese"),
    ...rrnPatch,
    address: str("address"),
    email: str("email"),
    phone: str("phone"),
    join_date: str("join_date"),
    leave_date,
    military_service: str("military_service"),
    education,
    family,
    licenses,
    career,
    // awards: 2026-10 부터 쓰지 않음 — 수상·포상은 hr_awards(app/(app)/hr/awardActions).
    trainings,
    appointments,
    updated_at: new Date().toISOString(),
  };

  const { error } = await supabaseAdmin
    .from("employee_profiles")
    .upsert(row, { onConflict: "driver_id" });
  if (error) throw new Error(error.message);

  revalidatePath("/hr");
}

// 인사기록카드 삭제 — ADMIN 또는 관장·부장만. 잠긴 카드는 삭제 불가.
export async function deleteEmployeeProfile(driverId: string) {
  await requireHrManagerOrAdmin();
  if (!driverId) throw new Error("직원 ID가 없습니다.");

  const { data, error } = await supabaseAdmin
    .from("employee_profiles")
    .select("is_locked")
    .eq("driver_id", driverId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("삭제할 인사기록카드가 없습니다.");
  if ((data as { is_locked?: unknown }).is_locked === true) {
    throw new Error(
      "잠긴 인사기록카드입니다. 먼저 잠금을 해제하세요."
    );
  }

  const { error: delErr } = await supabaseAdmin
    .from("employee_profiles")
    .delete()
    .eq("driver_id", driverId);
  if (delErr) throw new Error(delErr.message);

  revalidatePath("/hr");
}

// 직원 증명사진 조회 — 1시간 임시 URL. 관장·부장만 호출 가능.
export async function getEmployeePhotoUrl(
  driverId: string
): Promise<string | null> {
  await requireHrAdmin("records");
  if (!driverId) return null;
  const { data, error } = await supabaseAdmin
    .from("employee_profiles")
    .select("photo_url")
    .eq("driver_id", driverId)
    .maybeSingle();
  if (error || !data) return null;
  return signHrDocument(
    ((data as { photo_url?: unknown }).photo_url as string | null) ?? null
  );
}

// =====================================================================
// 인사기록 첨부서류 (employee_document_files — 한 행 = 한 파일)
//   * 동작은 lib/employeeDocsServer 한 곳(본인용과 공유). 여기는 권한만.
//   * 종류·여러 장 허용은 lib/employeeDocs.ts 의 EMPLOYEE_DOC_SLOTS.
//   * 잠긴 카드는 수정 불가. 열람은 1시간 서명 URL.
// =====================================================================
const HR_LOCKED = "잠긴 인사기록카드입니다. 먼저 잠금을 해제하세요.";

export async function listEmployeeDocuments(driverId: string): Promise<EmployeeDocFiles> {
  await requireHrAdmin("records");
  if (!driverId) return {};
  return listEmployeeDocFiles(driverId);
}

export async function uploadEmployeeDocument(
  formData: FormData
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const me = await requireHrAdmin("records");
    const driverId = String(formData.get("driver_id") ?? "").trim();
    if (!driverId) return { ok: false, message: "직원이 지정되지 않았습니다." };
    const res = await uploadEmployeeDocFile({
      driverId,
      docKey: String(formData.get("doc_key") ?? "").trim(),
      file: formData.get("file"),
      uploadedBy: me.name,
      replaceId: String(formData.get("replace_id") ?? "").trim() || null,
      lockedMessage: HR_LOCKED,
    });
    if (res.ok) revalidatePath("/hr");
    return res;
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "업로드 중 오류가 발생했습니다.",
    };
  }
}

export async function deleteEmployeeDocument(
  driverId: string,
  fileId: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await requireHrAdmin("records");
    if (!driverId || !fileId) {
      return { ok: false, message: "요청 정보가 누락되었습니다." };
    }
    const res = await deleteEmployeeDocFile({ driverId, fileId, lockedMessage: HR_LOCKED });
    if (res.ok) revalidatePath("/hr");
    return res;
  } catch (e) {
    return {
      ok: false,
      message: e instanceof Error ? e.message : "삭제 중 오류가 발생했습니다.",
    };
  }
}

// 직원 첨부서류 임시 URL — 1시간. download=true 면 이름을 붙인 내려받기 URL.
export async function getEmployeeDocumentUrl(
  driverId: string,
  fileId: string,
  download: boolean
): Promise<string | null> {
  await requireHrAdmin("records");
  return employeeDocFileUrl({ driverId, fileId, download });
}

// =====================================================================
// 권한등급(auth_level) — ERP 호환 시스템 권한.
//   * 변경은 M0(관장·부장·master) 공유 권한 — 셋 중 누구나 가능.
//     requireHrAdmin 통과자(관장·부장·master) 가 곧 M0 이므로 isM0Grant 로 확인.
//   * 빈 값이면 NULL(미지정), 그 외엔 허용 코드(M0/M1/M3)만 저장.
// =====================================================================
export async function saveEmployeeAuthLevel(
  driverId: string,
  authLevel: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const me = await requireHrAdmin("records");
    if (!me.isM0) {
      return { ok: false, message: "권한등급 변경은 관장·부장만 가능합니다." };
    }
    if (!driverId) return { ok: false, message: "직원이 지정되지 않았습니다." };

    const trimmed = authLevel.trim();
    const value =
      trimmed.length === 0
        ? null
        : (AUTH_LEVELS as readonly string[]).includes(trimmed)
          ? trimmed
          : undefined;
    if (value === undefined) {
      return { ok: false, message: "허용되지 않은 권한등급입니다." };
    }

    const { error } = await supabaseAdmin
      .from("employee_profiles")
      .upsert(
        {
          driver_id: driverId,
          auth_level: value,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "driver_id" }
      );
    if (error) throw new Error(error.message);

    revalidatePath("/hr");
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "권한등급 저장 중 오류가 발생했습니다.",
    };
  }
}

// =====================================================================
// 재직 상태(employment_status / resignation_date) — 급여 1차 PART A.
//   * 변경은 M0(관장·부장·master)만. (auth_level·직무와 동일 게이트)
//   * 'active'(재직) → resignation_date 는 항상 null 로 강제.
//     'resigned'(퇴사) → resignation_date(YYYY-MM-DD) 필수.
//   * 삭제 금지 원칙: 퇴사는 상태 전환만 하고 인사기록·계정은 보존합니다.
//   * 본 폼(saveEmployeeProfile)과 독립 저장(별도 버튼) — auth_level 패턴 재사용.
//   * 신원통합 2단계: employee_profiles 를 바꾼 뒤 drivers.is_active 도 함께
//     맞춥니다(resigned→false / active→true). dongrae-car(차량앱)가 is_active 로
//     로그인 가부를 판단하므로, 퇴사 토글 하나로 차량앱 로그인까지 차단됩니다.
//     - employee_profiles 가 주(主): 급여·증명서의 단일 진실 기준.
//     - drivers.is_active 는 종(從): 로그인 차단용 반영.
//       종이 실패해도 주는 되돌리지 않고, 실패 사실을 호출부에 알립니다.
//     - leave_date(레거시)는 건드리지 않습니다.
// =====================================================================
export async function saveEmploymentStatus(
  driverId: string,
  status: string,
  resignationDate: string | null
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const me = await requireHrAdmin("records");
    if (!me.isM0) {
      return { ok: false, message: "재직 상태 변경은 관장·부장만 가능합니다." };
    }
    if (!driverId) return { ok: false, message: "직원이 지정되지 않았습니다." };

    const s = status.trim();
    if (s !== "active" && s !== "resigned") {
      return { ok: false, message: "허용되지 않은 재직 상태입니다." };
    }

    let resign: string | null = null;
    if (s === "resigned") {
      const d = (resignationDate ?? "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
        return { ok: false, message: "퇴사일(YYYY-MM-DD)을 입력해주세요." };
      }
      resign = d;
    }

    const { error } = await supabaseAdmin.from("employee_profiles").upsert(
      {
        driver_id: driverId,
        employment_status: s,
        resignation_date: resign,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "driver_id" }
    );
    if (error) throw new Error(error.message);

    // 종속 반영 — drivers.is_active. 위 단계가 성공한 뒤에만 시도합니다.
    //   s 는 위에서 'active' | 'resigned' 로 이미 좁혀져 있으므로 이분 매핑이
    //   안전합니다(다른 값은 :541 에서 거부됨).
    const { error: drvErr } = await supabaseAdmin
      .from("drivers")
      .update({ is_active: s === "active" })
      .eq("id", driverId);

    revalidatePath("/hr");

    if (drvErr) {
      // 퇴사 처리 자체는 성공했으므로 되돌리지 않습니다. 다만 차량앱 로그인
      //   차단이 반영되지 않았으므로 조용히 넘기지 않고 명확히 알립니다.
      console.warn(
        "[신원통합] drivers.is_active 동기화 실패:",
        drvErr.message
      );
      return {
        ok: false,
        message:
          "재직 상태는 변경됐으나 차량앱 동기화에 실패했습니다. 다시 시도해주세요.",
      };
    }

    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "재직 상태 저장 중 오류가 발생했습니다.",
    };
  }
}

// 직원 권한등급 조회 — 게이트 토대 헬퍼. HR 관리자만 호출 가능.
export async function getEmployeeAuthLevel(
  driverId: string
): Promise<string | null> {
  await requireHrAdmin("records");
  if (!driverId) return null;
  const { data, error } = await supabaseAdmin
    .from("employee_profiles")
    .select("auth_level")
    .eq("driver_id", driverId)
    .maybeSingle();
  if (error || !data) return null;
  return (
    ((data as { auth_level?: unknown }).auth_level as string | null) ?? null
  );
}

// =====================================================================
// 직원 직무(employee_roles) — 다중 직무 부여/해제.
//   * 조회는 인사 영역(personnel), 변경은 M0(관장·부장·master) 공유 권한만.
//   * 단, 인사 파일 열람(personnel) 직무는 관장(·master)만 주고 뺄 수 있습니다.
//   * EMPLOYEE_ROLES 에 정의된 key 만 허용. 직무 0개도 정상(일반 직원).
//   * employee_roles 는 service_role 경유(supabaseAdmin) — listRolesForDriver 재사용.
// =====================================================================
export async function getEmployeeRoles(driverId: string): Promise<string[]> {
  await requireHrAdmin("records");
  if (!driverId) return [];
  return listRolesForDriver(driverId);
}

export async function setEmployeeRoles(
  driverId: string,
  roleKeys: string[]
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const me = await requireHrAdmin("records");
    if (!me.isM0) {
      return { ok: false, message: "직무 변경은 관장·부장만 가능합니다." };
    }
    if (!driverId) return { ok: false, message: "직원이 지정되지 않았습니다." };

    // 허용 key 검증 — 정의되지 않은 직무가 섞여 있으면 거부.
    const wanted = Array.from(new Set(roleKeys ?? []));
    if (wanted.some((k) => !isEmployeeRoleKey(k))) {
      return { ok: false, message: "허용되지 않은 직무가 포함되어 있습니다." };
    }

    // 현재 부여된 직무와 비교해 추가/삭제분만 반영.
    const current = await listRolesForDriver(driverId);
    const toAdd = wanted.filter((k) => !current.includes(k));
    const toRemove = current.filter((k) => !wanted.includes(k));

    // 인사 파일 열람(personnel)은 관장(·master)만 주고 뺄 수 있습니다 — 부장도 불가.
    if ([...toAdd, ...toRemove].includes(PERSONNEL_ROLE_KEY)) {
      const v = await resolvePersonnelViewer();
      if (!v?.canGrantPersonnel) {
        return { ok: false, message: "'인사 파일 열람' 권한은 관장만 주고 뺄 수 있습니다." };
      }
    }

    if (toAdd.length > 0) {
      const rows = toAdd.map((role_key) => ({ driver_id: driverId, role_key }));
      const { error: insErr } = await supabaseAdmin
        .from("employee_roles")
        .insert(rows);
      if (insErr) throw new Error(insErr.message);
    }
    if (toRemove.length > 0) {
      const { error: delErr } = await supabaseAdmin
        .from("employee_roles")
        .delete()
        .eq("driver_id", driverId)
        .in("role_key", toRemove);
      if (delErr) throw new Error(delErr.message);
    }

    revalidatePath("/hr");
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "직무 저장 중 오류가 발생했습니다.",
    };
  }
}

// =====================================================================
// 계약서 / 증명서 — 오늘은 빈 껍데기. 탭 UI 구현 시 채울 예정.
// =====================================================================
export async function listContracts(): Promise<EmploymentContract[]> {
  await requireHrAdmin("records");
  return [];
}

export async function listCertificates(): Promise<CertificateIssued[]> {
  await requireHrAdmin("records");
  return [];
}

// =====================================================================
// 채용공고 관리 (recruitment_postings)
//   * HR 권한자(관장·부장)만 사용 가능.
//   * 상태 (draft / published / closed) 는 HR 가 직접 토글합니다.
//   * required_documents jsonb(제출 서류 5종 필수/선택)는 폼에서 편집·저장합니다.
// =====================================================================
export type RecruitmentPostingAdmin = {
  id: string;
  slug: string;
  title: string;
  field: string;
  recruit_count: number;
  application_start: string;
  application_end: string;
  qualifications: string | null;
  // 지원 불가(결격사유) — 선택 입력(2026-12).
  disqualifications: string | null;
  // 지원자 화면 큰 제목(한 줄, 선택) · 🙌 환영·🙏 지원 말아 주세요(선택) — 2026-12.
  headline: string | null;
  ideal_profile: string | null; // 🙌 이런 분은 환영해요
  please_skip: string | null; // 🙏 이런 분은 지원하지 말아 주세요
  preferred: string | null;
  salary_info: string | null;
  work_contract_period: string | null;
  work_location: string | null;
  work_hours: string | null;
  work_duties: string | null;
  process_info: string | null;
  screening_criteria: string | null;
  interview_criteria: string | null;
  interview_candidate_announce_date: string | null;
  interview_datetime: string | null;
  interview_location: string | null;
  final_result_announce_date: string | null;
  appointment_date: string | null;
  notice: string | null;
  status: "draft" | "published" | "closed" | "archived";
  required_documents: RecruitmentDocItem[];
  view_count: number;
  created_at: string;
  updated_at: string;
  created_by: string | null;
};

function normalizeRecruitmentPostingAdmin(
  raw: Record<string, unknown>
): RecruitmentPostingAdmin {
  const status = String(raw.status ?? "draft");
  const safeStatus: RecruitmentPostingAdmin["status"] =
    status === "published" || status === "closed" || status === "archived"
      ? status
      : "draft";
  return {
    id: String(raw.id ?? ""),
    slug: String(raw.slug ?? ""),
    title: String(raw.title ?? ""),
    field: String(raw.field ?? ""),
    recruit_count: Number(raw.recruit_count ?? 0),
    application_start: String(raw.application_start ?? ""),
    application_end: String(raw.application_end ?? ""),
    qualifications: (raw.qualifications as string | null) ?? null,
    disqualifications: (raw.disqualifications as string | null) ?? null,
    headline: (raw.headline as string | null) ?? null,
    ideal_profile: (raw.ideal_profile as string | null) ?? null,
    please_skip: (raw.please_skip as string | null) ?? null,
    preferred: (raw.preferred as string | null) ?? null,
    salary_info: (raw.salary_info as string | null) ?? null,
    work_contract_period: (raw.work_contract_period as string | null) ?? null,
    work_location: (raw.work_location as string | null) ?? null,
    work_hours: (raw.work_hours as string | null) ?? null,
    work_duties: (raw.work_duties as string | null) ?? null,
    process_info: (raw.process_info as string | null) ?? null,
    screening_criteria: (raw.screening_criteria as string | null) ?? null,
    interview_criteria: (raw.interview_criteria as string | null) ?? null,
    interview_candidate_announce_date:
      (raw.interview_candidate_announce_date as string | null) ?? null,
    interview_datetime: (raw.interview_datetime as string | null) ?? null,
    interview_location: (raw.interview_location as string | null) ?? null,
    final_result_announce_date:
      (raw.final_result_announce_date as string | null) ?? null,
    appointment_date: (raw.appointment_date as string | null) ?? null,
    notice: (raw.notice as string | null) ?? null,
    status: safeStatus,
    // 제출 서류 5종 — 저장된 jsonb 의 required 를 반영(누락 슬롯은 기본값).
    required_documents: buildRequiredDocuments(
      requiredMapFromDocuments(raw.required_documents)
    ),
    view_count: Number(raw.view_count ?? 0),
    created_at: String(raw.created_at ?? ""),
    updated_at: String(raw.updated_at ?? ""),
    created_by: (raw.created_by as string | null) ?? null,
  };
}

export async function listRecruitmentPostings(): Promise<
  RecruitmentPostingAdmin[]
> {
  await requireHrAdmin("recruitment");
  // select("*") — require_certificate_copy 등 신규 컬럼이 없어도 안전.
  const { data, error } = await supabaseAdmin
    .from("recruitment_postings")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) =>
    normalizeRecruitmentPostingAdmin(row as Record<string, unknown>)
  );
}

// 폼 → DB 행. id 가 있으면 update, 없으면 insert.
//   * 입력 datetime-local 값은 KST 로 해석하여 +09:00 오프셋 ISO 로 저장.
//   * slug 는 unique. 충돌 시 명시 에러 반환.
export async function saveRecruitmentPosting(
  formData: FormData
): Promise<
  | { ok: true; id: string; slug: string }
  | { ok: false; message: string }
> {
  try {
    const me = await requireHrAdmin("recruitment");

    const id = String(formData.get("id") ?? "").trim();
    const slug = String(formData.get("slug") ?? "").trim();
    const title = String(formData.get("title") ?? "").trim();
    const field = String(formData.get("field") ?? "").trim();
    const recruitCountRaw = String(formData.get("recruit_count") ?? "").trim();
    const startLocal = String(formData.get("application_start") ?? "").trim();
    const endLocal = String(formData.get("application_end") ?? "").trim();
    const status = String(formData.get("status") ?? "draft").trim();

    if (!slug) return { ok: false, message: "공고 URL(slug)을 입력해주세요." };
    // 화면(RecruitmentPostingsTab SLUG_RE)과 같은 규칙 — 영문 소문자·숫자·하이픈.
    if (!/^[a-z0-9-]+$/.test(slug)) {
      return {
        ok: false,
        message: "공고 URL은 영문 소문자·숫자·하이픈(-)만 사용할 수 있습니다 (예: 2026-6).",
      };
    }
    if (!title) return { ok: false, message: "제목을 입력해주세요." };
    if (!field) return { ok: false, message: "채용분야를 입력해주세요." };

    const recruitCount = Number(recruitCountRaw);
    if (!Number.isFinite(recruitCount) || recruitCount < 1) {
      return { ok: false, message: "모집인원은 1 이상의 숫자여야 합니다." };
    }
    if (!startLocal || !endLocal) {
      return { ok: false, message: "접수 시작/마감 일시를 입력해주세요." };
    }
    // KST(+09:00) 로 해석.
    const startIso = `${startLocal}:00+09:00`;
    const endIso = `${endLocal}:00+09:00`;
    if (new Date(endIso).getTime() <= new Date(startIso).getTime()) {
      return { ok: false, message: "마감 일시는 시작 일시보다 뒤여야 합니다." };
    }

    const safeStatus =
      status === "published" || status === "closed" ? status : "draft";

    // 제출 서류 5종 — 각 슬롯의 필수/선택을 폼에서 받아 jsonb 배열로 저장.
    //   필드가 없으면(구버전 클라이언트) 슬롯 기본값을 사용.
    const requiredByKey: Record<string, boolean> = {};
    for (const s of RECRUITMENT_DOC_SLOTS) {
      const v = formData.get(`doc_required_${s.key}`);
      requiredByKey[s.key] = v == null ? s.defaultRequired : v === "true";
    }
    const requiredDocuments = buildRequiredDocuments(requiredByKey);

    const trimToNull = (k: string): string | null => {
      const v = formData.get(k);
      if (v == null) return null;
      const s = String(v).trim();
      return s.length > 0 ? s : null;
    };

    const row = {
      slug,
      title,
      field,
      recruit_count: recruitCount,
      application_start: startIso,
      application_end: endIso,
      qualifications: trimToNull("qualifications"),
      disqualifications: trimToNull("disqualifications"),
      headline: trimToNull("headline"),
      ideal_profile: trimToNull("ideal_profile"),
      please_skip: trimToNull("please_skip"),
      preferred: trimToNull("preferred"),
      salary_info: trimToNull("salary_info"),
      work_contract_period: trimToNull("work_contract_period"),
      work_location: trimToNull("work_location"),
      work_hours: trimToNull("work_hours"),
      work_duties: trimToNull("work_duties"),
      process_info: trimToNull("process_info"),
      screening_criteria: trimToNull("screening_criteria"),
      interview_criteria: trimToNull("interview_criteria"),
      interview_candidate_announce_date: trimToNull(
        "interview_candidate_announce_date"
      ),
      interview_datetime: trimToNull("interview_datetime"),
      interview_location: trimToNull("interview_location"),
      final_result_announce_date: trimToNull("final_result_announce_date"),
      appointment_date: trimToNull("appointment_date"),
      notice: trimToNull("notice"),
      status: safeStatus,
      // 제출 서류 5종 필수/선택 — 목록형 jsonb 로 일원화 저장.
      required_documents: requiredDocuments,
      updated_at: new Date().toISOString(),
    };

    // slug unique 충돌 사전 체크 (서로 다른 id 가 같은 slug 를 가지려 할 때).
    const { data: dupe, error: dupeErr } = await supabaseAdmin
      .from("recruitment_postings")
      .select("id")
      .eq("slug", slug)
      .maybeSingle();
    if (dupeErr) throw new Error(dupeErr.message);
    if (dupe && String((dupe as { id: unknown }).id) !== id) {
      return {
        ok: false,
        message: "이미 사용 중인 공고 URL입니다. 다른 값으로 변경해주세요.",
      };
    }

    let savedId = id;
    if (id) {
      const { error } = await supabaseAdmin
        .from("recruitment_postings")
        .update(row)
        .eq("id", id);
      if (error) throw new Error(error.message);
    } else {
      const { data: inserted, error } = await supabaseAdmin
        .from("recruitment_postings")
        .insert({ ...row, created_by: me.name })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      savedId = String((inserted as { id: unknown }).id);
    }

    revalidatePath("/hr");
    revalidatePath(`/recruitment/${slug}`);
    return { ok: true, id: savedId, slug };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "공고 저장 중 오류가 발생했습니다.",
    };
  }
}

export async function deleteRecruitmentPosting(
  id: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await requireHrAdmin("recruitment");
    if (!id) return { ok: false, message: "삭제할 공고 ID가 없습니다." };

    // 지원자가 한 명이라도 있으면 onDelete restrict 로 막힙니다.
    // 미리 검사해서 친절한 메시지를 반환합니다.
    const { count, error: cErr } = await supabaseAdmin
      .from("recruitment_applications")
      .select("id", { count: "exact", head: true })
      .eq("posting_id", id);
    if (cErr) throw new Error(cErr.message);
    if ((count ?? 0) > 0) {
      return {
        ok: false,
        message:
          "지원서가 접수된 공고는 삭제할 수 없습니다. 비공개(draft) 로 전환하세요.",
      };
    }

    const { error } = await supabaseAdmin
      .from("recruitment_postings")
      .delete()
      .eq("id", id);
    if (error) throw new Error(error.message);

    revalidatePath("/hr");
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "공고 삭제 중 오류가 발생했습니다.",
    };
  }
}

// 공고 공개/비공개 전환 — 삭제 불가(지원서 접수)인 공고도 공개에서 뺄 수 있게.
//   * published → closed("비공개 전환"): 공개 목록/배너/상세에서 빠지고 지원서는 보존.
//   * draft|closed → published("공개 전환"): 다시 공개.
export async function setRecruitmentPostingStatus(
  id: string,
  status: "published" | "closed"
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await requireHrAdmin("recruitment");
    if (!id) return { ok: false, message: "공고 ID가 없습니다." };
    if (status !== "published" && status !== "closed") {
      return { ok: false, message: "허용되지 않는 상태입니다." };
    }

    const { data, error } = await supabaseAdmin
      .from("recruitment_postings")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select("slug")
      .single();
    if (error) throw new Error(error.message);

    revalidatePath("/hr");
    revalidatePath("/recruitment");
    const slug = String((data as { slug: unknown }).slug ?? "");
    if (slug) revalidatePath(`/recruitment/${slug}`);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "상태 전환 중 오류가 발생했습니다.",
    };
  }
}

// 채용 종결(archived) — 완전히 끝난 공고를 "보관" 상태로 전환.
//   * 공공기관 기록 보존 원칙: 데이터는 그대로 두고 status 만 바꾼다(삭제 아님).
//   * archived 효과(기존 구현): 대시보드 "내 심사 배정" 카드 제외, 심사화면 접근 차단.
//     채점·지원자·문서 다운로드는 관리자(M0) 화면에서 계속 열람 가능.
//   * 권한: requireHrAdmin(관장·부장·master = M0).
export async function archiveRecruitmentPosting(
  id: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await requireHrAdmin("recruitment");
    if (!id) return { ok: false, message: "공고 ID가 없습니다." };

    const { data, error } = await supabaseAdmin
      .from("recruitment_postings")
      .update({ status: "archived", updated_at: new Date().toISOString() })
      .eq("id", id)
      .select("slug")
      .single();
    if (error) throw new Error(error.message);

    revalidatePath("/hr");
    revalidatePath("/recruitment");
    const slug = String((data as { slug: unknown }).slug ?? "");
    if (slug) revalidatePath(`/recruitment/${slug}`);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message: e instanceof Error ? e.message : "종결 처리 중 오류가 발생했습니다.",
    };
  }
}

// 채용 종결 취소 — archived → closed(마감) 로 되돌린다(실수 복구용).
//   * closed 로 복귀하면 "내 심사 배정" 카드·심사화면 접근이 다시 열린다.
//   * 권한: requireHrAdmin(M0).
export async function unarchiveRecruitmentPosting(
  id: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await requireHrAdmin("recruitment");
    if (!id) return { ok: false, message: "공고 ID가 없습니다." };

    const { data, error } = await supabaseAdmin
      .from("recruitment_postings")
      .update({ status: "closed", updated_at: new Date().toISOString() })
      .eq("id", id)
      .select("slug")
      .single();
    if (error) throw new Error(error.message);

    revalidatePath("/hr");
    revalidatePath("/recruitment");
    const slug = String((data as { slug: unknown }).slug ?? "");
    if (slug) revalidatePath(`/recruitment/${slug}`);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "종결 취소 중 오류가 발생했습니다.",
    };
  }
}

// =====================================================================
// SEC-1b: 평문 비밀번호 일괄 해시 전환 (M0 전용)
//   * SEC-1 의 자동 마이그레이션은 "비번 로그인 성공 시" 발동합니다. 직원
//     대부분이 구글 로그인만 쓰면 평문이 계속 남아 있게 되므로, 관리자가
//     한 번에 전환할 수 있는 경로를 둡니다.
//   * ★ 비밀번호 "값" 은 바꾸지 않습니다. 저장 형태만 평문 → bcrypt 해시로
//     바꾸므로, 직원이 나중에 비번 로그인을 쓰면 쓰던 비번이 그대로 통합니다.
//   * ★ 값은 메모리에서만 다루고 로그·반환값·화면 어디에도 내보내지 않습니다.
//     (반환하는 것은 건수뿐)
//   * service_role 경유 — 이 작업은 anon 권한에 의존하지 않습니다.
// =====================================================================
export type PasswordHashMigrationResult =
  | {
      ok: true;
      converted: number; // 평문 → 해시로 전환한 건수
      alreadyHashed: number; // 이미 해시라 건너뛴 건수
      empty: number; // 비번 미설정(빈 값)이라 대상 아님
      failed: number; // 전환 실패(개별 격리)
    }
  | { ok: false; message: string };

export async function migratePlaintextPasswords(): Promise<PasswordHashMigrationResult> {
  try {
    // 관장·부장·master 만 통과(그 외는 requireHrAdmin 이 redirect).
    const me = await requireHrAdmin("records");
    if (!me.isM0) {
      return { ok: false, message: "이 작업은 관장·부장만 할 수 있습니다." };
    }

    const { data, error } = await supabaseAdmin
      .from("drivers")
      .select("id, password");
    if (error) return { ok: false, message: error.message };

    let converted = 0;
    let alreadyHashed = 0;
    let empty = 0;
    let failed = 0;

    for (const row of (data ?? []) as Record<string, unknown>[]) {
      const id = String(row.id ?? "");
      const stored = row.password;
      if (!id) continue;
      if (typeof stored !== "string" || stored.length === 0) {
        empty++;
        continue;
      }
      if (isHashed(stored)) {
        alreadyHashed++;
        continue;
      }
      try {
        // 기존 값을 그대로 해시 — 비번 자체는 유지됩니다.
        const hashed = await hashPassword(stored);
        const { error: upErr } = await supabaseAdmin
          .from("drivers")
          .update({ password: hashed })
          .eq("id", id);
        if (upErr) throw new Error(upErr.message);
        converted++;
      } catch (e) {
        // 개별 실패는 격리 — 나머지는 계속 전환합니다.
        //   ★ 로그에 비번 값이 섞이지 않도록 id 와 사유만 남깁니다.
        failed++;
        console.warn(
          `[sec] 비밀번호 해시 전환 실패 (driver id=${id}):`,
          e instanceof Error ? e.message : e,
        );
      }
    }

    revalidatePath("/hr");
    revalidatePath("/admin");
    return { ok: true, converted, alreadyHashed, empty, failed };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "일괄 전환 중 오류가 발생했습니다.",
    };
  }
}
