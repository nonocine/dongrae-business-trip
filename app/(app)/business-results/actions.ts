"use server";

import { revalidatePath } from "next/cache";
import { getSession, isManagerAdmin } from "@/app/actions";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { kstTodayYmd } from "@/lib/trainings";
import {
  fetchRecentInstagramMedia,
  INSTAGRAM_EXPIRED,
  InstagramTokenError,
  isInstagramConfigured,
  type InstagramMedia,
} from "@/lib/instagramApi";
import { currentInstagramToken } from "@/lib/instagramToken";
import { fetchNaverBlogFeed } from "@/lib/naverBlogApi";
import { fetchHomepageNewsFeed } from "@/lib/homepageNewsApi";
import { kstYmdFromIso, promotionContent } from "@/lib/promotionImport";
import {
  isTrainingPeriodValid,
  resolveTrainingEnd,
} from "@/lib/staffTraining";
import { loadBusinessResultRows } from "@/lib/businessResultsData";
import {
  RESULT_NUMBER_FIELDS,
  deleteBusinessResultRow,
  normalizeDetailRows,
  replaceResultDetailRows,
  writeBusinessResultRow,
  type ResultDetailInput,
} from "@/lib/businessResultsWrite";
import {
  RENTAL_LINK_TABLE,
  RENTAL_SOURCE_TYPE,
  formatRentalSyncSummary,
  parseRentalSourceKey,
  syncRentalToBusinessResults,
  type RentalLink,
  type RentalResultSyncSummary,
  type RentalSnapshot,
} from "@/lib/businessRentalSync";
import { RENTAL_TABLE } from "@/lib/rental";
import {
  isAudienceSplitOnly,
  splitFromRow,
  splitNeedsCheck,
} from "@/lib/rentalResultContent";
import {
  VISIT_SOURCE_TYPE,
  formatVisitSyncSummary,
  parseVisitSourceKey,
  syncVisitsToBusinessResults,
} from "@/lib/businessVisitSync";
import { emptyRentalSyncSummary } from "@/lib/businessRentalSync";
import { runRentalSync } from "@/lib/rentalSync";

// 자동 반입 행(홈페이지 대관·기관방문) — 사람이 숫자·세부행을 고치면 manual_override 로 표시해
//   다음 동기화가 덮지 않게 합니다(같은 규칙).
const AUTO_SOURCE_TYPES = new Set<string>([RENTAL_SOURCE_TYPE, VISIT_SOURCE_TYPE]);
const isAutoSource = (t: unknown) => typeof t === "string" && AUTO_SOURCE_TYPES.has(t);
import { insertProgramRow, updateProgramRow } from "@/lib/businessProgramAdmin";
import {
  canManageBusinessPrograms,
  resolveBusinessProgramEditor,
} from "@/lib/businessProgramAccess";
import { loadProgramRow, writeProgramAudit } from "@/lib/businessProgramAudit";


export type BusinessResult = {
  id: string;
  report_year: number;
  report_month: number;
  category: string;
  program_id: string | null;
  program_name: string;
  manager_name: string;
  sessions: number;
  operating_days: number;
  participants: number;
  participants_youth: number;
  participants_other: number;
  attendance: number;
  attendance_youth: number;
  attendance_other: number;
  youth_uses: number;
  other_uses: number;
  // 입력란·문서 출력은 없앴지만 컬럼과 과거 값은 그대로 보존합니다
  //   (evaluation 김혜지 8/18, summary 이민정 8/25).
  summary: string;
  evaluation: string;
  status: "draft" | "submitted";
  author_name: string;
  updated_at: string;
  // 홈페이지 대관 자동 반입 — source_type='rental' 이면 자동 행.
  //   manual_override=true 면 사람이 숫자를 고친 행이라 동기화가 덮지 않고,
  //   source_snapshot 에 홈페이지 기준 값만 남깁니다(lib/businessRentalSync).
  source_type: string | null;
  manual_override: boolean;
  source_snapshot: RentalSnapshot | null;
  source_synced_at: string | null;
};

export type PromotionResult = {
  id: string;
  report_year: number;
  report_month: number;
  activity_date: string;
  category: string;
  // 홍보내용 — 예전의 '제목 + 설명' 이 합쳐진 한 칸입니다(김민정 9/16). 여러 줄이
  //   들어올 수 있고, description 컬럼은 더 이상 읽지도 쓰지도 않습니다.
  title: string;
  count: number;
  url: string;
  // 결과물 — 웹포스터·활동 사진·카드뉴스 등. 선택 입력이라 비어 있을 수 있고,
  //   자동 수집 행은 항상 비어 있습니다.
  deliverable: string | null;
  author_name: string;
  // 'manual' = 사람이 입력, 'auto' = [가져오기] 로 수집(인스타그램·블로그).
  //   auto 행은 아무 직원이나 지울 수 있습니다(deletePromotion 참고).
  source: string;
};

// 사업명·세부사업명 레지스트리(등록제) — 자유 입력 표기 불일치 방지.
export type BusinessCategory = {
  id: string;
  name: string;
  sort_order: number;
  is_active: boolean;
};

export type BusinessProgram = {
  id: string;
  category_id: string;
  name: string;
  sort_order: number;
  is_active: boolean;
};

export type ProgramRegistry = {
  configured: boolean; // 레지스트리 테이블 적용 여부
  categories: BusinessCategory[];
  programs: BusinessProgram[];
};

// 사업별 세부입력 — 일자형(date) / 회차형(session).
export type ResultDetail = {
  id: string;
  result_id: string;
  entry_type: "date" | "session";
  entry_date: string | null;
  session_no: number | null;
  session_days: number | null;
  content: string;
  participants_youth: number;
  participants_other: number;
  room_youth: number;
  room_other: number;
  sort_order: number;
};

// 동전PAY — 건별이 아닌 월 합계 1행(월 × 구분 × 사용처).
export type CoinPayResult = {
  id: string;
  report_year: number;
  report_month: number;
  entry_type: "적립" | "차감";
  place: string;
  headcount: number;
  amount: number;
  note: string;
  author_name: string;
};

// 종사자 교육 — 의무교육 반입(mandatory) + 외부 연수·기타(manual).
export type StaffTrainingResult = {
  id: string;
  report_year: number;
  report_month: number;
  // 교육 기간 — training_date 가 시작일, training_end_date 가 종료일입니다.
  //   하루 교육은 두 값이 같습니다(activities 패턴, 플래그 없음).
  training_date: string;
  training_end_date: string;
  staff_name: string;
  training_name: string;
  location: string;
  organizer: string;
  hours: string;
  source: "mandatory" | "manual";
  author_name: string;
};

export type BusinessResultsData = {
  configured: boolean;
  isAdmin: boolean;
  // 프로그램 관리 탭·분야/대관 연결 설정 — 관장·부장·master·business_admin 직무.
  canManagePrograms: boolean;
  // 프로그램 조회·등록·수정(이름·정렬) — 재직 직원(drivers.is_active) 누구나.
  canEditPrograms: boolean;
  results: BusinessResult[];
  promotions: PromotionResult[];
  registry: ProgramRegistry;
  detailsConfigured: boolean;
  details: ResultDetail[];
  coinPayConfigured: boolean;
  coinPay: CoinPayResult[];
  coinPayCumulative: number; // 센터 전체 누적(조회 기간과 무관)
  staffTrainingConfigured: boolean;
  staffTrainings: StaffTrainingResult[];
  // 홈페이지 대관 연결 — 사업 관리 화면(관리자)에서만 읽습니다.
  rentalLinks?: RentalLink[];
  // 인스타그램 가져오기 버튼을 띄울지 — 토큰이 있을 때만 true.
  //   선택 필드라 옛 응답 경로(테이블 미적용 등)에서는 버튼이 나오지 않습니다.
  instagramConfigured?: boolean;
};

const EMPTY_REGISTRY: ProgramRegistry = {
  configured: false,
  categories: [],
  programs: [],
};

function asInt(value: FormDataEntryValue | null, min = 0) {
  const parsed = Number.parseInt(String(value ?? "0"), 10);
  return Number.isFinite(parsed) ? Math.max(min, parsed) : min;
}

function tableMissing(error: { code?: string; message?: string } | null) {
  return error?.code === "42P01" || error?.message?.includes("schema cache");
}

async function requireUser() {
  const session = await getSession();
  if (!session) throw new Error("로그인이 필요합니다.");
  // SEC-3b: 관리자 판정은 구글 관장·master 기준(공유비번 세션 제거).
  return {
    name: session.name,
    isAdmin: await isManagerAdmin(),
  };
}

// 레지스트리 관리(분야·사업 등록/수정)·대관 연결 — 프로그램 관리 권한
//   (관장·부장 등 M0 · master · business_admin 직무, lib/businessProgramAccess).
async function requireProgramManager() {
  const user = await requireUser();
  if (!(await canManageBusinessPrograms()))
    throw new Error("프로그램 관리 권한이 없습니다.");
  return user;
}

// 프로그램 등록·수정(이름·정렬) — 재직 직원(drivers.is_active) 누구나(#08).
async function requireProgramEditor() {
  const actor = await resolveBusinessProgramEditor();
  if (!actor)
    throw new Error("재직 중인 직원만 프로그램을 등록·수정할 수 있습니다.");
  return actor;
}

// 실적 행 정규화(toBusinessResult)·기간 조회는 lib/businessResultsData 단일 출처(MCP 와 공유).

