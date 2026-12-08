"use server";

// =====================================================================
// 기관방문 직접 등록(홈페이지 신청 없이 온 방문·과거 기록, 2026-12) — M0·facility(시설관리)만.
//   * 저장: erp_institution_visits 에 source='manual', created_by, 신청번호는 DB 기본값(-1, -2 … 음수 시퀀스).
//     ERP 동기화는 양수 번호만 읽고 삭제 표시하므로 직접 등록 행을 건드리지 않습니다(lib/erp/institutionSync).
//   * 알림 없음: notified_at 을 등록 시각으로 채워 슬랙·공지 대상에서 빠집니다.
//   * 방문 상태: 방문일 ≤ 오늘 → 방문함(실제 인원 = 적은 인원), 앞으로 → 예정.
//   * 마감된 해(erp_institution_visit_ledger_years.closed)에는 등록·수정·삭제 불가.
//   * 등록·수정·삭제 뒤 그 달 사업실적 '회의 및 기관방문' 자동 행 재계산(방문함만 들어감).
//   * 규칙(검증·인원 뽑기·자동 추정·중복 판정)은 lib/erp/institutionManual(순수 함수).
// =====================================================================

import { revalidatePath } from "next/cache";
import ExcelJS from "exceljs";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { canRevealApplicantTel, resolveSensitiveActor } from "@/lib/sensitiveServer";
import { ledgerYearStates } from "@/lib/erp/institutionView";
import { syncVisitsToBusinessResults } from "@/lib/businessVisitSync";
import { kstTodayYmd } from "@/lib/erp/duty";
import {
  MANUAL_HEADERS,
  MANUAL_MAX_ROWS,
  buildManualPreview,
  cellText,
  findSimilarVisit,
  validateManualInput,
  type ExistingVisitKey,
  type ManualInput,
  type ManualPreview,
  type ManualRecord,
} from "@/lib/erp/institutionManual";

const TABLE = "erp_institution_visits";
const SQL_MISSING = "직접 등록 칸이 아직 준비되지 않았습니다(관리자 SQL 적용 필요).";
const MAX_FILE_BYTES = 5 * 1024 * 1024;

type Fail = { ok: false; message: string };

async function actorOrFail(): Promise<{ ok: true; name: string } | Fail> {
  const a = await resolveSensitiveActor();
  if (!a || !canRevealApplicantTel(a)) return { ok: false, message: "직접 등록은 관장·부장 또는 시설관리 담당자만 할 수 있습니다." };
  return { ok: true, name: a.name };
}

async function closedYears(): Promise<Set<number>> {
  const { years } = await ledgerYearStates();
  return new Set([...years.values()].filter((y) => y.closed).map((y) => y.year));
}

const dbMessage = (e: { code?: string; message: string }) =>
  e.code === "42703" || e.code === "23514" || e.code === "23502" ? `${SQL_MISSING} (${e.message})` : e.message;

// 같은 방문일의 기존 기록(삭제된 홈페이지 신청 제외) — 중복 판정용.
async function existingOn(dates: string[]): Promise<ExistingVisitKey[]> {
  const out: ExistingVisitKey[] = [];
  const uniq = [...new Set(dates)];
  for (let i = 0; i < uniq.length; i += 200) {
    const { data, error } = await supabaseAdmin
      .from(TABLE)
      .select("institution_visit_id, institution_name, visit_date")
      .is("removed_at", null)
      .in("visit_date", uniq.slice(i, i + 200));
    if (error) throw new Error(`기존 기록을 확인하지 못했습니다: ${error.message}`);
    for (const r of (data ?? []) as { institution_visit_id: number; institution_name: string | null; visit_date: string | null }[]) {
      out.push({ id: Number(r.institution_visit_id), institutionName: r.institution_name ?? "", visitDate: r.visit_date });
    }
  }
  return out;
}

function rowFor(rec: ManualRecord, by: string, now: string) {
  return {
    source: "manual",
    created_by: by,
    institution_name: rec.institutionName,
    visit_date: rec.visitDate,
    visit_time_text: rec.visitTime,
    person_count_text: rec.personsText,
    purpose: rec.purpose,
    registered_at: now,
    raw: null,
    first_seen_at: now,
    last_seen_at: now,
    synced_at: now,
    removed_at: null,
    notified_at: now,
    notify_note: "manual(직접 등록 — 알림 없음)",
    persons_auto: rec.persons,
    persons_actual: rec.visitStatus === "visited" ? rec.persons : null,
    visit_status: rec.visitStatus,
    purpose_category: rec.purposeCategory,
    org_type: rec.orgType,
    staff_note: rec.staffNote,
    reviewed_by: by,
    reviewed_at: now,
  };
}

