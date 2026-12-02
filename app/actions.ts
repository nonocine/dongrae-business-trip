"use server";

import { fetchPage, parsePageParams } from "@/lib/paging";
import { cookies } from "next/headers";
import { hashPassword, verifyPassword } from "@/lib/password";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  supabase,
  normalizeBusinessTrip,
  normalizeActivity,
  normalizeDrivingLog,
  settingsFromRows,
  toStringArray,
  EMPLOYEE_RANKS,
  ACTIVITY_KINDS,
  DEFAULT_DEPARTURE,
  DEFAULT_VEHICLE_CONFIRMER,
  isActivityKind,
  validatePasswordStrength,
  generateTempPassword,
  type Activity,
  type ActivityKind,
  type BusinessTrip,
  type Driver,
  type DrivingLog,
  type Employee,
  type EmployeeRank,
  type Settings,
  type TransportType,
} from "@/lib/supabase";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isTripBucket, tripRefPath } from "@/lib/tripStorage";
import {
  GOOGLE_SESSION_COOKIE,
  parseGoogleSession,
  type GoogleSession,
} from "@/lib/googleAuth";
import { verifyPayload } from "@/lib/signedCookie";
import { ctxIsM0, resolveAuthContext } from "@/lib/authContext";
import { TRUSTED_DEVICE_COOKIE } from "@/lib/pin";

// =====================================================================
// SEC-2 (진행 중): dongrae-car 와 공유하는 3개 테이블(drivers·driving_logs·
//   settings)은 anon 권한 회수 대상이므로 supabaseAdmin(service_role)으로
//   접근합니다. 그 외 테이블(business_trips 등)과 Storage 는 아직 anon 을
//   그대로 쓰며, SEC-2 후속에서 이전할 예정입니다.
//   → 이 파일에 supabase 와 supabaseAdmin 이 공존하는 것은 의도된 중간 상태입니다.
//   ⚠ supabaseAdmin 은 RLS 를 우회하므로, 새로 추가하는 호출은 반드시 호출부에
//     권한 게이트(requireAdmin / requireSession 등)가 있는지 확인하세요.
// =====================================================================

// SEC-3b: 발급 경로(adminLogin)가 제거되어 더 이상 인증에 쓰이지 않습니다.
//   기존 사용자 브라우저에 남아있는 쿠키를 로그아웃 시 지우기 위해서만 유지합니다.
const LEGACY_ADMIN_COOKIE = "dongrae_admin";
const EMPLOYEE_COOKIE = "dongrae_employee";

const STORAGE_BUCKET_PHOTOS = "trip-photos";
const STORAGE_BUCKET_RECEIPTS = "trip-receipts";

const TRANSPORT_VALUES: TransportType[] = ["vehicle", "public", "walk"];

// =====================================================================
// Sessions (employee)
//   * SEC-3b: 공유비번 관리자 세션(kind:"admin")은 제거되었습니다. 관리자 권한은
//     구글 관장·master 판정(isManagerAdmin)으로 일원화합니다.
// =====================================================================
export type Session = { kind: "employee"; name: string };

export async function getSession(): Promise<Session | null> {
  const store = await cookies();
  // SEC-3a: 직원 쿠키도 서명본만 신뢰. 서명이 없거나 어긋나면 이 경로는 건너뛰고
  //   아래 구글 세션 판정으로 넘어갑니다(= 미인증으로 취급).
  const emp = verifyPayload<{ name?: unknown }>(
    store.get(EMPLOYEE_COOKIE)?.value
  );
  const name = typeof emp?.name === "string" ? emp.name : "";
  if (name.length > 0) return { kind: "employee", name };
  // Google Workspace 세션 — 직원 비번 로그인과 동등하게 취급.
  //   이름은 매칭된 직원명 우선(없으면 구글 표시 이름).
  const g = parseGoogleSession(store.get(GOOGLE_SESSION_COOKIE)?.value);
  if (g) return { kind: "employee", name: g.driverName ?? g.name };
  return null;
}

// Google Workspace 세션 원본(이메일·프로필 매칭 정보 포함). 쿠키만 신뢰.
export async function getGoogleSession(): Promise<GoogleSession | null> {
  const store = await cookies();
  return parseGoogleSession(store.get(GOOGLE_SESSION_COOKIE)?.value);
}

// Google Workspace 로그인 통과 여부 — HR 접근 게이트.
export async function isGoogleAuth(): Promise<boolean> {
  return (await getGoogleSession()) !== null;
}

// 관장(최고관리자) 권한 — 구글 세션이 마스터이거나 rank==='관장' 이면 true.
//   * /admin 및 관리자 전용 기능의 단일 권한 기준.
//   * SEC-3b: 구버전 공유비번(ADMIN_PASSWORD) 경로는 완전히 제거되었습니다.
//     관리자 판정이 필요한 곳은 전부 이 함수를 씁니다.
export async function isManagerAdmin(): Promise<boolean> {
  const g = await getGoogleSession();
  return !!g && (g.isMaster || g.rank === "관장");
}

async function requireAdmin() {
  // 공유비번 검사 제거 — 구글 관장 권한만 통과, 아니면 홈으로.
  if (!(await isManagerAdmin())) {
    redirect("/");
  }
}

// 다른 직원의 활동·운행일지를 "보기만" 할 수 있는 사람 — M0(관장·부장·master).
//   수정·삭제 권한과는 별개입니다(수정은 작성자 본인만, 삭제는 본인 + 관리자 화면의 관장·master).
async function canViewOthersRecords(): Promise<boolean> {
  const g = await getGoogleSession();
  return ctxIsM0(await resolveAuthContext(g, g ? null : await getSession()));
}

async function requireSession(): Promise<Session> {
  const session = await getSession();
  if (!session) throw new Error("로그인이 필요합니다.");
  return session;
}

export async function logoutCurrent() {
  const store = await cookies();
  store.delete(LEGACY_ADMIN_COOKIE);
  store.delete(EMPLOYEE_COOKIE);
  store.delete(GOOGLE_SESSION_COOKIE);
  // 명시적 로그아웃은 이 기기의 신뢰 등록도 함께 해제합니다.
  //   * 세션 만료(8시간)로 로그아웃된 경우에는 신뢰가 유지되어 PIN 재진입이
  //     가능하지만, 사용자가 직접 로그아웃한 경우는 "이 기기에서 나가겠다"는
  //     의사로 보고 공용 PC 등에서 PIN 만으로 재진입되는 상황을 막습니다.
  //   * PIN 자체(drivers.pin_hash)는 지우지 않습니다 — 구글 재로그인하면
  //     기기가 다시 신뢰 등록되고 기존 PIN 을 그대로 씁니다.
  store.delete(TRUSTED_DEVICE_COOKIE);
  redirect("/");
}