// 레지스트리 조회 — 미적용(42P01)이면 configured=false 로 우아하게 폴백합니다.
async function loadRegistry(): Promise<ProgramRegistry> {
  const [categoryQuery, programQuery] = await Promise.all([
    supabaseAdmin
      .from("business_categories")
      .select("id,name,sort_order,is_active")
      .order("sort_order")
      .order("name"),
    supabaseAdmin
      .from("business_programs")
      .select("id,category_id,name,sort_order,is_active")
      .order("sort_order")
      .order("name"),
  ]);
  if (tableMissing(categoryQuery.error) || tableMissing(programQuery.error)) {
    return EMPTY_REGISTRY;
  }
  if (categoryQuery.error) throw new Error(categoryQuery.error.message);
  if (programQuery.error) throw new Error(programQuery.error.message);
  return {
    configured: true,
    categories: (categoryQuery.data ?? []) as BusinessCategory[],
    programs: (programQuery.data ?? []) as BusinessProgram[],
  };
}

async function loadDetails(resultIds: string[]): Promise<{
  configured: boolean;
  details: ResultDetail[];
}> {
  if (resultIds.length === 0) return { configured: true, details: [] };
  const { data, error } = await supabaseAdmin
    .from("business_result_details")
    .select("*")
    .in("result_id", resultIds)
    .order("sort_order");
  if (tableMissing(error)) return { configured: false, details: [] };
  if (error) throw new Error(error.message);
  return { configured: true, details: (data ?? []) as ResultDetail[] };
}

// 동전PAY — 기간 행 + "최종 금액(센터 전체 누적)".
//   누적은 조회 기간과 무관하게 테이블 전체에서 적립 − 차감 으로 산출합니다.
async function loadCoinPay(
  year: number,
  startMonth: number,
  endMonth: number,
): Promise<{
  configured: boolean;
  rows: CoinPayResult[];
  cumulative: number;
}> {
  const [periodQuery, allQuery] = await Promise.all([
    supabaseAdmin
      .from("coin_pay_results")
      .select("*")
      .eq("report_year", year)
      .gte("report_month", startMonth)
      .lte("report_month", endMonth)
      .order("report_month")
      .order("entry_type")
      .order("place"),
    supabaseAdmin.from("coin_pay_results").select("entry_type,amount"),
  ]);
  if (tableMissing(periodQuery.error) || tableMissing(allQuery.error))
    return { configured: false, rows: [], cumulative: 0 };
  if (periodQuery.error) throw new Error(periodQuery.error.message);
  if (allQuery.error) throw new Error(allQuery.error.message);
  const cumulative = (
    (allQuery.data ?? []) as { entry_type: string; amount: number }[]
  ).reduce(
    (sum, r) => sum + (r.entry_type === "차감" ? -1 : 1) * Number(r.amount ?? 0),
    0,
  );
  return {
    configured: true,
    rows: (periodQuery.data ?? []) as CoinPayResult[],
    cumulative,
  };
}

async function loadStaffTrainings(
  year: number,
  startMonth: number,
  endMonth: number,
): Promise<{ configured: boolean; rows: StaffTrainingResult[] }> {
  const { data, error } = await supabaseAdmin
    .from("staff_training_results")
    .select("*")
    .eq("report_year", year)
    .gte("report_month", startMonth)
    .lte("report_month", endMonth)
    .order("training_date");
  if (tableMissing(error)) return { configured: false, rows: [] };
  if (error) throw new Error(error.message);
  return { configured: true, rows: (data ?? []) as StaffTrainingResult[] };
}

export async function getBusinessResultsData(
  year: number,
  startMonth: number,
  endMonth = startMonth,
): Promise<BusinessResultsData> {
  const session = await getSession();
  if (!session)
    return {
      configured: false,
      isAdmin: false,
      canManagePrograms: false,
      canEditPrograms: false,
      results: [],
      promotions: [],
      registry: EMPTY_REGISTRY,
      detailsConfigured: false,
      details: [],
      coinPayConfigured: false,
      coinPay: [],
      coinPayCumulative: 0,
      staffTrainingConfigured: false,
      staffTrainings: [],
    };
  const [isAdmin, canManagePrograms, programEditor] = await Promise.all([
    isManagerAdmin(),
    canManageBusinessPrograms(),
    resolveBusinessProgramEditor(),
  ]);
  const canEditPrograms = programEditor !== null;

  const [rows, registry, coinPay, staff] =
    await Promise.all([
      loadBusinessResultRows(year, startMonth, endMonth),
      loadRegistry(),
      loadCoinPay(year, startMonth, endMonth),
      loadStaffTrainings(year, startMonth, endMonth),
    ]);

  if (!rows.configured) {
    return {
      configured: false,
      isAdmin,
      canManagePrograms,
      canEditPrograms,
      results: [],
      promotions: [],
      registry,
      detailsConfigured: false,
      details: [],
      coinPayConfigured: coinPay.configured,
      coinPay: coinPay.rows,
      coinPayCumulative: coinPay.cumulative,
      staffTrainingConfigured: staff.configured,
      staffTrainings: staff.rows,
    };
  }
  const results = rows.results;
  const [detailData, rentalLinks] = await Promise.all([
    loadDetails(results.map((r) => r.id)),
    canManagePrograms ? loadRentalLinks() : Promise.resolve([] as RentalLink[]),
  ]);

  return {
    configured: true,
    isAdmin,
    canManagePrograms,
    canEditPrograms,
    results,
    promotions: rows.promotions,
    registry,
    detailsConfigured: detailData.configured,
    details: detailData.details,
    coinPayConfigured: coinPay.configured,
    coinPay: coinPay.rows,
    coinPayCumulative: coinPay.cumulative,
    staffTrainingConfigured: staff.configured,
    staffTrainings: staff.rows,
    rentalLinks,
    instagramConfigured: isInstagramConfigured(),
  };
}

// 프로그램 실적 저장(등록·수정).
//   * 수정 권한 — 로그인 직원이면 누구나. 사업실적은 센터 전체의 협업 자산이고
//     담당자가 수시로 바뀌어, 작성자만 고칠 수 있으면 담당 교체·인수인계 때마다
//     막힙니다(관장 확정 2026-09). 삭제는 종전대로 작성자 본인·관리자만입니다.
//   * 오류는 throw 하지 않고 { ok:false, message } 로 돌려줍니다 — 서버 액션에서
//     throw 하면 프로덕션 Next.js 가 메시지를 감춰(“An error occurred in the
//     Server Components render…”) 사용자가 사유를 알 수 없습니다.
export async function saveBusinessResult(
  formData: FormData,
): Promise<ActionResult> {
  try {
    const user = await requireUser();
    const id = String(formData.get("id") ?? "").trim();

    // 드롭다운 선택이면 등록된 이름을 정본으로 사용하고, 직접 입력이면 program_id = null.
    const programId = String(formData.get("program_id") ?? "").trim();
    let programName = String(formData.get("program_name") ?? "").trim();
    if (programId) {
      const { data, error } = await supabaseAdmin
        .from("business_programs")
        .select("name")
        .eq("id", programId)
        .maybeSingle();
      if (!error && data) programName = String((data as { name: string }).name);
    }
    if (!programName) return { ok: false, message: "사업명을 입력해주세요." };

    const participantsYouth = asInt(formData.get("participants_youth"));
    const participantsOther = asInt(formData.get("participants_other"));
    const attendanceYouth = asInt(formData.get("attendance_youth"));
    const attendanceOther = asInt(formData.get("attendance_other"));

    const payload = {
      report_year: asInt(formData.get("year"), 2020),
      report_month: Math.min(12, asInt(formData.get("month"), 1)),
      category: String(formData.get("category") ?? "기타").trim() || "기타",
      program_id: programId || null,
      program_name: programName,
      manager_name: String(formData.get("manager_name") ?? "").trim(),
      sessions: asInt(formData.get("sessions")),
      operating_days: asInt(formData.get("operating_days")),
      participants_youth: participantsYouth,
      participants_other: participantsOther,
      // 합계 컬럼은 유지하고 항상 청+기 로 동기화 — 기존 집계·내보내기 코드 호환.
      participants: participantsYouth + participantsOther,
      attendance_youth: attendanceYouth,
      attendance_other: attendanceOther,
      attendance: attendanceYouth + attendanceOther,
      // 실인원 — 수기 입력값 그대로(자동계산 제거).
      youth_uses: asInt(formData.get("youth_uses")),
      other_uses: asInt(formData.get("other_uses")),
      // 주요 내용(summary)·평가(evaluation)는 입력란을 없앴습니다(evaluation 김혜지 8/18,
      //   summary 이민정 8/25). 컬럼은 남겨 과거 값을 보존하고 저장 시에는 건드리지 않습니다.
      status: formData.get("submit") === "true" ? "submitted" : "draft",
      author_name: user.name,
      updated_by: user.name,
    };

    if (id) {
      // 수정 — 작성자 조건 없이 id 로만 갱신합니다(누구나 수정).
      //   ⚠️ author_name 은 빼고 갱신합니다. 남의 실적을 고칠 때 작성자가
      //     수정한 사람으로 바뀌면 목록의 '작성' 표기가 뒤집히고, 삭제 권한이
      //     원 작성자에서 수정자에게 옮겨갑니다. 변경 이력은 updated_by 로
      //     남깁니다(savePromotion 과 같은 방식).
      const patch: Record<string, unknown> = { ...payload };
      delete patch.author_name;

      // 홈페이지 대관 자동 행 — 숫자가 바뀌면 수기 수정으로 표시해 다음
      //   동기화가 덮지 않게 합니다. 연·월·사업은 자동 행의 키(source_key)와
      //   묶여 있어 바꾸지 않습니다(바꾸면 원래 달에 자동 행이 또 생깁니다).
      const { data: before, error: beforeError } = await supabaseAdmin
        .from("business_results")
        .select(
          `source_type,report_year,report_month,program_id,program_name,category,manual_override,source_snapshot,${RESULT_NUMBER_FIELDS.join(",")}`,
        )
        .eq("id", id)
        .maybeSingle();
      if (beforeError) throw new Error(beforeError.message);
      const prev = before as Record<string, unknown> | null;
      if (prev && isAutoSource(prev.source_type)) {
        for (const key of [
          "report_year",
          "report_month",
          "program_id",
          "program_name",
          "category",
        ])
          patch[key] = prev[key];
        const changed = RESULT_NUMBER_FIELDS.some(
          (f) => Number(prev[f] ?? 0) !== Number(patch[f] ?? 0),
        );
        // 홈페이지 대관 행에서 청소년/기타만 나눈 경우(합계·횟수·일수 그대로) —
        //   수기 수정으로 묶지 않고 나눔을 남겨, 다음 동기화가 나눔은 유지하고 총인원만
        //   맞추게 합니다(한지형 요청 2026-12, lib/rentalResultContent).
        const snap = prev.source_snapshot as RentalSnapshot | null;
        const splitOnly =
          prev.source_type === RENTAL_SOURCE_TYPE &&
          prev.manual_override !== true &&
          snap != null &&
          isAudienceSplitOnly(prev, patch);
        if (changed && !splitOnly) patch.manual_override = true;
        else if (
          splitOnly &&
          (changed ||
            splitNeedsCheck(snap.audience_split, Number(prev.participants ?? 0)))
        )
          // 값을 그대로 다시 저장해도 '확인 필요'였던 나눔은 지금 총인원으로 확인된 것으로 봅니다.
          patch.source_snapshot = {
            ...snap,
            audience_split: splitFromRow(
              patch,
              Number(prev.participants ?? 0),
              user.name,
            ),
          };
      } else if (
        prev &&
        programId &&
        prev.program_id === programId &&
        typeof prev.program_name === "string" &&
        prev.program_name
      ) {
        // 같은 등록 프로그램 그대로 다시 저장 — 그 뒤 프로그램 이름이 바뀌었어도
        //   이 실적의 '당시 이름'은 바꾸지 않습니다(이름 변경이 과거 행에 번지지 않게).
        patch.program_name = prev.program_name;
      }

      const saved = await writeBusinessResultRow(id, patch);
      if (!saved)
        return {
          ok: false,
          message:
            "실적을 찾을 수 없습니다. 목록을 새로 고친 뒤 다시 시도해주세요.",
        };
    } else {
      await writeBusinessResultRow(null, payload);
    }

    revalidatePath("/business-results");
    return { ok: true };
  } catch (e) {
    return actionError(e, "실적을 저장하지 못했습니다.");
  }
}