async function resyncMonths(dates: (string | null | undefined)[]): Promise<string | null> {
  const months = new Set(dates.map((d) => d?.slice(0, 7)).filter((m): m is string => !!m && /^\d{4}-\d{2}$/.test(m)));
  const notes: string[] = [];
  for (const ym of [...months].sort()) {
    const v = await syncVisitsToBusinessResults({ year: Number(ym.slice(0, 4)), month: Number(ym.slice(5, 7)) });
    if (v.errors.length || v.warnings.length) notes.push(`${ym}: ${[...v.errors, ...v.warnings].join(" / ")}`);
  }
  if (months.size) revalidatePath("/business-results");
  return notes.length ? notes.join(" · ") : null;
}

function revalidateVisits() {
  revalidatePath("/hr/facility/institution-visits");
  revalidatePath("/institution-visits/[id]", "page");
}

// --- 한 건 직접 등록 ------------------------------------------------------------
export async function createManualInstitutionVisit(
  input: ManualInput,
  force = false
): Promise<{ ok: true; id: number; resultNote: string | null } | { ok: false; message: string; duplicateOf?: string }> {
  const actor = await actorOrFail();
  if (!actor.ok) return actor;
  const today = kstTodayYmd();
  const v = validateManualInput(input, today);
  if (!v.ok) return { ok: false, message: v.errors.join(" · ") };
  const rec = v.record;
  const y = Number(rec.visitDate.slice(0, 4));
  if ((await closedYears()).has(y)) return { ok: false, message: `${y}년 기관방문 대장이 마감되어 등록할 수 없습니다. 관장·master 의 [마감 해제] 뒤 등록하세요.` };

  if (!force) {
    const hit = findSimilarVisit(rec, await existingOn([rec.visitDate]));
    if (hit) {
      const label = `${hit.id < 0 ? "직접 등록" : "홈페이지 신청"} #${Math.abs(hit.id)} ${hit.institutionName}`;
      return { ok: false, message: `같은 날 비슷한 기관 기록이 이미 있습니다(${label}).`, duplicateOf: label };
    }
  }

  const now = new Date().toISOString();
  const { data, error } = await supabaseAdmin.from(TABLE).insert(rowFor(rec, actor.name, now)).select("institution_visit_id").single();
  if (error) return { ok: false, message: `등록하지 못했습니다: ${dbMessage(error)}` };
  const id = Number((data as { institution_visit_id: number }).institution_visit_id);
  console.log(`[기관방문 직접 등록] #${id} ${rec.visitDate} · ${actor.name}`);
  const resultNote = rec.visitStatus === "visited" ? await resyncMonths([rec.visitDate]) : null;
  revalidateVisits();
  return { ok: true, id, resultNote };
}

// --- 엑셀 올리기 ---------------------------------------------------------------
async function parseWorkbook(buf: ArrayBuffer): Promise<{ ok: true; lines: { line: number; input: ManualInput }[] } | Fail> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf);
  } catch {
    return { ok: false, message: "엑셀(.xlsx) 파일을 읽지 못했습니다. 양식을 내려받아 그 파일에 적어 주세요." };
  }
  const norm = (s: string) => s.replace(/\s+/g, "");
  const want = MANUAL_HEADERS.map(norm);
  for (const ws of wb.worksheets) {
    // 처음 10행 안에서 머리줄(방문일·기관명이 있는 줄)을 찾습니다.
    let headRow = 0;
    const col = new Map<string, number>();
    for (let r = 1; r <= Math.min(10, ws.rowCount); r++) {
      const row = ws.getRow(r);
      const names = new Map<string, number>();
      row.eachCell({ includeEmpty: false }, (cell, c) => names.set(norm(cellText(cell.value)), c));
      if (names.has("방문일") && names.has("기관명")) {
        headRow = r;
        for (const h of want) if (names.has(h)) col.set(h, names.get(h)!);
        break;
      }
    }
    if (!headRow) continue;
    const lines: { line: number; input: ManualInput }[] = [];
    for (let r = headRow + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const get = (h: string, kind: "date" | "time" | "text" = "text") => {
        const c = col.get(h);
        return c ? cellText(row.getCell(c).value, kind).trim() : "";
      };
      const input: ManualInput = {
        visitDate: get("방문일", "date"),
        visitTime: get("시간", "time"),
        institutionName: get("기관명"),
        persons: get("인원"),
        purpose: get("목적"),
        orgType: get("기관유형"),
        staffNote: get("비고"),
      };
      if (Object.values(input).every((x) => !x)) continue;
      lines.push({ line: r, input });
      if (lines.length > MANUAL_MAX_ROWS) return { ok: false, message: `한 번에 ${MANUAL_MAX_ROWS}행까지 올릴 수 있습니다. 파일을 나눠 주세요.` };
    }
    return { ok: true, lines };
  }
  return { ok: false, message: "'방문일'·'기관명' 머리줄을 찾지 못했습니다. 양식을 내려받아 그 칸에 맞춰 적어 주세요." };
}