// =====================================================================
// Storage helpers
// =====================================================================
// 올린 파일의 버킷 안 경로 목록을 돌려줍니다(DB 에 그대로 저장).
//   trip-photos·trip-receipts 는 비공개 버킷 — 공개 URL 을 만들지 않습니다.
//   보기는 /api/activity-file(보기 권한 확인 → 1시간 서명 URL), lib/tripStorage.ts 참고.
async function uploadFiles(
  bucket: string,
  files: File[]
): Promise<string[]> {
  const keys: string[] = [];
  for (const file of files) {
    if (!file || file.size === 0) continue;
    const ext = file.name.split(".").pop()?.toLowerCase() || "bin";
    const safeExt = ext.replace(/[^a-z0-9]/g, "") || "bin";
    const key = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}.${safeExt}`;
    const { error } = await supabaseAdmin.storage
      .from(bucket)
      .upload(key, file, {
        contentType: file.type || undefined,
        upsert: false,
      });
    if (error) throw new Error(`파일 업로드 실패: ${error.message}`);
    keys.push(key);
  }
  return keys;
}

// =====================================================================
// Business trips
// =====================================================================
export async function createBusinessTrip(formData: FormData) {
  const session = await requireSession();

  const trip_date = String(formData.get("trip_date") ?? "");
  const destination = String(formData.get("destination") ?? "").trim();
  // 직원 세션은 traveler를 본인 이름으로 강제 (폼 변조 방지)
  const traveler =
    session.kind === "employee"
      ? session.name
      : String(formData.get("traveler") ?? "").trim();
  const companionRaw = formData.getAll("companion");
  const companion = companionRaw
    .map((v) => String(v).trim())
    .filter((v) => v.length > 0);
  const purpose = String(formData.get("purpose") ?? "").trim();
  const transport_type = String(formData.get("transport_type") ?? "");
  const transport_cost_raw = String(formData.get("transport_cost") ?? "").trim();
  const meeting_content = String(formData.get("meeting_content") ?? "").trim();
  const main_agenda = String(formData.get("main_agenda") ?? "").trim();
  const result = String(formData.get("result") ?? "").trim();

  if (!trip_date || !destination || !traveler || !purpose) {
    throw new Error("필수 항목(일자/출장지/출장자/목적)을 입력해주세요.");
  }
  if (!TRANSPORT_VALUES.includes(transport_type as TransportType)) {
    throw new Error("이동수단을 선택해주세요.");
  }

  let transport_cost: number | null = null;
  if (transport_type === "public" && transport_cost_raw) {
    const n = Number(transport_cost_raw);
    if (Number.isFinite(n) && n >= 0) transport_cost = Math.round(n);
  }

  const photoFiles = formData
    .getAll("photos")
    .filter((v): v is File => v instanceof File);
  if (photoFiles.length > 5) {
    throw new Error("사진자료는 최대 5장까지 업로드할 수 있습니다.");
  }
  const receiptFiles = formData
    .getAll("receipts")
    .filter((v): v is File => v instanceof File);

  const [photos, receipts] = await Promise.all([
    uploadFiles(STORAGE_BUCKET_PHOTOS, photoFiles),
    transport_type === "public"
      ? uploadFiles(STORAGE_BUCKET_RECEIPTS, receiptFiles)
      : Promise.resolve([] as string[]),
  ]);

  const { data, error } = await supabase
    .from("business_trips")
    .insert({
      trip_date,
      destination,
      traveler,
      companion,
      purpose,
      transport_type,
      transport_cost,
      meeting_content,
      main_agenda,
      result,
      photos,
      receipts,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  revalidatePath("/");
  redirect(`/trips/${data.id}`);
}

// 저장된 값(경로 또는 예전 공개 URL) → 지울 때 쓰는 버킷 안 경로.
function extractStorageKey(ref: string, bucket: string): string | null {
  return isTripBucket(bucket) ? tripRefPath(ref, bucket) : null;
}

export async function deleteBusinessTrip(formData: FormData) {
  await requireAdmin();
  const id = String(formData.get("id") ?? "");
  if (!id) throw new Error("삭제할 항목 ID가 없습니다.");

  // 1) photos / receipts 키 수집 → Storage에서 함께 삭제
  const { data: row, error: fetchErr } = await supabase
    .from("business_trips")
    .select("photos, receipts")
    .eq("id", id)
    .maybeSingle();
  if (fetchErr) throw new Error(fetchErr.message);

  if (row) {
    const photoKeys = toStringArray(row.photos)
      .map((u) => extractStorageKey(u, STORAGE_BUCKET_PHOTOS))
      .filter((k): k is string => !!k);
    const receiptKeys = toStringArray(row.receipts)
      .map((u) => extractStorageKey(u, STORAGE_BUCKET_RECEIPTS))
      .filter((k): k is string => !!k);

    if (photoKeys.length > 0) {
      await supabaseAdmin.storage.from(STORAGE_BUCKET_PHOTOS).remove(photoKeys);
    }
    if (receiptKeys.length > 0) {
      await supabaseAdmin.storage.from(STORAGE_BUCKET_RECEIPTS).remove(receiptKeys);
    }
  }

  // 2) DB 행 삭제
  const { error } = await supabase.from("business_trips").delete().eq("id", id);
  if (error) throw new Error(error.message);

  revalidatePath("/");
  revalidatePath("/admin");
}

export async function listBusinessTrips(
  month?: string
): Promise<BusinessTrip[]> {
  const session = await getSession();
  if (!session) return [];

  let query = supabase
    .from("business_trips")
    .select("*")
    .order("trip_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (session.kind === "employee") {
    query = query.eq("traveler", session.name);
  }

  if (month && /^\d{4}-\d{2}$/.test(month)) {
    const [y, m] = month.split("-").map(Number);
    const start = `${month}-01`;
    const endDate = new Date(Date.UTC(y, m, 1));
    const end = endDate.toISOString().slice(0, 10);
    query = query.gte("trip_date", start).lt("trip_date", end);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) =>
    normalizeBusinessTrip(row as Record<string, unknown>)
  );
}

export async function getBusinessTrip(id: string): Promise<BusinessTrip | null> {
  const session = await getSession();
  if (!session) return null;

  const { data, error } = await supabase
    .from("business_trips")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;

  const trip = normalizeBusinessTrip(data as Record<string, unknown>);
  if (session.kind === "employee" && trip.traveler !== session.name) {
    return null; // 본인 출장이 아니면 권한 없음으로 취급
  }
  return trip;
}

// =====================================================================
// Admin stats
// =====================================================================
export type AdminStats = {
  total: number;
  thisMonth: number;
  thisMonthCost: number;
  uniqueTravelers: number;
  byTraveler: { name: string; count: number }[];
  byTransport: { type: TransportType; count: number }[];
  recent: {
    id: string;
    destination: string;
    trip_date: string;
    traveler: string;
    transport_type: TransportType;
  }[];
};

function todayMonthStartKR(): string {
  const now = new Date();
  const tz = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const y = tz.getUTCFullYear();
  const m = String(tz.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}-01`;
}