// 프로그램 실적 삭제 — 물리 삭제. 수정과 달리 작성자 본인·관리자만 할 수
//   있습니다(되돌릴 수 없고 자식 행까지 지워지므로 개방하지 않았습니다).
//   세부 실적·실별 인원 자식 행은 FK on delete cascade 로 함께 지워집니다.
export async function deleteBusinessResult(id: string): Promise<ActionResult> {
  try {
    const user = await requireUser();
    if (!id) return { ok: false, message: "대상이 없습니다." };
    // 홈페이지 대관 자동 행은 지워도 다음 날 새벽 다시 생깁니다 — 연결이
    //   살아 있는 동안은 삭제 대신 [수기로 전환]을 쓰게 합니다. 연결이 꺼졌거나
    //   지워진 행은 다시 생기지 않으므로 일반 행처럼 지울 수 있습니다.
    if (await isLiveRentalRow(id))
      return {
        ok: false,
        message:
          "홈페이지 대관 자동 행은 삭제할 수 없습니다. [수기로 전환] 후 값을 고쳐주세요.",
      };
    const deleted = await deleteBusinessResultRow(
      id,
      user.isAdmin ? undefined : user.name,
    );
    if (!deleted)
      return {
        ok: false,
        message: "본인이 작성한 실적만 삭제할 수 있습니다.",
      };
    revalidatePath("/business-results");
    return { ok: true };
  } catch (e) {
    return actionError(e, "프로그램 실적을 삭제하지 못했습니다.");
  }
}

// =====================================================================
// 작업 5. 사업별 세부입력 — 저장은 delete-then-insert 로 행 전체를 교체합니다.
//   권한 규칙은 saveBusinessResult 와 동일: 로그인 직원이면 누구나 수정.
//   (쓰기는 lib/businessResultsWrite — 대관 자동 반입과 같은 경로)
// =====================================================================
export async function saveResultDetails(
  resultId: string,
  rows: ResultDetailInput[],
): Promise<ActionResult> {
  try {
    await requireUser();
    if (!resultId) return { ok: false, message: "대상 실적이 없습니다." };

    // 대상 실적이 실제로 있는지만 확인합니다 — 작성자 조건은 없습니다
    //   (수정은 로그인 직원이면 누구나. saveBusinessResult 주석 참고).
    const { data: owner, error: ownerError } = await supabaseAdmin
      .from("business_results")
      .select("id,source_type")
      .eq("id", resultId)
      .maybeSingle();
    if (ownerError) throw new Error(ownerError.message);
    if (!owner) return { ok: false, message: "실적을 찾을 수 없습니다." };

    // 홈페이지 대관 자동 행 — 세부행이 바뀌면 수기 수정으로 표시합니다
    //   (다음 동기화가 사람이 고친 세부행을 덮지 않게).
    let markManual = false;
    if (isAutoSource((owner as { source_type: string | null }).source_type)) {
      const { data: current, error: currentError } = await supabaseAdmin
        .from("business_result_details")
        .select(
          "entry_type,entry_date,session_no,session_days,content,participants_youth,participants_other,room_youth,room_other,sort_order",
        )
        .eq("result_id", resultId)
        .order("sort_order");
      if (currentError) throw new Error(currentError.message);
      const next = normalizeDetailRows(rows);
      const cols = Object.keys(next[0] ?? {}) as (keyof (typeof next)[number])[];
      const prev = (current ?? []) as Record<string, unknown>[];
      markManual =
        prev.length !== next.length ||
        next.some((r, i) =>
          cols.some((c) => String(prev[i]?.[c] ?? "") !== String(r[c] ?? "")),
        );
    }

    if (!(await replaceResultDetailRows(resultId, rows)))
      return { ok: false, message: "세부입력 테이블이 아직 적용되지 않았습니다." };
    if (markManual)
      await writeBusinessResultRow(resultId, { manual_override: true });
    revalidatePath("/business-results");
    return { ok: true };
  } catch (e) {
    return actionError(e, "세부 실적을 저장하지 못했습니다.");
  }
}

// 같은 활동을 밴드·SNS·홈페이지에 함께 올린 경우 한 번 입력으로 채널 수만큼
//   행을 만듭니다(이민정 7월 실적에서 같은 내용을 4번 타이핑하고 있었음).
//   * 등록에만 적용합니다 — 수정은 지금처럼 1건 단위(category 단일 값).
//   * 채널별 링크는 url_{채널} 로 따로 받고, 비어 있으면 공통 링크를 씁니다.
//   * categories 가 아예 없는 요청(옛 폼·외부 호출)은 단일 category 로 폴백합니다.
function pickPromotionChannels(formData: FormData): string[] {
  const picked = formData
    .getAll("categories")
    .map((v) => String(v).trim())
    .filter(Boolean);
  const fallback = String(formData.get("category") ?? "").trim();
  const list = picked.length > 0 ? picked : fallback ? [fallback] : [];
  // 같은 채널을 두 번 보내와도 한 행만 만듭니다.
  return [...new Set(list)];
}

// 홍보·대외협력 저장. 수정 권한은 종전대로 작성자 본인·관리자입니다
//   (프로그램 실적만 개방했습니다 — 관장 확정 범위).
//   오류는 throw 하지 않고 { ok:false, message } 로 돌려줍니다.
export async function savePromotion(
  formData: FormData,
): Promise<{ ok: true; saved: number } | { ok: false; message: string }> {
  try {
    const user = await requireUser();
    const id = String(formData.get("id") ?? "").trim();
    const commonUrl = String(formData.get("url") ?? "").trim();
    const payload = {
      report_year: asInt(formData.get("year"), 2020),
      report_month: Math.min(12, asInt(formData.get("month"), 1)),
      activity_date: String(formData.get("activity_date") ?? ""),
      category: String(formData.get("category") ?? "기타").trim() || "기타",
      // 홍보내용은 여러 줄 입력입니다. textarea 를 FormData 로 보내면 줄바꿈이
      //   CRLF 로 오므로 LF 로 맞춰 저장합니다(출력물 줄바꿈 처리와 같은 형태).
      title: String(formData.get("title") ?? "")
        .replace(/\r\n?/g, "\n")
        .trim(),
      count: asInt(formData.get("count"), 1),
      url: commonUrl,
      deliverable: String(formData.get("deliverable") ?? "").trim(),
      author_name: user.name,
    };
    if (!payload.activity_date || !payload.title) {
      return { ok: false, message: "날짜와 홍보내용을 입력해주세요." };
    }
    if (id) {
      // 수정 — 관리자가 아니면 본인이 작성한 행만. author_name 은 원 작성자를 유지합니다.
      const patch: Record<string, unknown> = {
        ...payload,
        updated_at: new Date().toISOString(),
      };
      delete patch.author_name;
      let query = supabaseAdmin
        .from("business_promotions")
        .update(patch)
        .eq("id", id);
      if (!user.isAdmin) query = query.eq("author_name", user.name);
      const { data, error } = await query.select("id").maybeSingle();
      if (error) throw new Error(error.message);
      if (!data)
        return {
          ok: false,
          message: "본인이 작성한 홍보 실적만 수정할 수 있습니다.",
        };

      revalidatePath("/business-results");
      return { ok: true, saved: 1 };
    }

    // 등록 — 선택한 채널 수만큼 행을 만듭니다(1개만 고르면 기존과 똑같이 1건).
    const channels = pickPromotionChannels(formData);
    if (channels.length === 0) {
      return { ok: false, message: "채널(구분)을 1개 이상 선택해주세요." };
    }
    const rows = channels.map((category) => ({
      ...payload,
      category,
      // 채널별 링크가 있으면 그것을, 없으면 공통 링크를 씁니다.
      url: String(formData.get(`url_${category}`) ?? "").trim() || commonUrl,
    }));
    const { error } = await supabaseAdmin
      .from("business_promotions")
      .insert(rows);
    if (error) throw new Error(error.message);

    revalidatePath("/business-results");
    return { ok: true, saved: rows.length };
  } catch (e) {
    return actionError(e, "홍보 실적을 저장하지 못했습니다.");
  }
}