export async function previewManualInstitutionUpload(form: FormData): Promise<{ ok: true; preview: ManualPreview } | Fail> {
  const actor = await actorOrFail();
  if (!actor.ok) return actor;
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "엑셀 파일을 고르세요." };
  if (file.size > MAX_FILE_BYTES) return { ok: false, message: "파일이 너무 큽니다(5MB 이하)." };
  const parsed = await parseWorkbook(await file.arrayBuffer());
  if (!parsed.ok) return parsed;
  if (parsed.lines.length === 0) return { ok: false, message: "머리줄 아래에 적힌 기록이 없습니다." };
  try {
    const today = kstTodayYmd();
    const dates = parsed.lines
      .map((l) => validateManualInput(l.input, today))
      .flatMap((v) => (v.ok ? [v.record.visitDate] : []));
    const preview = buildManualPreview(parsed.lines, await existingOn(dates), today, await closedYears());
    return { ok: true, preview };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "미리보기를 만들지 못했습니다." };
  }
}

export async function commitManualInstitutionUpload(
  lines: { line: number; input: ManualInput }[],
  includeDuplicates: boolean
): Promise<{ ok: true; created: number; skippedDuplicates: number; errors: number; resultNote: string | null } | Fail> {
  const actor = await actorOrFail();
  if (!actor.ok) return actor;
  if (!Array.isArray(lines) || lines.length === 0) return { ok: false, message: "등록할 기록이 없습니다." };
  if (lines.length > MANUAL_MAX_ROWS) return { ok: false, message: `한 번에 ${MANUAL_MAX_ROWS}행까지 등록할 수 있습니다.` };
  // 브라우저가 보낸 값은 다시 검사합니다(미리보기와 같은 규칙).
  const safeLines = lines.map((l) => ({
    line: Math.trunc(Number(l?.line)) || 0,
    input: {
      visitDate: String(l?.input?.visitDate ?? ""),
      visitTime: String(l?.input?.visitTime ?? ""),
      institutionName: String(l?.input?.institutionName ?? ""),
      persons: String(l?.input?.persons ?? ""),
      purpose: String(l?.input?.purpose ?? ""),
      orgType: String(l?.input?.orgType ?? ""),
      staffNote: String(l?.input?.staffNote ?? ""),
    },
  }));
  const today = kstTodayYmd();
  let preview: ManualPreview;
  try {
    const dates = safeLines.map((l) => validateManualInput(l.input, today)).flatMap((v) => (v.ok ? [v.record.visitDate] : []));
    preview = buildManualPreview(safeLines, await existingOn(dates), today, await closedYears());
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "기존 기록을 확인하지 못했습니다." };
  }
  const picked = preview.rows.filter((r) => r.record && (includeDuplicates || !r.duplicateOf)).map((r) => r.record!);
  if (picked.length === 0) return { ok: false, message: "등록할 정상 기록이 없습니다(오류·중복으로 보이는 기록만 있음)." };

  const now = new Date().toISOString();
  const rows = picked.map((rec) => rowFor(rec, actor.name, now));
  let created = 0;
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await supabaseAdmin.from(TABLE).insert(rows.slice(i, i + 200));
    if (error) {
      return {
        ok: false,
        message: `${created}건 등록 뒤 멈췄습니다: ${dbMessage(error)} — 미리보기를 다시 하면 이미 등록된 것은 '이미 있는 것'으로 표시됩니다.`,
      };
    }
    created += Math.min(200, rows.length - i);
  }
  console.log(`[기관방문 엑셀 올리기] ${created}건 · ${actor.name}`);
  const resultNote = await resyncMonths(picked.filter((r) => r.visitStatus === "visited").map((r) => r.visitDate));
  revalidateVisits();
  return {
    ok: true,
    created,
    skippedDuplicates: includeDuplicates ? 0 : preview.duplicate,
    errors: preview.error,
    resultNote,
  };
}