export async function getAdminStats(): Promise<AdminStats> {
  await requireAdmin();

  const { data, error } = await supabase
    .from("business_trips")
    .select(
      "id, trip_date, destination, traveler, transport_type, transport_cost, created_at"
    )
    .order("trip_date", { ascending: false })
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  const rows = data ?? [];

  const monthStart = todayMonthStartKR();
  let thisMonth = 0;
  let thisMonthCost = 0;
  const travelerCount = new Map<string, number>();
  const transportCount = new Map<TransportType, number>();
  const uniqueTravelers = new Set<string>();
  for (const r of rows) {
    const isThisMonth = (r.trip_date as string) >= monthStart;
    if (isThisMonth) {
      thisMonth += 1;
      if (r.transport_type === "public" && r.transport_cost != null) {
        thisMonthCost += Number(r.transport_cost) || 0;
      }
    }
    const t = r.traveler as string;
    travelerCount.set(t, (travelerCount.get(t) ?? 0) + 1);
    uniqueTravelers.add(t);
    const tt = r.transport_type as TransportType;
    transportCount.set(tt, (transportCount.get(tt) ?? 0) + 1);
  }

  const byTraveler = [...travelerCount.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, count]) => ({ name, count }));

  const byTransport = TRANSPORT_VALUES.map((type) => ({
    type,
    count: transportCount.get(type) ?? 0,
  }));

  const recent = rows.slice(0, 5).map((r) => ({
    id: r.id as string,
    destination: r.destination as string,
    trip_date: r.trip_date as string,
    traveler: r.traveler as string,
    transport_type: r.transport_type as TransportType,
  }));

  return {
    total: rows.length,
    thisMonth,
    thisMonthCost,
    uniqueTravelers: uniqueTravelers.size,
    byTraveler,
    byTransport,
    recent,
  };
}

// =====================================================================
// Drivers (직원 목록 — 차량 어플과 공유)
// =====================================================================
// SEC-1: password 는 조회하되 값 자체는 밖으로 내보내지 않고 has_password
//   (설정 여부)로만 환원합니다. 예전에는 Driver.password 에 실제 값이 담겨
//   관리자 화면(클라이언트 컴포넌트)까지 전달됐습니다 — 화면에는 "****" 로
//   가려져 있었지만 값은 페이지 페이로드에 그대로 실려 나갔습니다.
const DRIVER_COLUMNS = "id,name,rank,password,is_active,created_at";

// SEC-2: 로그인 필수. 전 직원 명단이므로 무인증 직접 호출을 막습니다.
//   * 더 강한 게이트(관장 전용)를 걸지 않은 이유 — 호출처 두 곳의 권한 기준이
//     서로 다릅니다. /admin 은 isManagerAdmin(관장·master), 채용 내부위원 배정
//     (/hr/recruitment/[slug]/judges)은 requireHrAdmin(관장·부장)입니다.
//     여기서 requireAdmin(관장·master)을 걸면 부장이 내부위원 배정 화면에서
//     튕깁니다. requireHrAdmin 은 app/hr/actions.ts 가 이 파일을 import 하고
//     있어(순환 참조) 가져올 수 없습니다.
//     → 각 호출처가 자기 화면에 맞는 더 강한 게이트를 이미 걸고 있으므로,
//       여기서는 "비로그인 차단"만 담당합니다.
export async function listDrivers(opts?: {
  includeInactive?: boolean;
}): Promise<Driver[]> {
  await requireSession();
  let query = supabaseAdmin
    .from("drivers")
    .select(DRIVER_COLUMNS)
    .order("created_at", { ascending: true });
  if (!opts?.includeInactive) {
    query = query.eq("is_active", true);
  }
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({
    id: String((row as { id: unknown }).id ?? ""),
    name: String((row as { name: unknown }).name ?? ""),
    rank: ((row as { rank: unknown }).rank as EmployeeRank | null) ?? null,
    has_password:
      String((row as { password: unknown }).password ?? "").length > 0,
    is_active: (row as { is_active: unknown }).is_active !== false,
    created_at: String((row as { created_at: unknown }).created_at ?? ""),
  }));
}

// 호환성을 위한 기존 이름 (활성 직원만 반환)
export async function listEmployees(): Promise<Employee[]> {
  return listDrivers({ includeInactive: true });
}

