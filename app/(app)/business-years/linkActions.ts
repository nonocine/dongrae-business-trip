"use server";

// 연도별 사업 > 연결 관리(동래샘들 → 연도별 사업) · 방카 요약 서버 액션.
//   권한: 연결 관리(읽기·쓰기)는 canManageBusinessPrograms(관장·부장 등 M0 · master · business_admin).
//         방카 요약 카드는 연도별 사업을 보는 사람 누구나(숫자만, 이름 없음).
//   오류는 throw 하지 않고 { ok:false } 로 돌려줍니다.
import { revalidatePath } from "next/cache";
import { resolveBusinessProgramEditor } from "@/lib/businessProgramAccess";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  applySuggestedLinks,
  loadSaemLinkData,
  setProgramLink,
  setProjectLink,
  syncRoundsFromTerms,
  type RoundSyncResult,
  type SaemLinkData,
} from "@/lib/saemLinkData";
import { summarizeBangkaYear, type BangkaYearSummary, type BkAbsence, type BkSession, type BkStudent } from "@/lib/bangkaYearSummary";

type Fail = { ok: false; message: string };
type Result<T = object> = ({ ok: true } & T) | Fail;
const fail = (e: unknown, fallback: string): Fail => ({ ok: false, message: e instanceof Error ? e.message : fallback });
const isUuid = (v: unknown) => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

async function manager() {
  const actor = await resolveBusinessProgramEditor();
  if (!actor?.canManage) throw new Error("연결 관리는 관장·부장·사업 관리 담당만 할 수 있습니다.");
  return actor;
}

export async function getSaemLinkData(): Promise<Result<{ data: SaemLinkData }>> {
  try {
    await manager();
    return { ok: true, data: await loadSaemLinkData() };
  } catch (e) {
    return fail(e, "연결 정보를 불러오지 못했습니다.");
  }
}

export async function linkSaemProject(projectId: string, businessProgramId: string | null): Promise<Result<{ count: number }>> {
  try {
    const actor = await manager();
    if (!isUuid(projectId) || (businessProgramId !== null && !isUuid(businessProgramId))) return { ok: false, message: "잘못된 요청입니다." };
    const count = await setProjectLink(actor, projectId, businessProgramId);
    return { ok: true, count };
  } catch (e) {
    return fail(e, "연결하지 못했습니다.");
  }
}

export async function linkSaemProgram(programId: string, businessProgramId: string | null): Promise<Result> {
  try {
    const actor = await manager();
    if (!isUuid(programId) || (businessProgramId !== null && !isUuid(businessProgramId))) return { ok: false, message: "잘못된 요청입니다." };
    await setProgramLink(actor, programId, businessProgramId);
    return { ok: true };
  } catch (e) {
    return fail(e, "연결하지 못했습니다.");
  }
}

export async function applySaemSuggestions(): Promise<Result<{ linked: number; left: number }>> {
  try {
    const actor = await manager();
    return { ok: true, ...(await applySuggestedLinks(actor)) };
  } catch (e) {
    return fail(e, "기본 제안을 적용하지 못했습니다.");
  }
}

export async function syncSaemRounds(opts: { projectId?: string; termId?: string }): Promise<Result<{ result: RoundSyncResult }>> {
  try {
    const actor = await manager();
    if (opts.projectId && !isUuid(opts.projectId)) return { ok: false, message: "잘못된 요청입니다." };
    if (opts.termId && !isUuid(opts.termId)) return { ok: false, message: "잘못된 요청입니다." };
    const result = await syncRoundsFromTerms(actor, opts.termId ? { termIds: [opts.termId] } : { projectId: opts.projectId });
    revalidatePath("/business-years");
    return { ok: true, result };
  } catch (e) {
    return fail(e, "회차를 만들지 못했습니다.");
  }
}

export async function getBangkaYearSummary(year: number): Promise<Result<{ summary: BangkaYearSummary }>> {
  try {
    if (!(await resolveBusinessProgramEditor())) return { ok: false, message: "재직 중인 직원만 볼 수 있습니다." };
    const y = Number(year);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) return { ok: false, message: "연도가 올바르지 않습니다." };
    const [st, se, ab] = await Promise.all([
      supabaseAdmin.from("bk_students").select("id, class_code, status, enrolled_on, left_on"),
      supabaseAdmin.from("bk_class_sessions").select("session_date, scope").gte("session_date", `${y}-01-01`).lte("session_date", `${y}-12-31`),
      supabaseAdmin.from("bk_absences").select("student_id, start_date, end_date, status").eq("status", "approved"),
    ]);
    for (const q of [st, se, ab]) if (q.error) throw new Error(q.error.message);
    return {
      ok: true,
      summary: summarizeBangkaYear(y, (st.data ?? []) as BkStudent[], (se.data ?? []) as BkSession[], (ab.data ?? []) as BkAbsence[]),
    };
  } catch (e) {
    return fail(e, "방카 요약을 불러오지 못했습니다.");
  }
}
