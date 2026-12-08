"use server";

// =====================================================================
// 기관방문 신청자 연락처 [보기] — M0·facility(시설관리) 직무만.
//   누를 때마다 sensitive_access_logs 1건(field='applicant_phone'). 기록에 실패하면
//   값을 내주지 않습니다. 화면은 30초 뒤 다시 가립니다(ApplicantTelReveal).
// =====================================================================

import { revalidatePath } from "next/cache";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isOrgType, isPurposeCategory, isVisitStatus, parsePersons } from "@/lib/erp/institutionClassify";
import { syncVisitsToBusinessResults } from "@/lib/businessVisitSync";
import { isManagerAdmin } from "@/app/actions";
import { listInstitutionVisits, ledgerYearStates } from "@/lib/erp/institutionView";
import { computeLedgerNumbers } from "@/lib/erp/institutionLedger";
import { kstTodayYmd } from "@/lib/erp/duty";
import {
  canRevealApplicantTel,
  logSensitiveAccess,
  readInstitutionApplicantTel,
  resolveSensitiveActor,
} from "@/lib/sensitiveServer";

// 마감된 해(erp_institution_visit_ledger_years.closed) — 표가 없으면(SQL 적용 전) 빈 집합.
async function closedLedgerYears(): Promise<Set<number>> {
  const { years } = await ledgerYearStates();
  return new Set([...years.values()].filter((y) => y.closed).map((y) => y.year));
}
const closedMessage = (year: number) =>
  `${year}년 기관방문 대장이 마감되어 방문 상태·인원은 고칠 수 없습니다. 관장·master 가 [마감 해제](사유 기록) 후 고치세요.`;

export async function revealInstitutionApplicantTel(
  visitId: number
): Promise<{ ok: true; tel: string } | { ok: false; message: string }> {
  const actor = await resolveSensitiveActor();
  if (!actor || !canRevealApplicantTel(actor)) {
    return { ok: false, message: "신청자 연락처는 관장·부장 또는 시설관리 담당자만 볼 수 있습니다." };
  }
  const id = Math.trunc(Number(visitId));
  if (!Number.isFinite(id) || id <= 0) return { ok: false, message: "신청을 찾을 수 없습니다." };
  const tel = await readInstitutionApplicantTel(id);
  if (!tel) return { ok: false, message: "등록된 연락처가 없습니다." };
  const logged = await logSensitiveAccess({
    actor,
    targetTable: "erp_institution_visits",
    targetId: String(id),
    field: "applicant_phone",
    purpose: "기관방문 신청자 연락처 확인",
  });
  if (!logged) return { ok: false, message: "열람 기록을 남기지 못해 표시하지 않습니다. 잠시 뒤 다시 시도하세요." };
  return { ok: true, tel };
}

// =====================================================================
// 기관방문 대장 정리 칸 저장 — M0·facility(시설관리) 직무만. 수정자·시각(reviewed_by/at) 기록.
//   방문 상태·실제 인원·목적 분류·기관 유형·메모. 홈페이지 내용(기관명·방문일 등)은 고치지 않습니다.
//   저장하면 그 방문 달의 사업실적 '회의 및 기관방문' 자동 행을 다시 계산합니다
//   (제출·수기 수정 행은 숫자 보존 — lib/businessVisitSync).
// =====================================================================
export type VisitLedgerInput = {
  visitStatus: string;
  personsActual: string; // 빈 값 = 지움(글자에서 뽑은 인원 사용)
  purposeCategory: string;
  orgType: string;
  staffNote: string;
};