// SEC-2: 로그인 필수 — 활동/출장 작성 폼(일반 직원 사용)에서 호출됩니다.
export async function listDriverNames(): Promise<string[]> {
  await requireSession();
  const { data, error } = await supabaseAdmin
    .from("drivers")
    .select("name")
    .eq("is_active", true)
    .order("name", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((e) => e.name as string);
}

// 호환성: 기존 코드가 listEmployeeNames 를 import 합니다.
export async function listEmployeeNames(): Promise<string[]> {
  return listDriverNames();
}

function validateRank(raw: string): EmployeeRank | null {
  if (!raw) return null;
  if ((EMPLOYEE_RANKS as readonly string[]).includes(raw)) {
    return raw as EmployeeRank;
  }
  return null;
}

export async function addDriver(formData: FormData) {
  await requireAdmin();
  const name = String(formData.get("name") ?? "").trim();
  const rankRaw = String(formData.get("rank") ?? "").trim();
  const password = String(formData.get("password") ?? "").trim();

  if (!name) throw new Error("직원 이름을 입력해주세요.");
  const rank = validateRank(rankRaw);
  if (!rank) throw new Error("직급을 선택해주세요.");
  if (!/^\d{4}$/.test(password)) {
    throw new Error("4자리 숫자 비밀번호를 입력해주세요.");
  }

  // SEC-1: 평문이 아닌 bcrypt 해시로 저장합니다.
  const passwordHash = await hashPassword(password);

  // 동일 이름의 비활성 직원이 있다면 복귀 처리
  const { data: existing } = await supabaseAdmin
    .from("drivers")
    .select("id, is_active")
    .eq("name", name)
    .maybeSingle();
  if (existing && existing.is_active === false) {
    const { error: upErr } = await supabaseAdmin
      .from("drivers")
      .update({ rank, password: passwordHash, is_active: true })
      .eq("id", existing.id);
    if (upErr) throw new Error(upErr.message);
    revalidatePath("/admin");
    revalidatePath("/new");
    revalidatePath("/");
    return;
  }

  const { error } = await supabaseAdmin
    .from("drivers")
    .insert({ name, rank, password: passwordHash, is_active: true });
  if (error) {
    if (error.code === "23505") {
      throw new Error("이미 같은 이름의 직원이 있습니다.");
    }
    throw new Error(error.message);
  }
  revalidatePath("/admin");
  revalidatePath("/new");
  revalidatePath("/");
}

// 호환성: 기존 호출자가 addEmployee 를 사용
export async function addEmployee(formData: FormData) {
  return addDriver(formData);
}

export async function updateDriver(formData: FormData) {
  await requireAdmin();
  const id = String(formData.get("id") ?? "");
  const rankRaw = String(formData.get("rank") ?? "").trim();
  const password = String(formData.get("password") ?? "").trim();

  if (!id) throw new Error("직원 ID가 없습니다.");
  const rank = validateRank(rankRaw);
  if (!rank) throw new Error("직급을 선택해주세요.");

  const update: { rank: EmployeeRank; password?: string } = { rank };
  if (password.length > 0) {
    if (!/^\d{4}$/.test(password)) {
      throw new Error("비밀번호는 4자리 숫자여야 합니다.");
    }
    // SEC-1: 해시로 저장.
    update.password = await hashPassword(password);
  }

  const { error } = await supabaseAdmin.from("drivers").update(update).eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/admin");
}

export async function updateEmployee(formData: FormData) {
  return updateDriver(formData);
}

// 소프트 삭제: is_active = false
export async function deleteDriver(formData: FormData) {
  await requireAdmin();
  const id = String(formData.get("id") ?? "");
  if (!id) throw new Error("직원 ID가 없습니다.");
  const { error } = await supabaseAdmin
    .from("drivers")
    .update({ is_active: false })
    .eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/admin");
  revalidatePath("/new");
  revalidatePath("/");
}

export async function deleteEmployee(formData: FormData) {
  return deleteDriver(formData);
}

// 복귀: is_active = true
export async function restoreDriver(formData: FormData) {
  await requireAdmin();
  const id = String(formData.get("id") ?? "");
  if (!id) throw new Error("직원 ID가 없습니다.");
  const { error } = await supabaseAdmin
    .from("drivers")
    .update({ is_active: true })
    .eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/admin");
  revalidatePath("/new");
  revalidatePath("/");
}

// =====================================================================
// 비밀번호 관리
//   * drivers.password 는 평문. must_change_password / password_changed_at
//     컬럼은 아직 DB에 없을 수 있어, 갱신 실패 시 password 만 갱신합니다.
// =====================================================================

// 임시 비밀번호 사용자(must_change_password=true)는 비번을 바꾸기 전까지
// 다른 페이지 진입을 차단합니다. 비번 변경 페이지 자체에서는 호출하지 마세요.
export async function enforcePasswordChange(): Promise<void> {
  const session = await getSession();
  if (!session || session.kind !== "employee") return;
  try {
    const { data, error } = await supabaseAdmin
      .from("drivers")
      .select("*")
      .eq("name", session.name)
      .maybeSingle();
    if (error || !data) return;
    if (
      (data as { must_change_password?: unknown }).must_change_password === true
    ) {
      redirect("/profile/password");
    }
  } catch (e) {
    // redirect()는 NEXT_REDIRECT 에러를 throw 하므로 그대로 다시 던집니다.
    if (e instanceof Error && e.message.includes("NEXT_REDIRECT")) throw e;
    // 그 외(컬럼 없음 등)는 차단하지 않고 통과시킵니다.
  }
}

// 본인 비밀번호 변경 (직원 세션 전용).
export async function changePassword(formData: FormData) {
  const session = await requireSession();

  const currentPassword = String(formData.get("current_password") ?? "").trim();
  const newPassword = String(formData.get("new_password") ?? "").trim();
  const confirmPassword = String(formData.get("confirm_password") ?? "").trim();

  if (!currentPassword || !newPassword) {
    throw new Error("현재 비밀번호와 새 비밀번호를 모두 입력해주세요.");
  }
  if (newPassword !== confirmPassword) {
    throw new Error("새 비밀번호 확인이 일치하지 않습니다.");
  }

  const { data, error } = await supabaseAdmin
    .from("drivers")
    .select("*")
    .eq("name", session.name)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("직원 정보를 찾을 수 없습니다.");

  // SEC-1: 현재 비번도 해시 검증(레거시 평문은 폴백). 어차피 아래에서 새
  // 비번을 해시로 덮어쓰므로 여기서는 별도 업그레이드를 하지 않습니다.
  const current = await verifyPassword(
    currentPassword,
    (data as { password?: unknown }).password as string,
  );
  if (!current.ok) {
    throw new Error("현재 비밀번호가 올바르지 않습니다.");
  }

  const rank =
    ((data as { rank?: unknown }).rank as EmployeeRank | null) ?? null;
  const check = validatePasswordStrength(newPassword, rank);
  if (!check.ok) {
    throw new Error(check.error ?? "비밀번호 정책을 만족하지 않습니다.");
  }
  if (newPassword === currentPassword) {
    throw new Error("새 비밀번호가 기존 비밀번호와 동일합니다.");
  }

  const id = (data as { id: unknown }).id;
  const newHash = await hashPassword(newPassword); // SEC-1
  // 새 컬럼이 있으면 함께 갱신, 없으면(에러) password 만 갱신.
  const { error: upErr } = await supabaseAdmin
    .from("drivers")
    .update({
      password: newHash,
      password_changed_at: new Date().toISOString(),
      must_change_password: false,
    })
    .eq("id", id);
  if (upErr) {
    const { error: fbErr } = await supabaseAdmin
      .from("drivers")
      .update({ password: newHash })
      .eq("id", id);
    if (fbErr) throw new Error(fbErr.message);
  }

  revalidatePath("/");
  redirect("/");
}

// 관리자가 직원 비밀번호를 임시 비번으로 재설정 (ADMIN 전용).
export async function resetEmployeePassword(
  formData: FormData
): Promise<
  | { ok: true; name: string; tempPassword: string }
  | { ok: false; message: string }
> {
  try {
    await requireAdmin();
    const id = String(formData.get("id") ?? "");
    if (!id) return { ok: false, message: "직원 ID가 없습니다." };

    const { data: row, error: fetchErr } = await supabaseAdmin
      .from("drivers")
      .select("name")
      .eq("id", id)
      .maybeSingle();
    if (fetchErr) return { ok: false, message: fetchErr.message };
    if (!row) return { ok: false, message: "직원을 찾을 수 없습니다." };

    // 원문은 관리자에게 1회 전달하기 위해서만 메모리에 두고, DB 에는 해시만
    // 저장합니다(SEC-1). 이 값은 로그로 남기지 않습니다.
    const tempPassword = generateTempPassword();
    const tempHash = await hashPassword(tempPassword);

    // 새 컬럼이 있으면 함께 갱신, 없으면(에러) password 만 갱신.
    const { error: upErr } = await supabaseAdmin
      .from("drivers")
      .update({
        password: tempHash,
        must_change_password: true,
        password_changed_at: null,
      })
      .eq("id", id);
    if (upErr) {
      const { error: fbErr } = await supabaseAdmin
        .from("drivers")
        .update({ password: tempHash })
        .eq("id", id);
      if (fbErr) return { ok: false, message: fbErr.message };
    }

    revalidatePath("/admin");
    return {
      ok: true,
      name: String((row as { name: unknown }).name ?? ""),
      tempPassword,
    };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error
          ? e.message
          : "비밀번호 재설정 중 오류가 발생했습니다.",
    };
  }
}

// =====================================================================
// Settings (차량 정보 / 누적거리 — 차량 어플과 공유)
//   * settings 테이블은 (key, value) Key-Value 구조입니다.
//   * value 는 항상 text. 숫자 키는 읽을 때 Number, 쓸 때 String 변환.
// =====================================================================
// SEC-2: 로그인 필수 — 차량 정보·누적거리는 로그인 직원만 조회합니다.
export async function getSettings(): Promise<Settings | null> {
  await requireSession();
  const { data, error } = await supabaseAdmin
    .from("settings")
    .select("key, value");
  if (error) {
    // 테이블이 없거나 권한 부족 — 무시하고 null 반환
    return null;
  }
  if (!data || data.length === 0) return null;
  return settingsFromRows(
    data as Array<{ key?: unknown; value?: unknown }>
  );
}