// --- 상세: 직접 등록 내용 수정·삭제 ------------------------------------------------
async function loadManual(id: number): Promise<
  | { ok: true; row: { visit_date: string | null; visit_status: string; persons_actual: number | null; persons_auto: number | null; source: string } }
  | Fail
> {
  if (!Number.isFinite(id) || id >= 0) return { ok: false, message: "직접 등록한 기록만 고치거나 지울 수 있습니다." };
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select("visit_date, visit_status, persons_actual, persons_auto, source")
    .eq("institution_visit_id", id)
    .maybeSingle();
  if (error) return { ok: false, message: dbMessage(error) };
  if (!data) return { ok: false, message: "기록을 찾을 수 없습니다." };
  const row = data as { visit_date: string | null; visit_status: string; persons_actual: number | null; persons_auto: number | null; source: string };
  if (row.source !== "manual") return { ok: false, message: "홈페이지 신청은 여기서 고치거나 지울 수 없습니다." };
  return { ok: true, row };
}

export async function updateManualInstitutionVisit(
  visitId: number,
  input: ManualInput
): Promise<{ ok: true; resultNote: string | null } | Fail> {
  const actor = await actorOrFail();
  if (!actor.ok) return actor;
  const id = Math.trunc(Number(visitId));
  const cur = await loadManual(id);
  if (!cur.ok) return cur;
  const v = validateManualInput(input, kstTodayYmd());
  if (!v.ok) return { ok: false, message: v.errors.join(" · ") };
  const rec = v.record;
  const closed = await closedYears();
  const before = cur.row.visit_date ? Number(cur.row.visit_date.slice(0, 4)) : null;
  const after = Number(rec.visitDate.slice(0, 4));
  for (const y of [before, after]) {
    if (y != null && closed.has(y)) return { ok: false, message: `${y}년 기관방문 대장이 마감되어 고칠 수 없습니다. 관장·master 의 [마감 해제] 뒤 고치세요.` };
  }
  // 내용만 고칩니다 — 방문 상태는 아래 '대장 정리'에서. 인원을 바꾸면 방문함이면 실제 인원도 함께.
  const personsChanged = (cur.row.persons_auto ?? null) !== rec.persons;
  const patch: Record<string, unknown> = {
    institution_name: rec.institutionName,
    visit_date: rec.visitDate,
    visit_time_text: rec.visitTime,
    person_count_text: rec.personsText,
    persons_auto: rec.persons,
    purpose: rec.purpose,
    org_type: rec.orgType,
    staff_note: rec.staffNote,
    reviewed_by: actor.name,
    reviewed_at: new Date().toISOString(),
  };
  if (personsChanged && cur.row.visit_status === "visited") patch.persons_actual = rec.persons;
  const { error } = await supabaseAdmin.from(TABLE).update(patch).eq("institution_visit_id", id).eq("source", "manual");
  if (error) return { ok: false, message: `저장하지 못했습니다: ${dbMessage(error)}` };
  const resultNote = await resyncMonths([cur.row.visit_date, rec.visitDate]);
  revalidateVisits();
  return { ok: true, resultNote };
}

export async function deleteManualInstitutionVisit(visitId: number): Promise<{ ok: true; resultNote: string | null } | Fail> {
  const actor = await actorOrFail();
  if (!actor.ok) return actor;
  const id = Math.trunc(Number(visitId));
  const cur = await loadManual(id);
  if (!cur.ok) return cur;
  const y = cur.row.visit_date ? Number(cur.row.visit_date.slice(0, 4)) : null;
  if (y != null && (await closedYears()).has(y)) {
    return { ok: false, message: `${y}년 기관방문 대장이 마감되어 지울 수 없습니다. 관장·master 의 [마감 해제] 뒤 지우세요.` };
  }
  const { error } = await supabaseAdmin.from(TABLE).delete().eq("institution_visit_id", id).eq("source", "manual");
  if (error) return { ok: false, message: `지우지 못했습니다: ${dbMessage(error)}` };
  console.log(`[기관방문 직접 등록 삭제] #${id} · ${actor.name}`);
  const resultNote = cur.row.visit_status === "visited" ? await resyncMonths([cur.row.visit_date]) : null;
  revalidateVisits();
  return { ok: true, resultNote };
}