export async function saveInstitutionVisitLedger(
  visitId: number,
  input: VisitLedgerInput
): Promise<{ ok: true; resultNote: string | null } | { ok: false; message: string }> {
  const actor = await resolveSensitiveActor();
  if (!actor || !canRevealApplicantTel(actor)) {
    return { ok: false, message: "기관방문 정리는 관장·부장 또는 시설관리 담당자만 할 수 있습니다." };
  }
  const id = Math.trunc(Number(visitId));
  if (!Number.isFinite(id) || id === 0) return { ok: false, message: "신청을 찾을 수 없습니다." };
  if (!isVisitStatus(input.visitStatus)) return { ok: false, message: "방문 상태를 고르세요." };
  if (!isPurposeCategory(input.purposeCategory)) return { ok: false, message: "목적 분류를 고르세요." };
  if (!isOrgType(input.orgType)) return { ok: false, message: "기관 유형을 고르세요." };
  const raw = String(input.personsActual ?? "").trim();
  let personsActual: number | null = null;
  if (raw) {
    if (!/^\d{1,4}$/.test(raw)) return { ok: false, message: "실제 인원은 0~9999 사이 숫자로 적어 주세요." };
    personsActual = Number(raw);
  }
  const note = String(input.staffNote ?? "").replace(/\r\n?/g, "\n").trim();
  if (note.length > 1000) return { ok: false, message: "메모는 1000자 이내로 적어 주세요." };

  const { data: before, error: beforeError } = await supabaseAdmin
    .from("erp_institution_visits")
    .select("visit_date, visit_status, persons_actual")
    .eq("institution_visit_id", id)
    .maybeSingle();
  if (beforeError) {
    return {
      ok: false,
      message: beforeError.code === "42703" ? "정리 칸이 아직 준비되지 않았습니다(관리자 SQL 적용 필요)." : beforeError.message,
    };
  }
  if (!before) return { ok: false, message: "신청을 찾을 수 없습니다." };

  // 마감된 해 — 방문 상태·실제 인원은 그대로여야 합니다(분류·메모는 고칠 수 있음).
  const prev = before as { visit_date: string | null; visit_status: string | null; persons_actual: number | null };
  if (prev.visit_date) {
    const y = Number(prev.visit_date.slice(0, 4));
    const changed = (prev.visit_status ?? "scheduled") !== input.visitStatus || (prev.persons_actual ?? null) !== personsActual;
    if (changed && (await closedLedgerYears()).has(y)) return { ok: false, message: closedMessage(y) };
  }

  const { error } = await supabaseAdmin
    .from("erp_institution_visits")
    .update({
      visit_status: input.visitStatus,
      persons_actual: personsActual,
      purpose_category: input.purposeCategory,
      org_type: input.orgType,
      staff_note: note || null,
      reviewed_by: actor.name,
      reviewed_at: new Date().toISOString(),
    })
    .eq("institution_visit_id", id);
  if (error) {
    return {
      ok: false,
      message: error.code === "42703" ? "정리 칸이 아직 준비되지 않았습니다(관리자 SQL 적용 필요)." : `저장하지 못했습니다: ${error.message}`,
    };
  }

  // 사업실적 자동 행 — 방문 달.
  let resultNote: string | null = null;
  const vd = (before as { visit_date: string | null }).visit_date;
  if (vd) {
    const v = await syncVisitsToBusinessResults({ year: Number(vd.slice(0, 4)), month: Number(vd.slice(5, 7)) });
    if (v.errors.length || v.warnings.length) resultNote = [...v.errors, ...v.warnings].join(" / ");
    revalidatePath("/business-results");
  }
  revalidatePath(`/institution-visits/${id}`);
  revalidatePath("/hr/facility/institution-visits");
  return { ok: true, resultNote };
}

// =====================================================================
// 기관방문 대장 — 목록에서 상태 일괄 처리(2026-12). M0·facility 만.
//   [방문함으로][취소로][노쇼로][시험으로] + 줄마다 상태 선택 상자(같은 액션, id 1개).
//   * 상태만 바꿉니다. 실제 인원(persons_actual)은 건드리지 않으므로 비어 있으면 글자에서
//     읽은 인원(persons_auto)이 그대로 쓰입니다. persons_auto 가 비어 있으면 글자에서 뽑아 채웁니다.
//   * 수정자·시각(reviewed_by/at) 기록. 바뀐 방문 달마다 사업실적 자동 행 다시 계산.
// =====================================================================
const BULK_MAX = 200;