// 단일 키 조회 (raw text)
async function getSettingValue(key: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from("settings")
    .select("value")
    .eq("key", key)
    .maybeSingle();
  if (error || !data) return null;
  const v = (data as { value: unknown }).value;
  return v == null ? null : String(v);
}

// 단일 키 저장 (없으면 insert, 있으면 update)
async function setSettingValue(key: string, value: string): Promise<void> {
  const { data: existing } = await supabaseAdmin
    .from("settings")
    .select("id")
    .eq("key", key)
    .maybeSingle();
  if (existing) {
    const { error } = await supabaseAdmin
      .from("settings")
      .update({ value })
      .eq("key", key);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabaseAdmin
      .from("settings")
      .insert({ key, value });
    if (error) throw new Error(error.message);
  }
}

// =====================================================================
// Driving logs (차량 운행 일지 — 차량 어플과 공유)
// =====================================================================
// SEC-2: 로그인 필수. supabaseAdmin 은 RLS 를 우회하므로, export 된 서버 액션은
//   상위 페이지 게이트와 별개로 여기서도 세션을 확인합니다(직접 호출 방어).
export async function getDrivingLog(id: string): Promise<DrivingLog | null> {
  const session = await requireSession();
  if (!id) return null;
  const { data, error } = await supabaseAdmin
    .from("driving_logs")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) return null;
  if (!data) return null;
  // 운행자 본인 또는 M0 만 — 활동 상세와 같은 기준(활동에서 만든 운행일지는 운행자 = 활동 작성자).
  const log = normalizeDrivingLog(data as Record<string, unknown>);
  if (log.driver !== session.name && !(await canViewOthersRecords())) return null;
  return log;
}

// =====================================================================
// Activities (외근 / 출장 / 국내연수 / 해외연수 / 교육)
// =====================================================================
function strOrNull(v: FormDataEntryValue | null): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
}