// 홍보·대외협력 삭제 — 물리 삭제(이 테이블에는 소프트 삭제 컬럼이 없습니다).
//   권한: 관리자 / 작성자 본인 / source='auto' 행은 아무 직원이나.
//   * auto 행을 푸는 이유 — [가져오기] 로 들어온 행의 author_name 은 '버튼을 누른
//     사람'이라 사실상 임의입니다. 잘못 수집된 게시물을 그 사람만 지울 수 있으면
//     막힙니다. 사람이 직접 쓴(manual) 행의 규칙은 그대로 둡니다.
//   * 소유자 확인 후 분기 — saveResultDetails 와 같은 방식입니다(.or() 문자열에
//     한글 이름을 끼워 넣지 않아도 되고, 어떤 사유로 막혔는지 구분됩니다).
export async function deletePromotion(id: string): Promise<ActionResult> {
  try {
    const user = await requireUser();
    if (!id) return { ok: false, message: "대상이 없습니다." };

    const { data: row, error: rowError } = await supabaseAdmin
      .from("business_promotions")
      .select("author_name, source")
      .eq("id", id)
      .maybeSingle();
    if (rowError) throw new Error(rowError.message);
    if (!row) return { ok: false, message: "대상이 없습니다." };

    const owner = row as { author_name: string; source: string | null };
    const allowed =
      user.isAdmin ||
      owner.source === "auto" ||
      String(owner.author_name) === user.name;
    if (!allowed)
      return { ok: false, message: "본인이 작성한 홍보 실적만 삭제할 수 있습니다." };

    const { error } = await supabaseAdmin
      .from("business_promotions")
      .delete()
      .eq("id", id);
    if (error) throw new Error(error.message);
    revalidatePath("/business-results");
    return { ok: true };
  } catch (e) {
    return actionError(e, "홍보 실적을 삭제하지 못했습니다.");
  }
}

// =====================================================================
// 작업 6. 동전PAY — 월 합계 행 저장/삭제.
// =====================================================================
// 오류는 throw 하지 않고 { ok:false, message } 로 돌려줍니다.
export async function saveCoinPay(
  formData: FormData,
): Promise<ActionResult> {
  try {
    const user = await requireUser();
    const id = String(formData.get("id") ?? "").trim();
    const entryType = String(formData.get("entry_type") ?? "적립").trim();
    const payload = {
      report_year: asInt(formData.get("year"), 2020),
      report_month: Math.min(12, asInt(formData.get("month"), 1)),
      entry_type: entryType === "차감" ? "차감" : "적립",
      place: String(formData.get("place") ?? "").trim(),
      headcount: asInt(formData.get("headcount")),
      amount: asInt(formData.get("amount")),
      note: String(formData.get("note") ?? "").trim(),
      author_name: user.name,
      updated_at: new Date().toISOString(),
    };
    if (!payload.place) return { ok: false, message: "사용처를 입력해주세요." };

    if (id) {
      // 수정 — 작성자 조건 없이 id 로만 갱신합니다. 사업실적과 같은 정책으로
      //   통일했습니다(로그인 직원 누구나). 같은 화면·같은 성격의 데이터인데
      //   정책이 갈리면 담당자가 예측할 수 없습니다.
      //   * 종전에는 작성자 조건을 걸고도 결과를 확인하지 않아, 남의 기록을
      //     고치면 오류 없이 0행이 갱신되고 "저장했습니다"가 떴습니다.
      //   ⚠️ author_name 은 빼고 갱신합니다 — 남의 기록을 고칠 때 작성자가
      //     수정자로 바뀌면 삭제 권한이 원 작성자에서 옮겨갑니다
      //     (saveBusinessResult 와 같은 처리). 수정 이력은 updated_by 에 남깁니다.
      const patch: Record<string, unknown> = {
        ...payload,
        updated_by: user.name,
      };
      delete patch.author_name;
      const { data, error } = await supabaseAdmin
        .from("coin_pay_results")
        .update(patch)
        .eq("id", id)
        .select("id")
        .maybeSingle();
      if (error) throw new Error(error.message);
      // 권한을 열어도 행이 사라진 경우는 남습니다 — 0행이면 실패로 알립니다.
      if (!data)
        return {
          ok: false,
          message:
            "기록을 찾을 수 없습니다. 목록을 새로 고친 뒤 다시 시도해주세요.",
        };
    } else {
      const { error } = await supabaseAdmin
        .from("coin_pay_results")
        .insert(payload);
      if (error) throw new Error(error.message);
    }
    revalidatePath("/business-results");
    return { ok: true };
  } catch (e) {
    return actionError(e, "동전PAY 기록을 저장하지 못했습니다.");
  }
}

// 동전PAY 삭제 — 권한은 종전대로 작성자 본인·관리자입니다(수정만 개방).
//   * 종전에는 결과를 확인하지 않아, 권한이 없으면 0행이 지워지고도
//     "삭제했습니다"가 떴습니다. 정책은 그대로 두고 실패만 알립니다
//     (deleteBusinessResult·deletePromotion 과 같은 방식).
export async function deleteCoinPay(id: string): Promise<ActionResult> {
  try {
    const user = await requireUser();
    if (!id) return { ok: false, message: "대상이 없습니다." };
    let query = supabaseAdmin.from("coin_pay_results").delete().eq("id", id);
    if (!user.isAdmin) query = query.eq("author_name", user.name);
    const { data, error } = await query.select("id").maybeSingle();
    if (error) throw new Error(error.message);
    if (!data)
      return {
        ok: false,
        message: "본인이 작성한 기록만 삭제할 수 있습니다.",
      };
    revalidatePath("/business-results");
    return { ok: true };
  } catch (e) {
    return actionError(e, "동전PAY 기록을 삭제하지 못했습니다.");
  }
}

// =====================================================================
// 작업 7. 종사자 교육 — 수동 행 저장/삭제 + 의무교육 반입.
// =====================================================================
// 오류는 throw 하지 않고 { ok:false, message } 로 돌려줍니다.
export async function saveStaffTraining(
  formData: FormData,
): Promise<ActionResult> {
  try {
    const user = await requireUser();
    const id = String(formData.get("id") ?? "").trim();
    const startDate = String(formData.get("training_date") ?? "").trim();
    // 종료일을 비워 보내면 하루 교육 — 시작일과 같은 값으로 저장합니다.
    const endDate = resolveTrainingEnd(
      startDate,
      String(formData.get("training_end_date") ?? ""),
    );
    const payload = {
      report_year: asInt(formData.get("year"), 2020),
      report_month: Math.min(12, asInt(formData.get("month"), 1)),
      training_date: startDate,
      training_end_date: endDate,
      staff_name: String(formData.get("staff_name") ?? "").trim(),
      training_name: String(formData.get("training_name") ?? "").trim(),
      location: String(formData.get("location") ?? "").trim(),
      organizer: String(formData.get("organizer") ?? "").trim(),
      hours: String(formData.get("hours") ?? "").trim(),
      author_name: user.name,
      updated_at: new Date().toISOString(),
    };
    if (!payload.training_date || !payload.staff_name || !payload.training_name) {
      return { ok: false, message: "일자·성명·교육명을 입력해주세요." };
    }
    // DB 의 period_check 제약에 맡기지 않고 여기서 먼저 걸러, 담당자가 읽을 수
    //   있는 문구를 돌려줍니다(제약 위반 메시지는 사람이 읽을 수 없습니다).
    if (!isTrainingPeriodValid(payload.training_date, payload.training_end_date)) {
      return {
        ok: false,
        message: `종료일(${payload.training_end_date})이 시작일(${payload.training_date})보다 빠를 수 없습니다.`,
      };
    }
    if (id) {
      // 반입 행(source='mandatory')도 장소·주최·수료시간을 고쳐 쓸 수 있게 둡니다.
      //   ⚠️ author_name 은 빼고 갱신합니다 — 이 액션은 작성자 조건이 없어
      //     누구나 수정하므로, 그대로 두면 남의 기록을 고칠 때 작성자가
      //     수정자로 바뀝니다(saveBusinessResult·saveCoinPay 와 같은 처리).
      //     수정 이력은 updated_by 에 남깁니다.
      const patch: Record<string, unknown> = {
        ...payload,
        updated_by: user.name,
      };
      delete patch.author_name;
      const { data, error } = await supabaseAdmin
        .from("staff_training_results")
        .update(patch)
        .eq("id", id)
        .select("id")
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data)
        return {
          ok: false,
          message:
            "기록을 찾을 수 없습니다. 목록을 새로 고친 뒤 다시 시도해주세요.",
        };
    } else {
      const { error } = await supabaseAdmin
        .from("staff_training_results")
        .insert({ ...payload, source: "manual" });
      if (error) throw new Error(error.message);
    }
    revalidatePath("/business-results");
    return { ok: true };
  } catch (e) {
    return actionError(e, "교육 기록을 저장하지 못했습니다.");
  }
}