export async function bulkSetInstitutionVisitStatus(
  visitIds: number[],
  visitStatus: string
): Promise<{ ok: true; updated: number; resultNote: string | null } | { ok: false; message: string }> {
  const actor = await resolveSensitiveActor();
  if (!actor || !canRevealApplicantTel(actor)) {
    return { ok: false, message: "기관방문 정리는 관장·부장 또는 시설관리 담당자만 할 수 있습니다." };
  }
  if (!isVisitStatus(visitStatus)) return { ok: false, message: "바꿀 상태를 고르세요." };
  const ids = [...new Set((Array.isArray(visitIds) ? visitIds : []).map((v) => Math.trunc(Number(v))))].filter(
    (n) => Number.isFinite(n) && n !== 0
  );
  if (ids.length === 0) return { ok: false, message: "처리할 신청을 고르세요." };
  if (ids.length > BULK_MAX) return { ok: false, message: `한 번에 ${BULK_MAX}건까지 처리할 수 있습니다.` };

  const { data: before, error: beforeError } = await supabaseAdmin
    .from("erp_institution_visits")
    .select("institution_visit_id, visit_date, person_count_text, persons_auto")
    .in("institution_visit_id", ids);
  if (beforeError) {
    return {
      ok: false,
      message: beforeError.code === "42703" ? "정리 칸이 아직 준비되지 않았습니다(관리자 SQL 적용 필요)." : beforeError.message,
    };
  }
  const found = (before ?? []) as { institution_visit_id: number; visit_date: string | null; person_count_text: string | null; persons_auto: number | null }[];
  if (found.length === 0) return { ok: false, message: "신청을 찾을 수 없습니다." };

  // 마감된 해의 신청이 섞여 있으면 하나도 바꾸지 않습니다.
  const closed = await closedLedgerYears();
  if (closed.size) {
    const hit = [...new Set(found.map((r) => (r.visit_date ? Number(r.visit_date.slice(0, 4)) : 0)).filter((y) => closed.has(y)))];
    if (hit.length) {
      const n = found.filter((r) => r.visit_date && closed.has(Number(r.visit_date.slice(0, 4)))).length;
      return { ok: false, message: `고른 신청 중 ${n}건이 마감된 ${hit.sort().join("·")}년 대장에 있어 처리하지 않았습니다. ${closedMessage(hit[0])}` };
    }
  }

  const now = new Date().toISOString();
  const { error } = await supabaseAdmin
    .from("erp_institution_visits")
    .update({ visit_status: visitStatus, reviewed_by: actor.name, reviewed_at: now })
    .in(
      "institution_visit_id",
      found.map((r) => r.institution_visit_id)
    );
  if (error) {
    return {
      ok: false,
      message: error.code === "42703" ? "정리 칸이 아직 준비되지 않았습니다(관리자 SQL 적용 필요)." : `저장하지 못했습니다: ${error.message}`,
    };
  }

  // 방문함 — 글자에서 읽은 인원이 저장돼 있지 않으면 채워 둡니다(직원 값 persons_actual 은 그대로).
  if (visitStatus === "visited") {
    for (const r of found) {
      if (r.persons_auto != null) continue;
      const n = parsePersons(r.person_count_text);
      if (n == null) continue;
      await supabaseAdmin
        .from("erp_institution_visits")
        .update({ persons_auto: n })
        .eq("institution_visit_id", r.institution_visit_id)
        .is("persons_auto", null);
    }
  }

  // 사업실적 자동 행 — 바뀐 방문 달마다.
  const months = new Set(found.map((r) => r.visit_date?.slice(0, 7)).filter((m): m is string => !!m && /^\d{4}-\d{2}$/.test(m)));
  const notes: string[] = [];
  for (const ym of [...months].sort()) {
    const v = await syncVisitsToBusinessResults({ year: Number(ym.slice(0, 4)), month: Number(ym.slice(5, 7)) });
    if (v.errors.length || v.warnings.length) notes.push(`${ym}: ${[...v.errors, ...v.warnings].join(" / ")}`);
  }
  if (months.size) revalidatePath("/business-results");
  revalidatePath("/institution-visits/[id]", "page");
  revalidatePath("/hr/facility/institution-visits");
  return { ok: true, updated: found.length, resultNote: notes.length ? notes.join(" · ") : null };
}