function numOrNull(v: FormDataEntryValue | null): number | null {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export async function createActivity(formData: FormData) {
  const session = await requireSession();

  const kindRaw = String(formData.get("kind") ?? "");
  if (!isActivityKind(kindRaw)) throw new Error("올바르지 않은 활동 유형입니다.");
  const kind = kindRaw;

  const author =
    session.kind === "employee"
      ? session.name
      : String(formData.get("author") ?? "").trim();
  if (!author) throw new Error("작성자를 확인해주세요.");

  const companion = formData
    .getAll("companion")
    .map((v) => String(v).trim())
    .filter((v) => v.length > 0);

  const purpose = String(formData.get("purpose") ?? "").trim();
  const content = String(formData.get("content") ?? "").trim();
  const result = String(formData.get("result") ?? "").trim();

  const start_date = strOrNull(formData.get("start_date"));
  const end_date = strOrNull(formData.get("end_date"));
  const location = strOrNull(formData.get("location"));
  const organization = strOrNull(formData.get("organization"));
  const city = strOrNull(formData.get("city"));
  const country = strOrNull(formData.get("country"));

  const transport_type = strOrNull(formData.get("transport_type"));
  const transport_cost = numOrNull(formData.get("transport_cost"));
  const accommodation =
    String(formData.get("accommodation") ?? "") === "on" ? true : null;
  const accommodation_cost = numOrNull(formData.get("accommodation_cost"));
  const training_cost = numOrNull(formData.get("training_cost"));

  const course_name = strOrNull(formData.get("course_name"));
  const visa_info = strOrNull(formData.get("visa_info"));
  const education_type = strOrNull(formData.get("education_type"));
  const instructor = strOrNull(formData.get("instructor"));
  const education_hours = numOrNull(formData.get("education_hours"));
  const attendees_count = numOrNull(formData.get("attendees_count"));

  if (!start_date) throw new Error("날짜를 입력해주세요.");
  if (!purpose) throw new Error("목적을 입력해주세요.");

  // ---------------------------------------------------------------
  // 차량 사용 시 driving_logs 자동 저장 (외근/출장 + 기관차량)
  // ---------------------------------------------------------------
  const usesVehicleLog =
    (kind === "outside_work" || kind === "business_trip") &&
    transport_type === "vehicle";

  let drivingLogId: string | null = null;
  let prevTotalMileage: number | null = null;

  if (usesVehicleLog) {
    // 출발지/도착지/확인자는 고정값. 출장지(location)는 위 활동 폼에서 입력한 값을 사용.
    const visitLocation = location;
    if (!visitLocation) {
      throw new Error("차량 사용 시 출장지를 입력해주세요.");
    }
    const totalDistance = numOrNull(formData.get("driving_total_distance"));

    if (totalDistance == null) {
      throw new Error("차량 사용 시 누적거리를 입력해주세요.");
    }

    // 직전 누적거리 조회 (settings.initial_mileage 키)
    const prevRaw = await getSettingValue("initial_mileage");
    prevTotalMileage = prevRaw != null ? Number(prevRaw) : 0;
    if (!Number.isFinite(prevTotalMileage)) prevTotalMileage = 0;
    if (totalDistance < prevTotalMileage) {
      throw new Error(
        `누적거리는 직전 운행(${prevTotalMileage.toLocaleString("ko-KR")}km)보다 작을 수 없습니다.`
      );
    }
    const distance = Math.max(0, totalDistance - prevTotalMileage);

    const drivingPurpose = [visitLocation, purpose].filter(Boolean).join(" ").trim();

    const { data: dlog, error: dlogErr } = await supabaseAdmin
      .from("driving_logs")
      .insert({
        driven_at: start_date,
        driver: author,
        purpose: drivingPurpose || purpose,
        departure: DEFAULT_DEPARTURE,
        waypoint: visitLocation,
        destination: DEFAULT_DEPARTURE,
        distance,
        total_distance: totalDistance,
        confirmed_by: DEFAULT_VEHICLE_CONFIRMER,
      })
      .select("id")
      .single();
    if (dlogErr) {
      throw new Error(`차량 운행 기록 저장 실패: ${dlogErr.message}`);
    }
    drivingLogId = dlog.id as string;

    // settings.initial_mileage 동기화 (차량 어플과 양방향 누적거리 공유)
    try {
      await setSettingValue("initial_mileage", String(totalDistance));
    } catch (e) {
      await supabaseAdmin.from("driving_logs").delete().eq("id", drivingLogId);
      const msg = e instanceof Error ? e.message : "알 수 없는 오류";
      throw new Error(`차량 누적거리 동기화 실패: ${msg}`);
    }
  }

  async function rollbackVehicle() {
    if (drivingLogId) {
      await supabaseAdmin.from("driving_logs").delete().eq("id", drivingLogId);
    }
    if (prevTotalMileage != null) {
      try {
        await setSettingValue("initial_mileage", String(prevTotalMileage));
      } catch {
        // 롤백 실패는 무시 (이미 에러 throw 중)
      }
    }
  }

  const photoFiles = formData
    .getAll("photos")
    .filter((v): v is File => v instanceof File);
  const receiptFiles = formData
    .getAll("receipts")
    .filter((v): v is File => v instanceof File);
  const certificateFiles = formData
    .getAll("certificate")
    .filter((v): v is File => v instanceof File);
  if (photoFiles.length > 5) {
    throw new Error("사진자료는 최대 5장까지 업로드할 수 있습니다.");
  }

  let photos: string[] = [];
  let receipts: string[] = [];
  let certificate: string[] = [];
  try {
    [photos, receipts, certificate] = await Promise.all([
      uploadFiles(STORAGE_BUCKET_PHOTOS, photoFiles),
      uploadFiles(STORAGE_BUCKET_RECEIPTS, receiptFiles),
      uploadFiles(STORAGE_BUCKET_RECEIPTS, certificateFiles),
    ]);
  } catch (e) {
    await rollbackVehicle();
    throw e;
  }

  const { data, error } = await supabaseAdmin
    .from("activities")
    .insert({
      // DB column is `activity_type`
      activity_type: kind,
      author,
      companion,
      purpose,
      content,
      result,
      photos,
      receipts,
      certificate,
      start_date,
      end_date,
      location,
      organization,
      city,
      country,
      transport_type,
      transport_cost,
      accommodation,
      accommodation_cost,
      training_cost,
      course_name,
      visa_info,
      education_type,
      instructor,
      education_hours,
      attendees_count,
      driving_log_id: drivingLogId,
    })
    .select("id")
    .single();
  if (error) {
    // 트랜잭션 처리: 활동 저장 실패 시 운행 기록 + 누적거리 롤백
    await rollbackVehicle();
    throw new Error(error.message);
  }

  revalidatePath("/");
  revalidatePath("/admin");
  redirect(`/activities/${data.id}`);
}

// =====================================================================
// 활동 수정 (레거시 활동일지)
//   * 권한: 작성자 본인만. 관장·부장도 다른 직원 활동은 보기만 합니다(getActivity).
//     화면의 [수정] 버튼·수정 화면도 같은 기준이고, 서버에서 다시 검증합니다.
//   * 수정 대상이 아닌 것: 활동 유형(activity_type)·작성자(author)·차량
//     운행일지(driving_logs)·누적거리(settings.initial_mileage).
//     → 운행일지가 연결된 활동은 이동수단도 잠급니다(폼·서버 양쪽).
//   * 실패는 throw 대신 { ok:false, message } 로 돌려 화면에 이유를 노출합니다.
// =====================================================================
export type ActivityUpdateResult = { ok: true } | { ok: false; message: string };

export async function updateActivity(
  formData: FormData
): Promise<ActivityUpdateResult> {
  // 성공 시 새로 올린 파일 URL — DB 저장 실패 시 되돌리기 위해 바깥에 둡니다.
  let uploadedPhotos: string[] = [];
  let uploadedReceipts: string[] = [];
  let uploadedCertificate: string[] = [];

  try {
    const session = await getSession();
    if (!session) return { ok: false, message: "로그인이 필요합니다." };

    const id = String(formData.get("id") ?? "").trim();
    if (!id) return { ok: false, message: "수정할 활동 ID가 없습니다." };

    const { data: row, error: fetchErr } = await supabaseAdmin
      .from("activities")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (fetchErr) return { ok: false, message: fetchErr.message };
    if (!row) return { ok: false, message: "수정할 활동을 찾을 수 없습니다." };

    // 권한 재검증 — 작성자 본인만(관리자 예외 없음).
    const owner = (row as { author: string }).author;
    if (owner !== session.name) {
      return { ok: false, message: "본인 활동만 수정할 수 있습니다." };
    }

    // 유형은 바꾸지 않습니다 — 저장된 값이 정상인지만 확인.
    const kindRaw = String((row as { activity_type: string }).activity_type);
    if (!isActivityKind(kindRaw)) {
      return { ok: false, message: "올바르지 않은 활동 유형입니다." };
    }
    const kind = kindRaw;
    const prev = normalizeActivity(row as Record<string, unknown>);

    // 폼이 유형별로 감추는 칸은 제출되지 않습니다. 감춰진 칸까지 null 로
    //   덮어써 기존 값을 날리지 않도록, 보이는 칸만 폼 값으로 바꿉니다.
    const shows = {
      end_date:
        kind === "business_trip" ||
        kind === "domestic_training" ||
        kind === "overseas_training",
      location: kind !== "overseas_training",
      countryCity: kind === "overseas_training",
      organization:
        kind === "domestic_training" || kind === "overseas_training",
      course_name:
        kind === "domestic_training" || kind === "overseas_training",
      visa_info: kind === "overseas_training",
      transport: kind === "outside_work" || kind === "business_trip",
      accommodation: kind === "business_trip",
      accommodation_cost:
        kind === "business_trip" || kind === "overseas_training",
      training_cost:
        kind === "domestic_training" || kind === "overseas_training",
      education: kind === "education",
    };
    const pick = <T,>(visible: boolean, next: T, kept: T): T =>
      visible ? next : kept;

    const companion = formData
      .getAll("companion")
      .map((v) => String(v).trim())
      .filter((v) => v.length > 0);

    const purpose = String(formData.get("purpose") ?? "").trim();
    const content = String(formData.get("content") ?? "").trim();
    const result = String(formData.get("result") ?? "").trim();

    const start_date = strOrNull(formData.get("start_date"));
    if (!start_date) return { ok: false, message: "날짜를 입력해주세요." };
    if (!purpose) return { ok: false, message: "목적을 입력해주세요." };

    const end_date = pick(
      shows.end_date,
      strOrNull(formData.get("end_date")),
      prev.end_date
    );
    const location = pick(
      shows.location,
      strOrNull(formData.get("location")),
      prev.location
    );
    const city = pick(
      shows.countryCity,
      strOrNull(formData.get("city")),
      prev.city
    );
    const country = pick(
      shows.countryCity,
      strOrNull(formData.get("country")),
      prev.country
    );
    const organization = pick(
      shows.organization,
      strOrNull(formData.get("organization")),
      prev.organization
    );
    const course_name = pick(
      shows.course_name,
      strOrNull(formData.get("course_name")),
      prev.course_name
    );
    const visa_info = pick(
      shows.visa_info,
      strOrNull(formData.get("visa_info")),
      prev.visa_info
    );

    // 이동수단 — 운행일지가 연결돼 있으면(= 폼에서도 잠김) 기존 값을 그대로 둡니다.
    const transportRaw = strOrNull(formData.get("transport_type"));
    const transport_type =
      prev.driving_log_id != null || !shows.transport
        ? prev.transport_type
        : transportRaw != null &&
          (TRANSPORT_VALUES as string[]).includes(transportRaw)
        ? (transportRaw as TransportType)
        : null;

    const transport_cost = numOrNull(formData.get("transport_cost"));
    const accommodation = pick(
      shows.accommodation,
      String(formData.get("accommodation") ?? "") === "on" ? true : null,
      prev.accommodation
    );
    const accommodation_cost = pick(
      shows.accommodation_cost,
      numOrNull(formData.get("accommodation_cost")),
      prev.accommodation_cost
    );
    const training_cost = pick(
      shows.training_cost,
      numOrNull(formData.get("training_cost")),
      prev.training_cost
    );

    const education_type = pick(
      shows.education,
      strOrNull(formData.get("education_type")),
      prev.education_type
    );
    const instructor = pick(
      shows.education,
      strOrNull(formData.get("instructor")),
      prev.instructor
    );
    const education_hours = pick(
      shows.education,
      numOrNull(formData.get("education_hours")),
      prev.education_hours
    );
    const attendees_count = pick(
      shows.education,
      numOrNull(formData.get("attendees_count")),
      prev.attendees_count
    );

    // -----------------------------------------------------------------
    // 첨부파일 — "남길 기존 파일(keep_*) + 새로 올린 파일".
    //   keep 목록에서 빠진 기존 파일은 저장 성공 후 Storage 에서도 지웁니다.
    // -----------------------------------------------------------------
    const prevPhotos = prev.photos;
    const prevReceipts = prev.receipts;
    const prevCertificate = prev.certificate;

    const keepOf = (field: string, prev: string[]) => {
      const sent = formData.getAll(field).map((v) => String(v));
      return prev.filter((u) => sent.includes(u));
    };
    const keptPhotos = keepOf("keep_photos", prevPhotos);
    const keptReceipts = keepOf("keep_receipts", prevReceipts);
    const keptCertificate = keepOf("keep_certificate", prevCertificate);

    const filesOf = (field: string) =>
      formData
        .getAll(field)
        .filter((v): v is File => v instanceof File && v.size > 0);
    const photoFiles = filesOf("photos");
    const receiptFiles = filesOf("receipts");
    const certificateFiles = filesOf("certificate");

    if (keptPhotos.length + photoFiles.length > 5) {
      return {
        ok: false,
        message: "사진자료는 최대 5장까지 업로드할 수 있습니다.",
      };
    }

    try {
      [uploadedPhotos, uploadedReceipts, uploadedCertificate] =
        await Promise.all([
          uploadFiles(STORAGE_BUCKET_PHOTOS, photoFiles),
          uploadFiles(STORAGE_BUCKET_RECEIPTS, receiptFiles),
          uploadFiles(STORAGE_BUCKET_RECEIPTS, certificateFiles),
        ]);
    } catch (e) {
      return {
        ok: false,
        message: e instanceof Error ? e.message : "파일 업로드에 실패했습니다.",
      };
    }

    const photos = [...keptPhotos, ...uploadedPhotos];
    const receipts = [...keptReceipts, ...uploadedReceipts];
    const certificate = [...keptCertificate, ...uploadedCertificate];

    const { error: updErr } = await supabaseAdmin
      .from("activities")
      .update({
        // activity_type(유형)·author(작성자)·driving_log_id 는 건드리지 않습니다.
        companion,
        purpose,
        content,
        result,
        photos,
        receipts,
        certificate,
        start_date,
        end_date,
        location,
        organization,
        city,
        country,
        transport_type,
        transport_cost,
        accommodation,
        accommodation_cost,
        training_cost,
        course_name,
        visa_info,
        education_type,
        instructor,
        education_hours,
        attendees_count,
      })
      .eq("id", id);

    if (updErr) {
      // 저장 실패 — 이번에 새로 올린 파일은 고아가 되므로 정리합니다.
      await removeUploaded(uploadedPhotos, uploadedReceipts, uploadedCertificate);
      return { ok: false, message: updErr.message };
    }

    // 저장 성공 후에야 제거된 기존 파일을 Storage 에서 지웁니다.
    await removeUploaded(
      prevPhotos.filter((u) => !keptPhotos.includes(u)),
      prevReceipts.filter((u) => !keptReceipts.includes(u)),
      prevCertificate.filter((u) => !keptCertificate.includes(u))
    );

    revalidatePath("/");
    revalidatePath("/admin");
    revalidatePath("/activities");
    revalidatePath(`/activities/${id}`);
    return { ok: true };
  } catch (e) {
    await removeUploaded(uploadedPhotos, uploadedReceipts, uploadedCertificate);
    return {
      ok: false,
      message: e instanceof Error ? e.message : "저장 중 오류가 발생했습니다.",
    };
  }
}

// Storage 정리 헬퍼 — photos 는 사진 버킷, receipts/certificate 는 영수증 버킷.
async function removeUploaded(
  photoUrls: string[],
  receiptUrls: string[],
  certificateUrls: string[]
) {
  const photoKeys = photoUrls
    .map((u) => extractStorageKey(u, STORAGE_BUCKET_PHOTOS))
    .filter((k): k is string => !!k);
  const receiptKeys = [...receiptUrls, ...certificateUrls]
    .map((u) => extractStorageKey(u, STORAGE_BUCKET_RECEIPTS))
    .filter((k): k is string => !!k);
  if (photoKeys.length > 0) {
    await supabaseAdmin.storage.from(STORAGE_BUCKET_PHOTOS).remove(photoKeys);
  }
  if (receiptKeys.length > 0) {
    await supabaseAdmin.storage.from(STORAGE_BUCKET_RECEIPTS).remove(receiptKeys);
  }
}

export async function listActivities(opts?: {
  month?: string;
  kind?: ActivityKind | "";
  author?: string;
}): Promise<Activity[]> {
  const session = await getSession();
  if (!session) return [];

  let query = supabaseAdmin
    .from("activities")
    .select("*")
    .order("start_date", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false });

  if (session.kind === "employee") {
    query = query.eq("author", session.name);
  } else if (opts?.author) {
    query = query.eq("author", opts.author);
  }

  if (opts?.kind) {
    query = query.eq("activity_type", opts.kind);
  }

  if (opts?.month && /^\d{4}-\d{2}$/.test(opts.month)) {
    const [y, m] = opts.month.split("-").map(Number);
    const start = `${opts.month}-01`;
    const endDate = new Date(Date.UTC(y, m, 1));
    const end = endDate.toISOString().slice(0, 10);
    query = query.gte("start_date", start).lt("start_date", end);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) =>
    normalizeActivity(row as Record<string, unknown>)
  );
}

