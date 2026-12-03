// =====================================================================
// 기관방문 대장 → 사업실적 '회의 및 기관방문' 월별 자동 행 (2026-12 관장 지시)
//
//   대관 자동 행(lib/businessRentalSync)과 같은 규칙·같은 쓰기 경로(lib/businessResultsWrite)를 씁니다.
//     · 대상: erp_institution_visits 중 visit_status='visited'(방문함), 홈페이지에서 삭제된 것 제외.
//     · 인원: persons_actual(직원이 고친 실제 인원) → 없으면 persons_auto(글자에서 뽑은 값) → 그것도
//       없으면 글자를 바로 읽은 값 → 0.
//     · 구분: 기관 유형 '학교'·'대학' 은 청소년, 나머지는 기타 — 대관 실적과 같은 기준(isYouthOrgType).
//       직원이 행을 고치면 그 값을 존중.
//     · 한 방문 = 1회(세부행 '회차'), 운영일수 = 방문한 날짜 수.
//   ★ 행 처리 규칙 — 같은 사업·연·월에 행을 2개 만들지 않는다.
//     a. 자동 행 + 제출(submitted) 또는 사람이 고침(manual_override) → 숫자 그대로, snapshot 만.
//     b. 자동 행 + 둘 다 아님 → 숫자·세부행 갱신. 방문함이 0건이 되면 행 삭제.
//     c. 자동 행 없음 + 같은 사업·연·월에 다른 행(수기·제출 등)이 있음 → 만들지 않고 경고만
//        (대관과 달리 수기 행을 채택·합치지 않음 — 관장 지시).
//     d. 자동 행 없음 + 방문함 0건 → 만들지 않음.
//     e. 자동 행 없음 → 새로 생성(status='draft').
//   * 실패는 throw 하지 않고 errors[] 에 담아 돌려줍니다. "use server" 아님 — 호출부가 인증.
// =====================================================================

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  deleteBusinessResultRow,
  replaceResultDetailRows,
  writeBusinessResultRow,
  type ResultDetailInput,
} from "@/lib/businessResultsWrite";
import { isMeetingVisitProgram } from "@/lib/erp/institutionFormat";
import { isYouthOrgType, parsePersons, visitPersons } from "@/lib/erp/institutionClassify";
import type { RentalSnapshot } from "@/lib/businessRentalSync";

export const VISIT_SOURCE_TYPE = "institution_visit";
export const VISIT_AUTHOR_NAME = "자동(홈페이지 기관방문)";

const p2 = (n: number) => String(n).padStart(2, "0");

export function visitSourceKey(year: number, month: number) {
  return `visits:${year}-${p2(month)}`;
}
export function parseVisitSourceKey(key: string | null | undefined): { year: number; month: number } | null {
  const m = /^visits:(\d{4})-(\d{2})$/.exec(key ?? "");
  return m ? { year: Number(m[1]), month: Number(m[2]) } : null;
}

export type VisitResultSyncSummary = {
  year: number;
  month: number;
  action: "created" | "updated" | "snapshotOnly" | "deleted" | "skippedExistingManual" | "skippedEmpty" | "error";
  visits: number;
  participants: number;
  resultId?: string;
  warnings: string[];
  errors: string[];
};

type VisitRow = {
  institution_visit_id: number;
  institution_name: string | null;
  visit_date: string;
  person_count_text: string | null;
  persons_auto: number | null;
  persons_actual: number | null;
  org_type: string | null;
  purpose_category: string | null;
};

export type VisitAggregate = {
  sessions: number;
  operating_days: number;
  participants: number;
  youth: number;
  other: number;
  dates: string[];
  details: ResultDetailInput[];
};