// =====================================================================
// 기관방문 대장 연말 마감 / 마감 해제(2026-12) — 관장·master(isManagerAdmin)만.
//   마감: 그 해 방문함 신청에 번호(2026-001 …)를 고정 저장(ledger_no)하고 그 해 신청 전부 ledger_closed.
//     · 확인 필요(지난 방문인데 예정)나 아직 방문일이 안 온 예정 신청이 남아 있으면 마감하지 않습니다.
//     · 다시 마감하면 그 해 번호를 지우고 새로 매깁니다.
//   해제: 사유 필수. ledger_closed 를 풀고, 저장된 번호는 기록으로 남깁니다(화면은 다시 계산값).
//   해별 상태·이력 = erp_institution_visit_ledger_years(history jsonb 에 덧붙임).
// =====================================================================
const YEARS_TABLE = "erp_institution_visit_ledger_years";
const SQL_MISSING = "대장 마감 칸이 아직 준비되지 않았습니다(관리자 SQL 적용 필요).";

type HistoryItem = { action: "close" | "reopen"; at: string; by: string; count?: number; reason?: string };

async function readYearHistory(year: number): Promise<{ ok: true; history: HistoryItem[] } | { ok: false; message: string }> {
  const { data, error } = await supabaseAdmin.from(YEARS_TABLE).select("history").eq("year", year).maybeSingle();
  if (error) return { ok: false, message: error.code === "42P01" || error.code === "PGRST205" ? SQL_MISSING : error.message };
  const h = (data as { history?: unknown } | null)?.history;
  return { ok: true, history: Array.isArray(h) ? (h as HistoryItem[]) : [] };
}

const validYear = (y: number) => Number.isInteger(y) && y >= 2000 && y <= 2100;