// 활동일지 목록 한 페이지 — 2026-12 페이지 넘김(?kind·?month·?page·?size).
//   정렬·본인 범위는 listActivities 와 같고(직원은 본인 것만), 그 페이지만 읽습니다.
//   월 선택 칸에 쓸 '활동이 있는 달' 목록은 시작일 한 칸만 따로 읽습니다.
export async function listActivityPage(
  opts: { month?: string; kind?: string; page?: string; size?: string },
): Promise<{
  rows: Activity[];
  total: number;
  page: number;
  size: number;
  months: string[];
}> {
  const session = await getSession();
  const pp = parsePageParams({ page: opts.page, size: opts.size });
  if (!session) return { rows: [], total: 0, page: 1, size: pp.size, months: [] };
  const kind = (ACTIVITY_KINDS as readonly string[]).includes(opts.kind ?? "") ? (opts.kind as string) : "";
  const month = opts.month && /^\d{4}-\d{2}$/.test(opts.month) ? opts.month : "";

  const mine = <T,>(q: T): T =>
    session.kind === "employee"
      ? ((q as unknown as { eq: (c: string, v: string) => unknown }).eq("author", session.name) as T)
      : q;

  const [res, monthRows] = await Promise.all([
    fetchPage<Record<string, unknown>>(pp, (from, to) => {
      let q = mine(
        supabaseAdmin
          .from("activities")
          .select("*", { count: "exact" })
          .order("start_date", { ascending: false, nullsFirst: false })
          .order("created_at", { ascending: false })
          .order("id", { ascending: false }),
      );
      if (kind) q = q.eq("activity_type", kind);
      if (month) {
        const [y, m] = month.split("-").map(Number);
        const end = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
        q = q.gte("start_date", `${month}-01`).lt("start_date", end);
      }
      return q.range(from, to) as unknown as PromiseLike<{
        data: Record<string, unknown>[] | null;
        count: number | null;
        error: { message: string; code?: string } | null;
      }>;
    }),
    mine(supabaseAdmin.from("activities").select("start_date").not("start_date", "is", null)),
  ]);
  if (monthRows.error) throw new Error(monthRows.error.message);
  const months = [
    ...new Set(
      ((monthRows.data ?? []) as { start_date: string | null }[])
        .map((r) => (r.start_date ?? "").slice(0, 7))
        .filter((v) => /^\d{4}-\d{2}$/.test(v)),
    ),
  ].sort().reverse();
  return {
    rows: res.rows.map((row) => normalizeActivity(row)),
    total: res.total,
    page: res.page,
    size: res.size,
    months,
  };
}