export async function deleteStaffTraining(id: string): Promise<ActionResult> {
  try {
    await requireUser();
    if (!id) return { ok: false, message: "대상이 없습니다." };
    const { data, error } = await supabaseAdmin
      .from("staff_training_results")
      .delete()
      .eq("id", id)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    // 0행이면 이미 지워진 기록입니다 — 성공으로 보이지 않게 알립니다.
    if (!data)
      return { ok: false, message: "이미 삭제된 기록입니다. 목록을 새로 고쳐주세요." };
    revalidatePath("/business-results");
    return { ok: true };
  } catch (e) {
    return actionError(e, "교육 기록을 삭제하지 못했습니다.");
  }
}

// KST(UTC+9) 기준 해당 연·월의 [시작, 끝) 을 UTC ISO 로 계산합니다.
function kstMonthRangeUtc(year: number, month: number) {
  const offset = 9 * 60 * 60 * 1000;
  return {
    start: new Date(Date.UTC(year, month - 1, 1) - offset).toISOString(),
    end: new Date(Date.UTC(year, month, 1) - offset).toISOString(),
  };
}

// completed_at(timestamptz) → KST 기준 "YYYY-MM-DD".
function kstDateOf(iso: string): string {
  const kst = new Date(Date.parse(iso) + 9 * 60 * 60 * 1000);
  const p2 = (n: number) => String(n).padStart(2, "0");
  return `${kst.getUTCFullYear()}-${p2(kst.getUTCMonth() + 1)}-${p2(kst.getUTCDate())}`;
}

// 의무교육 수료기록을 종사자 교육 실적으로 반입합니다.
//   source_completion_id unique + ignoreDuplicates 로 재클릭 시 중복이 생기지 않습니다.
//
// ■ 기준 날짜 = 교육 실시일(mandatory_trainings.held_on)
//   교육 실시월과 이수(수료증 업로드) 시점은 별개입니다. 3월에 실시한 교육을
//   8월에 올렸어도 그것은 3월 실적입니다. 예전에는 completed_at(업로드 시각)
//   으로 월을 판정해, 늦게 올린 수료증이 전부 업로드한 달의 실적으로 잡혔습니다.
//   → 대상 선정은 "held_on 이 조회 월에 속하는 교육"으로 하고, training_date
//     와 report_year/month 를 모두 그 날짜에서 파생합니다.
//   * held_on 이 비어 있는 교육만 completed_at 으로 폴백합니다(그 경우 실적
//     월이 부정확할 수 있어 교육 등록 화면에서 실시일 입력을 안내합니다).
export async function importMandatoryTrainings(
  year: number,
  month: number,
): Promise<
  { ok: true; inserted: number; skipped: number } | { ok: false; message: string }