export async function closeInstitutionLedgerYear(
  year: number
): Promise<{ ok: true; count: number; resultNote: string | null } | { ok: false; message: string }> {
  if (!(await isManagerAdmin())) return { ok: false, message: "대장 마감은 관장·master 만 할 수 있습니다." };
  const y = Math.trunc(Number(year));
  if (!validYear(y)) return { ok: false, message: "연도를 확인하세요." };
  const today = kstTodayYmd();
  if (y > Number(today.slice(0, 4))) return { ok: false, message: "아직 오지 않은 해는 마감할 수 없습니다." };
  const actor = await resolveSensitiveActor();
  const by = actor?.name ?? "관리자";

  const hist = await readYearHistory(y);
  if (!hist.ok) return hist;

  const rows = await listInstitutionVisits();
  if (rows.length && !rows[0].closeReady) return { ok: false, message: SQL_MISSING };
  const yearRows = rows.filter((r) => r.visitDate && Number(r.visitDate.slice(0, 4)) === y);
  const check = yearRows.filter((r) => r.needsCheck).length;
  if (check) return { ok: false, message: `${y}년에 확인 필요(방문일이 지났는데 예정) 신청이 ${check}건 있습니다. 방문함·노쇼·취소로 정리한 뒤 마감하세요.` };
  const pending = yearRows.filter((r) => !r.removed && r.visitStatus === "scheduled" && (r.visitDate ?? "") >= today).length;
  if (pending) return { ok: false, message: `${y}년에 아직 방문일이 오지 않은 예정 신청이 ${pending}건 있습니다. 그 해 방문이 모두 끝난 뒤 마감하세요.` };

  const numbers = computeLedgerNumbers(rows, y);
  const start = `${y}-01-01`;
  const end = `${y}-12-31`;

  // 1) 그 해 번호 비우기(다시 마감할 때 옛 번호 정리) → 2) 번호 저장 → 3) 그 해 전부 마감 표시 → 4) 해 상태.
  const clear = await supabaseAdmin
    .from("erp_institution_visits")
    .update({ ledger_no: null })
    .gte("visit_date", start)
    .lte("visit_date", end)
    .not("ledger_no", "is", null);
  if (clear.error) return { ok: false, message: clear.error.code === "42703" ? SQL_MISSING : `마감하지 못했습니다: ${clear.error.message}` };
  for (const n of numbers) {
    const { error } = await supabaseAdmin.from("erp_institution_visits").update({ ledger_no: n.no }).eq("institution_visit_id", n.id);
    if (error) return { ok: false, message: `번호 저장 중 멈췄습니다(${n.no}): ${error.message} — 다시 [마감]을 누르면 처음부터 다시 매깁니다.` };
  }
  const lock = await supabaseAdmin.from("erp_institution_visits").update({ ledger_closed: true }).gte("visit_date", start).lte("visit_date", end);
  if (lock.error) return { ok: false, message: `마감 표시를 저장하지 못했습니다: ${lock.error.message}` };

  const at = new Date().toISOString();
  const { error: yErr } = await supabaseAdmin.from(YEARS_TABLE).upsert(
    {
      year: y,
      closed: true,
      closed_at: at,
      closed_by: by,
      closed_count: numbers.length,
      history: [...hist.history, { action: "close", at, by, count: numbers.length }],
      updated_at: at,
    },
    { onConflict: "year" }
  );
  if (yErr) return { ok: false, message: `마감 상태를 저장하지 못했습니다: ${yErr.message}` };
  console.log(`[기관방문 대장 마감] ${y}년 ${numbers.length}건 · ${by}`);

  revalidatePath("/hr/facility/institution-visits");
  revalidatePath("/institution-visits/[id]", "page");
  return { ok: true, count: numbers.length, resultNote: null };
}

export async function reopenInstitutionLedgerYear(year: number, reason: string): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!(await isManagerAdmin())) return { ok: false, message: "마감 해제는 관장·master 만 할 수 있습니다." };
  const y = Math.trunc(Number(year));
  if (!validYear(y)) return { ok: false, message: "연도를 확인하세요." };
  const why = String(reason ?? "").replace(/\s+/g, " ").trim();
  if (why.length < 2) return { ok: false, message: "마감 해제 사유를 적어 주세요." };
  if (why.length > 300) return { ok: false, message: "사유는 300자 이내로 적어 주세요." };
  const actor = await resolveSensitiveActor();
  const by = actor?.name ?? "관리자";

  const hist = await readYearHistory(y);
  if (!hist.ok) return hist;

  const unlock = await supabaseAdmin
    .from("erp_institution_visits")
    .update({ ledger_closed: false })
    .gte("visit_date", `${y}-01-01`)
    .lte("visit_date", `${y}-12-31`);
  if (unlock.error) return { ok: false, message: unlock.error.code === "42703" ? SQL_MISSING : `마감 해제하지 못했습니다: ${unlock.error.message}` };

  const at = new Date().toISOString();
  const { error } = await supabaseAdmin.from(YEARS_TABLE).upsert(
    {
      year: y,
      closed: false,
      reopened_at: at,
      reopened_by: by,
      reopen_reason: why,
      history: [...hist.history, { action: "reopen", at, by, reason: why }],
      updated_at: at,
    },
    { onConflict: "year" }
  );
  if (error) return { ok: false, message: `마감 해제 상태를 저장하지 못했습니다: ${error.message}` };
  console.log(`[기관방문 대장 마감 해제] ${y}년 · ${by} · 사유: ${why}`);

  revalidatePath("/hr/facility/institution-visits");
  revalidatePath("/institution-visits/[id]", "page");
  return { ok: true };
}