// 순수 집계(테스트용 export).
export function aggregateVisits(rows: VisitRow[]): VisitAggregate {
  const sorted = [...rows].sort((a, b) => a.visit_date.localeCompare(b.visit_date) || a.institution_visit_id - b.institution_visit_id);
  let youth = 0;
  let other = 0;
  const details: ResultDetailInput[] = sorted.map((r, i) => {
    const n = r.persons_actual != null || r.persons_auto != null ? visitPersons(r) : (parsePersons(r.person_count_text) ?? 0);
    const isYouth = isYouthOrgType(r.org_type);
    if (isYouth) youth += n;
    else other += n;
    const name = (r.institution_name ?? "").trim() || "(기관명 없음)";
    return {
      entry_type: "session",
      entry_date: null,
      session_no: i + 1,
      session_days: 1,
      content: `${r.visit_date.slice(5).replace("-", "/")} ${name}${r.purpose_category ? ` (${r.purpose_category})` : ""}`.slice(0, 200),
      participants_youth: isYouth ? n : 0,
      participants_other: isYouth ? 0 : n,
      room_youth: isYouth ? n : 0,
      room_other: isYouth ? 0 : n,
    };
  });
  const dates = [...new Set(sorted.map((r) => r.visit_date))];
  return { sessions: sorted.length, operating_days: dates.length, participants: youth + other, youth, other, dates, details };
}

function numberFields(a: VisitAggregate) {
  return {
    sessions: a.sessions,
    operating_days: a.operating_days,
    participants: a.participants,
    participants_youth: a.youth,
    participants_other: a.other,
    attendance: a.participants,
    attendance_youth: a.youth,
    attendance_other: a.other,
    youth_uses: a.youth,
    other_uses: a.other,
  };
}

async function findProgram(): Promise<{ id: string; name: string; category: string } | null> {
  const { data, error } = await supabaseAdmin.from("business_programs").select("id,name,category_id,is_active");
  if (error) throw new Error(`사업 등록 정보 조회 실패: ${error.message}`);
  const p = ((data ?? []) as { id: string; name: string; category_id: string; is_active: boolean | null }[])
    .filter((x) => isMeetingVisitProgram(x.name))
    .sort((a, b) => Number(b.is_active !== false) - Number(a.is_active !== false))[0];
  if (!p) return null;
  const { data: cat } = await supabaseAdmin.from("business_categories").select("name").eq("id", p.category_id).maybeSingle();
  return { id: p.id, name: p.name, category: (cat as { name?: string } | null)?.name ?? "기타" };
}