> {
  try {
    const user = await requireUser();
    const range = kstMonthRangeUtc(year, month);
    const monthStart = `${year}-${String(month).padStart(2, "0")}-01`;
    const monthEnd = new Date(Date.UTC(year, month, 1))
      .toISOString()
      .slice(0, 10);

    // 1) 이 달에 실시된 교육(held_on 기준) + 실시일 미입력 교육(폴백 대상).
    //    두 그룹의 수료기록 선정 방식이 다르므로 교육 목록부터 나눠 읽습니다.
    const TRAINING_COLS = "id, name, location, organizer, hours, held_on";
    const [{ data: heldTrs, error: heldErr }, { data: noDateTrs }] =
      await Promise.all([
        supabaseAdmin
          .from("mandatory_trainings")
          .select(TRAINING_COLS)
          .gte("held_on", monthStart)
          .lt("held_on", monthEnd),
        supabaseAdmin
          .from("mandatory_trainings")
          .select(TRAINING_COLS)
          .is("held_on", null),
      ]);
    if (heldErr) {
      if (tableMissing(heldErr))
        return { ok: false, message: "의무교육 테이블을 찾을 수 없습니다." };
      throw new Error(heldErr.message);
    }

    type TrainingInfo = {
      name: string;
      location: string;
      organizer: string;
      hours: string;
      held_on: string | null;
    };
    const trainingById = new Map<string, TrainingInfo>();
    for (const t of [...(heldTrs ?? []), ...(noDateTrs ?? [])]) {
      const r = t as Record<string, unknown>;
      trainingById.set(String(r.id), {
        name: String(r.name ?? ""),
        location: String(r.location ?? ""),
        organizer: String(r.organizer ?? ""),
        hours: String(r.hours ?? ""),
        held_on: (r.held_on as string | null) ?? null,
      });
    }

    const heldIds = (heldTrs ?? []).map((t) => String((t as { id: unknown }).id));
    const noDateIds = (noDateTrs ?? []).map((t) =>
      String((t as { id: unknown }).id),
    );
    if (heldIds.length === 0 && noDateIds.length === 0)
      return { ok: true, inserted: 0, skipped: 0 };

    // 2) 수료기록.
    //    - 실시일이 있는 교육: 이수 시점과 무관하게 그 교육의 기록 전부.
    //      (늦게 올린 수료증도 교육이 실시된 달의 실적입니다.)
    //    - 실시일이 없는 교육: 업로드 시각(completed_at)이 조회 월인 기록만.
    const COMP_COLS = "id, training_id, driver_id, completed_at";
    const [held, fallback] = await Promise.all([
      heldIds.length > 0
        ? supabaseAdmin
            .from("training_completions")
            .select(COMP_COLS)
            .in("training_id", heldIds)
        : Promise.resolve({ data: [], error: null }),
      noDateIds.length > 0
        ? supabaseAdmin
            .from("training_completions")
            .select(COMP_COLS)
            .in("training_id", noDateIds)
            .gte("completed_at", range.start)
            .lt("completed_at", range.end)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (held.error) {
      if (tableMissing(held.error))
        return { ok: false, message: "의무교육 테이블을 찾을 수 없습니다." };
      throw new Error(held.error.message);
    }
    if (fallback.error) throw new Error(fallback.error.message);

    type CompRow = {
      id: string;
      training_id: string;
      driver_id: string;
      completed_at: string | null;
    };
    const rows = [
      ...((held.data ?? []) as CompRow[]),
      ...((fallback.data ?? []) as CompRow[]),
    ];

    // 실적 일자 = 실시일 우선, 없으면 업로드 시각(KST). 둘 다 없으면 건너뜁니다.
    const dated = rows
      .map((r) => {
        const held_on = trainingById.get(r.training_id)?.held_on ?? null;
        const date = held_on || (r.completed_at ? kstDateOf(r.completed_at) : null);
        return { r, date };
      })
      .filter((x): x is { r: CompRow; date: string } => x.date != null);
    const usable = dated.map((x) => x.r);
    if (usable.length === 0) return { ok: true, inserted: 0, skipped: 0 };

    const { data: drivers } = await supabaseAdmin
      .from("drivers")
      .select("id, name")
      .in("id", [...new Set(usable.map((r) => r.driver_id))]);
    const nameById = new Map(
      (drivers ?? []).map((d) => {
        const r = d as Record<string, unknown>;
        return [String(r.id), String(r.name ?? "")];
      }),
    );

    const payload = dated.map(({ r, date }) => {
      const t = trainingById.get(r.training_id);
      // 실적 월도 같은 날짜에서 파생합니다 — 사용자가 고른 조회 월을 그대로
      //   쓰면 3월 교육을 8월에 가져왔을 때 8월 실적이 되어버립니다.
      return {
        report_year: Number(date.slice(0, 4)),
        report_month: Number(date.slice(5, 7)),
        training_date: date,
        // training_end_date 는 NOT NULL(기본값 없음)이라 반드시 넣어야 합니다.
        //   의무교육은 held_on 하루 기준이므로 시작일과 같은 값입니다.
        //   ⚠️ 의무교육 자체의 기간(종료일) 지원은 이번 범위가 아닙니다
        //     (mandatory_trainings 에 종료일 컬럼이 없음 — 별건).
        training_end_date: date,
        staff_name: nameById.get(r.driver_id) ?? "(이름 없음)",
        training_name: t?.name ?? "(교육명 없음)",
        location: t?.location ?? "",
        organizer: t?.organizer ?? "",
        hours: t?.hours ?? "",
        source: "mandatory",
        source_completion_id: r.id,
        author_name: user.name,
      };
    });

    const { data: inserted, error } = await supabaseAdmin
      .from("staff_training_results")
      .upsert(payload, {
        onConflict: "source_completion_id",
        ignoreDuplicates: true,
      })
      .select("id");
    if (error) {
      if (tableMissing(error))
        return { ok: false, message: "종사자 교육 테이블이 아직 적용되지 않았습니다." };
      throw new Error(error.message);
    }
    const count = (inserted ?? []).length;
    revalidatePath("/business-results");
    return { ok: true, inserted: count, skipped: payload.length - count };
  } catch (e) {
    return {
      ok: false,
      message: e instanceof Error ? e.message : "반입하지 못했습니다.",
    };
  }
}

// =====================================================================
// 레지스트리 관리 (admin 전용) — /hr/facility 의 장소 마스터 관리와 같은 패턴.
//   삭제 대신 is_active 토글로 숨깁니다(과거 실적 표기 보존).
// =====================================================================
type ActionResult = { ok: true } | { ok: false; message: string };

// 실패만 만들므로 반환형을 실패 쪽으로 좁힙니다 — ActionResult 로 두면
//   { ok:true, saved } 처럼 성공에 값이 붙는 액션(savePromotion)에서 타입이
//   맞지 않습니다.
function actionError(
  e: unknown,
  fallback: string,
): { ok: false; message: string } {
  return { ok: false, message: e instanceof Error ? e.message : fallback };
}

export async function createBusinessCategory(
  name: string,
): Promise<ActionResult> {
  try {
    await requireProgramManager();
    const nm = name.trim();
    if (!nm) return { ok: false, message: "분야명을 입력하세요." };
    const { data: rows } = await supabaseAdmin
      .from("business_categories")
      .select("sort_order");
    const max = (rows ?? []).reduce(
      (m, r) => Math.max(m, Number((r as { sort_order: unknown }).sort_order)),
      0,
    );
    const { error } = await supabaseAdmin
      .from("business_categories")
      .insert({ name: nm, sort_order: max + 1 });
    if (error) throw new Error(error.message);
    revalidatePath("/business-results");
    return { ok: true };
  } catch (e) {
    return actionError(e, "분야를 추가하지 못했습니다.");
  }
}

export async function updateBusinessCategory(
  id: string,
  patch: { name?: string; sort_order?: number; is_active?: boolean },
): Promise<ActionResult> {
  try {
    await requireProgramManager();
    if (!id) return { ok: false, message: "대상이 없습니다." };
    const row: Record<string, unknown> = {};
    if (patch.name !== undefined) {
      const nm = patch.name.trim();
      if (!nm) return { ok: false, message: "분야명을 입력하세요." };
      row.name = nm;
    }
    if (patch.sort_order !== undefined) row.sort_order = patch.sort_order;
    if (patch.is_active !== undefined) row.is_active = patch.is_active;
    const { data, error } = await supabaseAdmin
      .from("business_categories")
      .update(row)
      .eq("id", id)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data)
      return { ok: false, message: "분야를 찾을 수 없습니다. 화면을 새로 고쳐주세요." };
    revalidatePath("/business-results");
    return { ok: true };
  } catch (e) {
    return actionError(e, "분야를 수정하지 못했습니다.");
  }
}

export async function createBusinessProgram(
  categoryId: string,
  name: string,
): Promise<ActionResult> {
  try {
    // 등록은 재직 직원 누구나(#08). 사용 중지·분야 관리·대관 연결은 관리자 전용.
    const actor = await requireProgramEditor();
    // 같은 분야 이름 중복(공백·따옴표 무시) 검사는 [프로그램 관리] 탭과 같은 경로.
    const res = await insertProgramRow({ category_id: categoryId, name });
    if ("error" in res) return { ok: false, message: res.error };
    await writeProgramAudit({
      actor,
      action: "create",
      programId: res.id,
      before: null,
      after: await loadProgramRow(res.id),
    });
    revalidatePath("/business-results");
    return { ok: true };
  } catch (e) {
    return actionError(e, "사업을 추가하지 못했습니다.");
  }
}

export async function updateBusinessProgram(
  id: string,
  patch: { name?: string; sort_order?: number; is_active?: boolean },
): Promise<ActionResult> {
  try {
    // 이름·정렬 수정은 재직 직원 누구나(#08). 사용 중지(is_active)는 지금처럼
    //   프로그램 관리 권한(canManageBusinessPrograms)만.
    const actor = await requireProgramEditor();
    if (patch.is_active !== undefined && !actor.canManage)
      throw new Error("사용 중지·다시 사용은 프로그램 관리 권한이 필요합니다.");
    if (!id) return { ok: false, message: "대상이 없습니다." };
    const before = await loadProgramRow(id);
    // 이름을 바꾸면 예전 이름이 다른 이름(aliases)에 자동으로 남습니다
    //   (과거 실적의 당시 이름은 business_results.program_name 에 그대로).
    const message = await updateProgramRow(id, patch);
    if (message) return { ok: false, message };
    await writeProgramAudit({
      actor,
      action: "update",
      programId: id,
      before,
      after: await loadProgramRow(id),
    });
    revalidatePath("/business-results");
    return { ok: true };
  } catch (e) {
    return actionError(e, "사업을 수정하지 못했습니다.");
  }
}

// =====================================================================
// 홍보실적 자동 수집 — 인스타그램 / 네이버 블로그 / 홈페이지 보도자료 (관장 확정)
//   * [가져오기] 버튼 한 번에 "아직 등록 안 된 게시물 전부"가 즉시 등록됩니다.
//     사람이 고르지 않으므로 누가 눌러도 결과가 같습니다.
//   * 권한은 수기 입력과 동일 — requireUser(로그인한 직원). 별도 게이트 없음.
//   * 구분(category)은 새 값을 만들지 않고 promotionCategories 안의 값만 씁니다
//     (인스타그램 = "SNS", 블로그 = "블로그", 홈페이지 보도자료 = "홈페이지").
//   * 월 배정은 게시일(KST) 기준 — 8월 게시물은 지금 9월을 보고 있어도 8월
//     실적으로 들어갑니다. 화면에서 그 점을 안내합니다.
//   * 중복 방지: 게시물 링크가 이미 business_promotions.url 에 있으면 거릅니다.
//     인스타그램·블로그가 같은 테이블·같은 컬럼을 보므로 자동으로 공유됩니다.
//   * source 는 'auto' 로 남깁니다 — 잘못 들어온 행을 아무 직원이나 지울 수
//     있게 하는 근거입니다(deletePromotion 참고).
//   * ⚠️ 인스타그램 토큰은 lib/instagramApi 안에서만 다룹니다.
// =====================================================================

// 채널별 고정값. promotionCategories(BusinessResultsDashboard) 안에 있는 값이어야
//   합니다 — "인스타그램" 같은 새 구분값을 만들지 않습니다.
const INSTAGRAM_CATEGORY = "SNS";
const BLOG_CATEGORY = "블로그";
// 홈페이지 보도자료 게시판 = 채널 "홈페이지".
//   * 채널→구분 매핑 관례를 그대로 따릅니다(인스타그램→SNS, 블로그→블로그).
//   * 직원들이 이 게시판 글을 이미 "홈페이지" 로 수기 등록해 왔습니다
//     (news_board_view?no=186 등). 새 구분값('보도자료')을 만들면 같은
//     게시판이 두 구분으로 갈라져 월별 집계가 어긋납니다.
const HOMEPAGE_NEWS_CATEGORY = "홈페이지";

// 가져오기 결과. 화면은 이 숫자로 "N건 등록, M건은 이미 등록됨" 을 만듭니다.
export type PromotionImportResult = {
  ok: true;
  saved: number;
  skipped: number;
};
// 인스타그램 가져오기 실패(토큰 만료 등) — 화면에 message 만 안내합니다.
export type PromotionImportFailure = { ok: false; message: string };

// 이미 등록된 링크 집합 — 연·월과 무관하게 전체에서 확인합니다.
//   인스타그램 permalink 든 블로그 link 든 같은 url 컬럼을 보므로, 채널이
//   늘어도 이 함수 하나를 그대로 씁니다(밴드 승인 후에도 동일).
async function registeredPermalinks(links: string[]): Promise<Set<string>> {
  if (links.length === 0) return new Set();
  const { data, error } = await supabaseAdmin
    .from("business_promotions")
    .select("url")
    .in("url", links);
  if (error) throw new Error(error.message);
  const set = new Set<string>();
  for (const row of data ?? []) {
    const url = String((row as { url?: unknown }).url ?? "").trim();
    if (url) set.add(url);
  }
  return set;
}

// 수집한 게시물 → business_promotions 행. 채널마다 다른 건 앞에서 정규화해
//   넘기고, 여기서는 공통 규칙(게시일→월, 원문→홍보내용, source='auto')만 적용합니다.
type ImportSeed = {
  url: string;
  // 홍보내용 원문(인스타그램 캡션 / 블로그·보도자료 RSS 제목).
  text: string;
  // 게시일 원문. ISO 8601(인스타그램) 또는 RFC 822(블로그 RSS).
  publishedAt: string;
  // 원문이 비었을 때 홍보내용에 쓸 이름.
  fallbackLabel: string;
};

async function insertAutoPromotions(
  seeds: ImportSeed[],
  category: string,
  authorName: string,
): Promise<PromotionImportResult> {
  if (seeds.length === 0) return { ok: true, saved: 0, skipped: 0 };

  const registered = await registeredPermalinks(seeds.map((s) => s.url));
  const fresh = seeds.filter((s) => !registered.has(s.url));
  const skipped = seeds.length - fresh.length;
  if (fresh.length === 0) return { ok: true, saved: 0, skipped };

  const today = kstTodayYmd();
  const rows = fresh.map((s) => {
    // 게시일을 못 읽는 경우(형식 이상)에만 오늘 날짜로 폴백합니다.
    const activityDate = kstYmdFromIso(s.publishedAt) || today;
    const [y, mo] = activityDate.split("-");
    return {
      report_year: Number(y),
      report_month: Number(mo),
      activity_date: activityDate,
      category,
      title: promotionContent(s.text, activityDate, s.fallbackLabel),
      count: 1,
      url: s.url,
      // 결과물은 사람이 채우는 칸이라 자동 수집 행은 비워 둡니다(출력물에선 '-').
      deliverable: null,
      author_name: authorName,
      source: "auto",
    };
  });

  const { error } = await supabaseAdmin
    .from("business_promotions")
    .insert(rows);
  if (error) throw new Error(error.message);

  revalidatePath("/business-results");
  return { ok: true, saved: rows.length, skipped };
}

// 인스타그램 — 최근 게시물 중 아직 등록 안 된 것을 전부 등록합니다.
//   토큰 미설정·API 오류는 그대로 throw 되어 화면에 안내 문구로 표시됩니다
//   (다른 기능은 영향 없음).
//   ★ 2026-11: 인스타그램 쪽 실패는 throw 하지 않고 { ok:false, message } 로 돌려줍니다 —
//     운영 빌드에서 서버 액션 throw 는 빨간 서버 오류로 가려지기 때문입니다. 토큰 만료·폐기면
//     "인스타그램 연결이 만료되었습니다…" 안내만 뜹니다. 블로그·보도자료는 종전 그대로.
export async function importInstagramPromotions(): Promise<
  PromotionImportResult | PromotionImportFailure
> {
  const user = await requireUser();
  let media: InstagramMedia[];
  try {
    media = await fetchRecentInstagramMedia(await currentInstagramToken());
  } catch (e) {
    if (e instanceof InstagramTokenError) {
      console.warn("[instagram] 토큰 문제로 가져오기 실패:", e.reason);
      return { ok: false, message: INSTAGRAM_EXPIRED };
    }
    return {
      ok: false,
      message: e instanceof Error ? e.message : "인스타그램 게시물을 가져오지 못했습니다.",
    };
  }
  return insertAutoPromotions(
    media.map((m) => ({
      url: m.permalink,
      text: m.caption,
      publishedAt: m.timestamp,
      fallbackLabel: "인스타그램 게시물",
    })),
    INSTAGRAM_CATEGORY,
    user.name,
  );
}

// 네이버 블로그 — 공개 RSS 라 토큰이 없고, 버튼도 항상 보입니다.
//   RSS 본문(description)은 사진 태그가 섞여 있어 쓰지 않습니다 — 홍보내용은 글 제목.
export async function importBlogPromotions(): Promise<PromotionImportResult> {
  const user = await requireUser();
  const items = await fetchNaverBlogFeed();
  return insertAutoPromotions(
    items.map((i) => ({
      url: i.link,
      text: i.title,
      publishedAt: i.pubDate,
      fallbackLabel: "블로그 게시물",
    })),
    BLOG_CATEGORY,
    user.name,
  );
}

// 홈페이지 보도자료 — 블로그와 같은 공개 RSS 라 토큰이 없고 버튼도 항상 보입니다.
//   * 중복 판정 키는 guid(= 글 주소 .../news_board_view?no=187)입니다.
//     ⚠️ 이 주소의 쿼리(?no=)를 떼면 모든 글이 같은 주소로 접힙니다 —
//     lib/homepageNewsApi.ts normalizeLink 주석 참고.
//   * RSS 본문은 지금 빈 값으로 와서 홍보내용에는 글 제목만 들어갑니다.
//   * ★ 이 피드는 최근 20건만 내려줍니다. 게시판 전체(180건 이상)보다 적게
//     들어오는 것이 정상이고, 과거분 소급은 이번 범위가 아닙니다.
export async function importHomepageNewsPromotions(): Promise<PromotionImportResult> {
  const user = await requireUser();
  const items = await fetchHomepageNewsFeed();
  return insertAutoPromotions(
    items.map((i) => ({
      url: i.link,
      text: i.title,
      publishedAt: i.pubDate,
      fallbackLabel: "보도자료",
    })),
    HOMEPAGE_NEWS_CATEGORY,
    user.name,
  );
}

// =====================================================================
// 홈페이지 대관 → 사업실적 자동 반입 (김혜지 팀장 요청 2026-10)
//   동기화 규칙은 lib/businessRentalSync 머리말 참고. 여기는 화면 버튼과
//   사업 관리(연결 등록)만 둡니다.
// =====================================================================

// 연결이 살아 있는(=다음 동기화 때 다시 생기는) 자동 행인지.
async function isLiveRentalRow(id: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("business_results")
    .select("source_type,source_key")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const row = data as {
    source_type: string | null;
    source_key: string | null;
  } | null;
  if (row?.source_type !== RENTAL_SOURCE_TYPE) return false;
  const key = parseRentalSourceKey(row.source_key);
  if (!key) return false;
  const { data: link, error: linkError } = await supabaseAdmin
    .from(RENTAL_LINK_TABLE)
    .select("id")
    .eq("id", key.linkId)
    .eq("is_active", true)
    .maybeSingle();
  if (linkError) throw new Error(linkError.message);
  return Boolean(link);
}

async function loadRentalLinks(): Promise<RentalLink[]> {
  const { data, error } = await supabaseAdmin
    .from(RENTAL_LINK_TABLE)
    .select("*")
    .order("created_at");
  if (tableMissing(error)) return [];
  if (error) throw new Error(error.message);
  return (data ?? []) as RentalLink[];
}

export type RentalSyncActionResult =
  // visitText — 같은 달 '회의 및 기관방문' 자동 행(기관방문 대장) 결과 한 줄.
  | { ok: true; summary: RentalResultSyncSummary; text: string; visitText?: string; visitOk?: boolean }
  | { ok: false; message: string };

// [홈페이지 대관 다시 불러오기] — 직원 누구나. 수기 수정·제출 행은 숫자를
//   덮지 않으므로(규칙 d·e) 아무나 눌러도 안전합니다.
export async function resyncRentalResults(
  year: number,
  month: number,
): Promise<RentalSyncActionResult> {
  try {
    await requireUser();
    const summary = await syncRentalToBusinessResults({ year, month });
    // 같은 달 기관방문 대장 → '회의 및 기관방문' 자동 행도 함께(같은 보호 규칙).
    const visit = await syncVisitsToBusinessResults({ year, month });
    revalidatePath("/business-results");
    return {
      ok: true,
      summary,
      text: formatRentalSyncSummary(summary),
      visitText: formatVisitSyncSummary(visit),
      visitOk: visit.errors.length === 0,
    };
  } catch (e) {
    return actionError(e, "홈페이지 대관을 불러오지 못했습니다.");
  }
}

// [기간 다시 불러오기] (관리자) — 홈페이지 대관을 한 달씩 다시 받아 연령·성별 14칸을
//   채우고(lib/rentalSync 의 같은 동기화 코어, 그 달 창) 그 달 사업실적 자동 행을 다시
//   계산합니다. 화면이 기간(기본 올해 1월~이번 달)을 한 달씩 차례로 부릅니다 — 한 번에
//   1년을 돌리면 서버 함수 시간 제한에 걸릴 수 있습니다.
//   수기 수정·제출 행은 숫자를 덮지 않습니다(규칙 d·e — 차이만 화면에 표시).
export type RentalBackfillMonthResult =
  | {
      ok: true;
      month: string;
      // 홈페이지에서 받은 예약 수(중복 제거 후 저장한 수) · 그중 연령 자료가 있는 수.
      received: number;
      ageFilled: number;
      // 사업실적 재계산 결과 한 줄(formatRentalSyncSummary).
      text: string;
      errors: string[];
      warnings: number;
    }
  | { ok: false; month: string; message: string };

export async function backfillRentalMonth(
  ym: string,
): Promise<RentalBackfillMonthResult> {
  const m = /^(\d{4})-(\d{2})$/.exec(ym ?? "");
  try {
    const user = await requireUser();
    if (!user.isAdmin) {
      console.warn(`[대관 기간 다시 불러오기] ${ym} 거절 — 관리자 아님(${user.name})`);
      return { ok: false, month: ym, message: "관리자만 실행할 수 있습니다." };
    }
    if (!m || Number(m[2]) < 1 || Number(m[2]) > 12)
      return { ok: false, month: ym, message: "월 형식이 올바르지 않습니다(YYYY-MM)." };
    const year = Number(m[1]);
    const month = Number(m[2]);
    if (`${ym}-01` > kstTodayYmd())
      return { ok: false, month: ym, message: "아직 오지 않은 달입니다." };
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const fetched = await runRentalSync({
      start: `${ym}-01`,
      end: `${ym}-${String(last).padStart(2, "0")}`,
    });
    if (!fetched.ok) {
      const message = fetched.message ?? "홈페이지 대관을 받아오지 못했습니다.";
      console.error(`[대관 기간 다시 불러오기] ${ym} 받기 실패: ${message}`);
      return { ok: false, month: ym, message };
    }
    // 시작 월 이전 달은 연결이 건너뜁니다(평소와 같은 규칙).
    const summary = await syncRentalToBusinessResults({ year, month });
    revalidatePath("/business-results");
    const text = formatRentalSyncSummary(summary);
    // 운영 로그에 달마다 한 줄 — 화면 결과가 없어도 실행 여부를 확인할 수 있게.
    console.log(
      `[대관 기간 다시 불러오기] ${ym} 받음 ${fetched.upserted} · 연령 자료 ${fetched.ageFilled} · ${text}`,
    );
    return {
      ok: true,
      month: ym,
      received: fetched.upserted,
      ageFilled: fetched.ageFilled,
      text,
      errors: summary.errors,
      warnings: summary.warnings.length,
    };
  } catch (e) {
    const r = actionError(e, "기간 다시 불러오기에 실패했습니다.");
    console.error(`[대관 기간 다시 불러오기] ${ym} 실패: ${r.message}`);
    return { ok: false, month: ym, message: r.message };
  }
}

// [수기로 전환] — 자동 행의 삭제 대신. 숫자는 그대로 두고 동기화만 멈춥니다.
export async function convertRentalResultToManual(
  id: string,
): Promise<ActionResult> {
  try {
    const user = await requireUser();
    const { data, error } = await supabaseAdmin
      .from("business_results")
      .select("source_type")
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!isAutoSource((data as { source_type: string | null } | null)?.source_type))
      return { ok: false, message: "홈페이지 자동 행(대관·기관방문)이 아닙니다." };
    await writeBusinessResultRow(id, {
      manual_override: true,
      updated_by: user.name,
      updated_at: new Date().toISOString(),
    });
    revalidatePath("/business-results");
    return { ok: true };
  } catch (e) {
    return actionError(e, "수기로 전환하지 못했습니다.");
  }
}