export async function getActivity(id: string): Promise<Activity | null> {
  const session = await getSession();
  if (!session) return null;

  const { data, error } = await supabaseAdmin
    .from("activities")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;

  // 본인 활동 또는 M0(관장·부장·master) 보기. 수정·삭제 권한은 따로 봅니다.
  const a = normalizeActivity(data as Record<string, unknown>);
  if (a.author !== session.name && !(await canViewOthersRecords())) return null;
  return a;
}

export async function deleteActivity(formData: FormData) {
  const session = await requireSession();
  const id = String(formData.get("id") ?? "");
  if (!id) throw new Error("삭제할 항목 ID가 없습니다.");

  const { data: row, error: fetchErr } = await supabaseAdmin
    .from("activities")
    .select("author, photos, receipts, certificate, driving_log_id")
    .eq("id", id)
    .maybeSingle();
  if (fetchErr) throw new Error(fetchErr.message);
  if (!row) throw new Error("삭제할 활동을 찾을 수 없습니다.");

  // 권한: 본인 활동, 또는 관리자 화면(/admin) 표의 [삭제] — 관장·master 예외는 그 화면용.
  //   활동 상세 화면의 [삭제] 버튼은 작성자에게만 보입니다(ActivityDetail).
  const canManageAll = await isManagerAdmin();
  if (!canManageAll && (row as { author: string }).author !== session.name) {
    throw new Error("본인 활동만 삭제할 수 있습니다.");
  }

  const photoKeys = toStringArray(row.photos)
    .map((u) => extractStorageKey(u, STORAGE_BUCKET_PHOTOS))
    .filter((k): k is string => !!k);
  const receiptKeys = [
    ...toStringArray(row.receipts),
    ...toStringArray(row.certificate),
  ]
    .map((u) => extractStorageKey(u, STORAGE_BUCKET_RECEIPTS))
    .filter((k): k is string => !!k);

  if (photoKeys.length > 0) {
    await supabaseAdmin.storage.from(STORAGE_BUCKET_PHOTOS).remove(photoKeys);
  }
  if (receiptKeys.length > 0) {
    await supabaseAdmin.storage.from(STORAGE_BUCKET_RECEIPTS).remove(receiptKeys);
  }

  const { error } = await supabaseAdmin.from("activities").delete().eq("id", id);
  if (error) throw new Error(error.message);

  // 연결된 운행 기록 동시 삭제 (소유자만; 운행자가 본인일 때)
  const drivingLogId = (row as { driving_log_id: string | null })
    .driving_log_id;
  if (drivingLogId) {
    if (canManageAll) {
      await supabaseAdmin.from("driving_logs").delete().eq("id", drivingLogId);
    } else {
      await supabaseAdmin
        .from("driving_logs")
        .delete()
        .eq("id", drivingLogId)
        .eq("driver", session.name);
    }
  }

  revalidatePath("/");
  revalidatePath("/admin");
}

// =====================================================================
// Admin stats v2 (activities)
// =====================================================================
export type ActivityAdminStats = {
  total: number;
  thisMonth: number;
  thisMonthCost: number;
  uniqueAuthors: number;
  byKind: { kind: ActivityKind; count: number }[];
  byAuthor: { name: string; count: number }[];
  recent: {
    id: string;
    kind: ActivityKind;
    location: string | null;
    start_date: string | null;
    author: string;
  }[];
};

export async function getActivityAdminStats(): Promise<ActivityAdminStats> {
  await requireAdmin();

  const { data, error } = await supabaseAdmin
    .from("activities")
    .select(
      "id, activity_type, start_date, location, author, transport_cost, accommodation_cost, training_cost, created_at"
    )
    .order("start_date", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  const rows = data ?? [];

  const monthStart = todayMonthStartKR();
  let thisMonth = 0;
  let thisMonthCost = 0;
  const kindCount = new Map<ActivityKind, number>();
  const authorCount = new Map<string, number>();
  const uniqueAuthors = new Set<string>();
  for (const r of rows) {
    const sd = (r.start_date as string | null) ?? "";
    const isThisMonth = sd && sd >= monthStart;
    if (isThisMonth) {
      thisMonth += 1;
      thisMonthCost +=
        (Number(r.transport_cost) || 0) +
        (Number(r.accommodation_cost) || 0) +
        (Number(r.training_cost) || 0);
    }
    const k = r.activity_type as ActivityKind;
    if (k) kindCount.set(k, (kindCount.get(k) ?? 0) + 1);
    const t = r.author as string;
    if (t) {
      authorCount.set(t, (authorCount.get(t) ?? 0) + 1);
      uniqueAuthors.add(t);
    }
  }

  const byKind = ACTIVITY_KINDS.map((kind) => ({
    kind,
    count: kindCount.get(kind) ?? 0,
  }));

  const byAuthor = [...authorCount.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, count]) => ({ name, count }));

  const recent = rows.slice(0, 5).map((r) => ({
    id: r.id as string,
    kind: r.activity_type as ActivityKind,
    location: (r.location as string | null) ?? null,
    start_date: (r.start_date as string | null) ?? null,
    author: r.author as string,
  }));

  return {
    total: rows.length,
    thisMonth,
    thisMonthCost,
    uniqueAuthors: uniqueAuthors.size,
    byKind,
    byAuthor,
    recent,
  };
}