async function loadVisited(year: number, month: number): Promise<VisitRow[]> {
  const start = `${year}-${p2(month)}-01`;
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${p2(month + 1)}-01`;
  const { data, error } = await supabaseAdmin
    .from("erp_institution_visits")
    .select("institution_visit_id, institution_name, visit_date, person_count_text, persons_auto, persons_actual, org_type, purpose_category")
    .eq("visit_status", "visited")
    .is("removed_at", null)
    .gte("visit_date", start)
    .lt("visit_date", next)
    .limit(2000);
  if (error) throw new Error(`기관방문 조회 실패: ${error.message}`);
  return (data ?? []) as VisitRow[];
}

export async function syncVisitsToBusinessResults(opts: { year: number; month: number; dryRun?: boolean }): Promise<VisitResultSyncSummary> {
  const { year, month } = opts;
  const ym = `${year}-${p2(month)}`;
  const s: VisitResultSyncSummary = { year, month, action: "error", visits: 0, participants: 0, warnings: [], errors: [] };
  try {
    const program = await findProgram();
    if (!program) {
      s.errors.push("사업 등록 목록에 '회의 및 기관방문'이 없습니다.");
      return s;
    }
    const agg = aggregateVisits(await loadVisited(year, month));
    s.visits = agg.sessions;
    s.participants = agg.participants;
    const now = new Date().toISOString();
    const snapshot: RentalSnapshot = {
      sessions: agg.sessions,
      operating_days: agg.operating_days,
      participants: agg.participants,
      dates: agg.dates,
      synced_at: now,
    };
    const sourceKey = visitSourceKey(year, month);

    const { data: autoData, error: autoError } = await supabaseAdmin
      .from("business_results")
      .select("id,status,manual_override")
      .eq("source_type", VISIT_SOURCE_TYPE)
      .eq("source_key", sourceKey)
      .maybeSingle();
    if (autoError) throw new Error(autoError.message);
    const existing = autoData as { id: string; status: string; manual_override: boolean } | null;

    if (existing) {
      s.resultId = existing.id;
      if (existing.status === "submitted" || existing.manual_override) {
        s.action = "snapshotOnly";
        if (!opts.dryRun) await writeBusinessResultRow(existing.id, { source_snapshot: snapshot, source_synced_at: now });
        return s;
      }
      if (agg.sessions === 0) {
        s.action = "deleted";
        if (!opts.dryRun) await deleteBusinessResultRow(existing.id);
        return s;
      }
      s.action = "updated";
      if (opts.dryRun) return s;
      await writeBusinessResultRow(existing.id, {
        ...numberFields(agg),
        updated_by: VISIT_AUTHOR_NAME,
        updated_at: now,
        source_snapshot: snapshot,
        source_synced_at: now,
      });
      if (!(await replaceResultDetailRows(existing.id, agg.details))) throw new Error("세부입력 테이블이 아직 적용되지 않았습니다.");
      return s;
    }

    // 같은 사업·연·월의 다른 행(수기·옛 복원 행 — program_id 가 비어 있는 행도 이름으로).
    const { data: others, error: otherError } = await supabaseAdmin
      .from("business_results")
      .select("id,program_id,program_name,source_type,status")
      .eq("report_year", year)
      .eq("report_month", month)
      .or(`program_id.eq.${program.id},program_id.is.null`);
    if (otherError) throw new Error(otherError.message);
    const clash = ((others ?? []) as { id: string; program_id: string | null; program_name: string | null; source_type: string | null; status: string }[]).filter(
      (r) => r.source_type !== VISIT_SOURCE_TYPE && (r.program_id === program.id || isMeetingVisitProgram(r.program_name)),
    );
    if (clash.length > 0) {
      s.action = "skippedExistingManual";
      if (agg.sessions > 0) {
        s.warnings.push(
          `[${ym}] '회의 및 기관방문' 수기 행이 이미 있어 자동 행을 만들지 않았습니다(합치지 않음) — 기관방문 대장 방문함 ${agg.sessions}건·${agg.participants}명과 비교해 주세요.`,
        );
      }
      s.resultId = clash[0].id;
      return s;
    }
    if (agg.sessions === 0) {
      s.action = "skippedEmpty";
      return s;
    }
    s.action = "created";
    if (opts.dryRun) return s;
    const id = await writeBusinessResultRow(null, {
      report_year: year,
      report_month: month,
      category: program.category,
      program_id: program.id,
      program_name: program.name,
      manager_name: "",
      ...numberFields(agg),
      status: "draft",
      author_name: VISIT_AUTHOR_NAME,
      updated_by: VISIT_AUTHOR_NAME,
      source_type: VISIT_SOURCE_TYPE,
      source_key: sourceKey,
      manual_override: false,
      source_snapshot: snapshot,
      source_synced_at: now,
    });
    if (!id) throw new Error("생성한 실적 행을 찾을 수 없습니다.");
    s.resultId = id;
    if (!(await replaceResultDetailRows(id, agg.details))) throw new Error("세부입력 테이블이 아직 적용되지 않았습니다.");
    return s;
  } catch (e) {
    s.action = "error";
    s.errors.push(`[회의 및 기관방문 ${ym}] ${e instanceof Error ? e.message : String(e)}`);
    return s;
  }
}

const ACTION_LABEL: Record<VisitResultSyncSummary["action"], string> = {
  created: "새로 만듦",
  updated: "갱신",
  snapshotOnly: "값 보존(제출·수기 수정)",
  deleted: "삭제(방문함 0건)",
  skippedExistingManual: "수기 행 있음 — 건너뜀",
  skippedEmpty: "방문함 없음",
  error: "오류",
};

export function formatVisitSyncSummary(s: VisitResultSyncSummary): string {
  return (
    `기관방문 ${s.year}-${p2(s.month)} · ${ACTION_LABEL[s.action]} · 방문 ${s.visits}건 ${s.participants}명` +
    (s.warnings.length ? ` · 경고: ${s.warnings.join(" / ")}` : "") +
    (s.errors.length ? ` · 오류: ${s.errors.join(" / ")}` : "")
  );
}