// [홈페이지 값으로 되돌리기] — manual_override 를 내리고 그 행만 즉시 재동기화.
//   제출된 행은 동기화가 숫자를 덮지 않으므로(규칙 d) 되돌릴 수 없습니다.
export async function revertRentalResult(
  id: string,
): Promise<RentalSyncActionResult> {
  try {
    await requireUser();
    const { data, error } = await supabaseAdmin
      .from("business_results")
      .select("source_type,source_key,status")
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const row = data as {
      source_type: string | null;
      source_key: string | null;
      status: string;
    } | null;
    // 기관방문 자동 행 — 표시를 내리고 그 달을 다시 계산.
    if (row?.source_type === VISIT_SOURCE_TYPE) {
      const vk = parseVisitSourceKey(row.source_key);
      if (!vk) return { ok: false, message: "기관방문 자동 행의 연·월을 읽지 못했습니다." };
      if (row.status === "submitted") return { ok: false, message: "제출된 실적은 되돌릴 수 없습니다." };
      await writeBusinessResultRow(id, { manual_override: false });
      const v = await syncVisitsToBusinessResults({ year: vk.year, month: vk.month });
      revalidatePath("/business-results");
      if (v.errors.length > 0) return { ok: false, message: v.errors.join(" / ") };
      const summary = emptyRentalSyncSummary(vk.year, vk.month, false);
      if (v.action === "deleted") summary.deleted = 1;
      return { ok: true, summary, text: formatVisitSyncSummary(v) };
    }
    const key = parseRentalSourceKey(row?.source_key);
    if (!row || row.source_type !== RENTAL_SOURCE_TYPE || !key)
      return { ok: false, message: "홈페이지 대관 자동 행이 아닙니다." };
    if (row.status === "submitted")
      return { ok: false, message: "제출된 실적은 되돌릴 수 없습니다." };
    if (!(await isLiveRentalRow(id)))
      return {
        ok: false,
        message:
          "대관 연결이 꺼져 있거나 삭제되어 홈페이지 값을 불러올 수 없습니다.",
      };

    // 직원이 나눈 청소년/기타(audience_split)도 함께 지워 연결 기본 구분으로 돌립니다.
    const { data: snapRow, error: snapError } = await supabaseAdmin
      .from("business_results")
      .select("source_snapshot")
      .eq("id", id)
      .maybeSingle();
    if (snapError) throw new Error(snapError.message);
    const snap = (snapRow as { source_snapshot: RentalSnapshot | null } | null)
      ?.source_snapshot;
    await writeBusinessResultRow(id, {
      manual_override: false,
      ...(snap?.audience_split
        ? { source_snapshot: { ...snap, audience_split: null } }
        : {}),
    });
    // 행이 이미 있으므로 시작 월 제한은 보지 않습니다.
    const summary = await syncRentalToBusinessResults({
      year: key.year,
      month: key.month,
      linkId: key.linkId,
      ignoreStartMonth: true,
    });
    revalidatePath("/business-results");
    if (summary.errors.length > 0)
      return { ok: false, message: summary.errors.join(" / ") };
    return { ok: true, summary, text: formatRentalSyncSummary(summary) };
  } catch (e) {
    return actionError(e, "홈페이지 값으로 되돌리지 못했습니다.");
  }
}

// --- 사업 관리: 홈페이지 대관 연결 (관리자 — 사업 등록 관리와 같은 권한) ---

export type RentalProgramOption = {
  name: string;
  count: number;
  spaces: { name: string; count: number }[];
};

// 최근 6개월 대관 프로그램명 목록(확정 건수 포함) — 직접 입력 대신 고르게 해
//   오타로 연결이 0건이 되는 일을 막습니다.
export async function loadRentalProgramOptions(): Promise<
  { ok: true; options: RentalProgramOption[] } | { ok: false; message: string }
> {
  try {
    await requireProgramManager();
    const today = kstTodayYmd();
    const [y, m] = today.split("-").map(Number);
    const from = new Date(Date.UTC(y, m - 1 - 6, 1)).toISOString().slice(0, 10);
    const PAGE = 1000;
    const rows: { program_name: string | null; space_name: string | null }[] =
      [];
    for (let offset = 0; offset < 200_000; offset += PAGE) {
      const { data, error } = await supabaseAdmin
        .from(RENTAL_TABLE)
        .select("program_name,space_name")
        .eq("status", "Y")
        .is("removed_at", null)
        .gte("reservation_date", from)
        .lte("reservation_date", today)
        .not("program_name", "is", null)
        .order("reservation_no")
        .range(offset, offset + PAGE - 1);
      if (error) throw new Error(error.message);
      rows.push(...((data ?? []) as typeof rows));
      if ((data ?? []).length < PAGE) break;
    }
    const byName = new Map<
      string,
      { count: number; spaces: Map<string, number> }
    >();
    for (const r of rows) {
      const name = (r.program_name ?? "").trim();
      if (!name) continue;
      const entry = byName.get(name) ?? { count: 0, spaces: new Map() };
      entry.count += 1;
      const space = (r.space_name ?? "").trim();
      if (space) entry.spaces.set(space, (entry.spaces.get(space) ?? 0) + 1);
      byName.set(name, entry);
    }
    const options = [...byName.entries()]
      .map(([name, v]) => ({
        name,
        count: v.count,
        spaces: [...v.spaces.entries()]
          .map(([s, c]) => ({ name: s, count: c }))
          .sort((a, b) => b.count - a.count),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "ko"));
    return { ok: true, options };
  } catch (e) {
    return actionError(e, "대관 프로그램 목록을 불러오지 못했습니다.");
  }
}

export async function createRentalLink(input: {
  program_id: string;
  rental_program_name: string;
  rental_space_name: string | null;
  count_mode: "date" | "session";
  default_audience: "youth" | "other";
  start_month: string; // "YYYY-MM"
}): Promise<ActionResult> {
  try {
    const user = await requireProgramManager();
    const name = input.rental_program_name.trim();
    if (!input.program_id) return { ok: false, message: "사업이 없습니다." };
    if (!name) return { ok: false, message: "대관 프로그램을 선택하세요." };
    if (!/^\d{4}-\d{2}$/.test(input.start_month))
      return { ok: false, message: "시작 월을 선택하세요." };
    const { error } = await supabaseAdmin.from(RENTAL_LINK_TABLE).insert({
      program_id: input.program_id,
      rental_program_name: name,
      rental_space_name: input.rental_space_name?.trim() || null,
      count_mode: input.count_mode === "session" ? "session" : "date",
      default_audience: input.default_audience === "other" ? "other" : "youth",
      start_month: `${input.start_month}-01`,
      created_by: user.name,
    });
    if (error) {
      if (error.code === "23505")
        return {
          ok: false,
          message: "이미 이 사업에 연결된 대관 프로그램입니다.",
        };
      throw new Error(error.message);
    }
    revalidatePath("/business-results");
    return { ok: true };
  } catch (e) {
    return actionError(e, "대관 연결을 추가하지 못했습니다.");
  }
}

export async function updateRentalLink(
  id: string,
  patch: { is_active: boolean },
): Promise<ActionResult> {
  try {
    await requireProgramManager();
    const { data, error } = await supabaseAdmin
      .from(RENTAL_LINK_TABLE)
      .update({
        is_active: patch.is_active,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data)
      return {
        ok: false,
        message: "연결을 찾을 수 없습니다. 화면을 새로 고쳐주세요.",
      };
    revalidatePath("/business-results");
    return { ok: true };
  } catch (e) {
    return actionError(e, "대관 연결을 수정하지 못했습니다.");
  }
}

// 연결 삭제 — 이미 만들어진 실적 행은 그대로 둡니다(더 이상 동기화되지 않고,
//   일반 행처럼 삭제할 수 있게 됩니다 — deleteBusinessResult 참고).
export async function deleteRentalLink(id: string): Promise<ActionResult> {
  try {
    await requireProgramManager();
    const { data, error } = await supabaseAdmin
      .from(RENTAL_LINK_TABLE)
      .delete()
      .eq("id", id)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data)
      return {
        ok: false,
        message: "이미 삭제된 연결입니다. 화면을 새로 고쳐주세요.",
      };
    revalidatePath("/business-results");
    return { ok: true };
  } catch (e) {
    return actionError(e, "대관 연결을 삭제하지 못했습니다.");
  }
}
