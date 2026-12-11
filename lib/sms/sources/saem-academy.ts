// 출처 ② 동래미래아카데미 수강생 — 차시 고르기(진행 중 차시 기본) → 프로그램 체크.
//   번호: saem_enrollments.contact(본인) + emergency_contact(보호자·비상) — 2026-12 슬랙 #08 이민정 요청.
//     · 숫자만 남겨 비교해 본인=비상 같은 번호면 한 사람만(본인으로) 냅니다.
//     · 형제처럼 다른 수강생과 같은 번호는 공용 계산(lib/sms/recipients)이 목록 전체에서 한 번만 보냅니다
//       (문자 본문은 모든 번호에 똑같이 가고 학생별 치환이 없어 한 번만 보내도 됩니다).
//       본인 번호를 먼저 늘어놓아, 같은 번호가 겹치면 '본인' 쪽이 남습니다.
//     · 선택기 체크 '이번 발송에서 비상연락처 빼기'(filter.noEmergency="1")면 본인 번호만.
//   상태 'active' 만(cancelled 등은 제외).
//   사업 찾기: 고정 id(ACADEMY_PROJECT_ID). 그 행이 없으면 이름 검색('동래미래')으로 대신하고
//   서버 로그에 경고합니다. 차시 이름에 '테스트'가 들어가면 목록에서 뺍니다.
//   사용: M0 또는 saem 직무(수강생 연락처 열람 기준과 같음, lib/saemAccess).

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { kstTodayYmd } from "@/lib/trainings";
import { normalizeWeekdays, weekdaysLabel } from "@/lib/saemSchedule";
import { isValidSmsPhone, normalizeSmsPhone } from "@/lib/sms/text";
import { idsOf, inChunks, str, type ResolvedPerson, type SmsSource } from "./types";

// saem_projects — "동래미래 아카데미"(2026-11-03 확인).
export const ACADEMY_PROJECT_ID = "7be2afdc-6f0a-4f38-bf8a-3425217a7f4c";
export const ACADEMY_PROJECT_KEYWORD = "동래미래";

async function academyProjectIds(): Promise<string[]> {
  const { data: fixed, error: fe } = await supabaseAdmin
    .from("saem_projects")
    .select("id")
    .eq("id", ACADEMY_PROJECT_ID)
    .maybeSingle();
  if (fe) throw new Error(`사업 조회 실패: ${fe.message}`);
  if (fixed) return [ACADEMY_PROJECT_ID];
  console.warn(
    `[sms] 동래미래 사업 고정 id(${ACADEMY_PROJECT_ID})를 찾지 못해 이름 검색('${ACADEMY_PROJECT_KEYWORD}')으로 대신합니다. lib/sms/sources/saem-academy.ts 를 확인하세요.`,
  );
  const { data, error } = await supabaseAdmin
    .from("saem_projects")
    .select("id")
    .ilike("name", `%${ACADEMY_PROJECT_KEYWORD}%`);
  if (error) throw new Error(`사업 조회 실패: ${error.message}`);
  return ((data ?? []) as { id: string }[]).map((p) => p.id);
}

export type AcademyTerm = {
  id: string;
  name: string;
  status: string;
  start_date: string | null;
  end_date: string | null;
};

export async function loadAcademyTerms(): Promise<AcademyTerm[]> {
  const ids = await academyProjectIds();
  if (ids.length === 0) return [];
  const { data, error } = await supabaseAdmin
    .from("saem_terms")
    .select("id, name, status, start_date, end_date")
    .in("project_id", ids)
    .order("start_date", { ascending: false });
  if (error) throw new Error(`차시 조회 실패: ${error.message}`);
  return ((data ?? []) as AcademyTerm[]).filter((t) => !str(t.name).includes("테스트"));
}

// 기본 차시 — 오늘이 기간 안인 진행 중 차시 → 없으면 가장 최근에 시작하는 진행 중 차시 → 최근 차시.
export function defaultAcademyTerm(terms: AcademyTerm[]): AcademyTerm | null {
  const today = kstTodayYmd();
  const active = terms.filter((t) => t.status === "active");
  return (
    active.find((t) => (t.start_date ?? "") <= today && today <= (t.end_date ?? "9999")) ??
    active[0] ??
    terms[0] ??
    null
  );
}

export function academyTermLabel(t: AcademyTerm): string {
  return `${t.name}${t.status === "active" ? "" : t.status === "closed" ? " (종료)" : ` (${t.status})`}`;
}

type Program = {
  id: string;
  term_id: string;
  name: string;
  instructor_id: string | null;
  time_start: string | null;
  time_end: string | null;
  session_weekdays: unknown;
  session_weekday: number | null;
};
type Enrollment = {
  id: string;
  program_id: string;
  student_name: string | null;
  contact: string | null;
  emergency_contact: string | null;
};

export const TAG_SELF = "본인";
export const TAG_EMERGENCY = "보호자·비상";
// 주소록 참조(ref_id) — 비상연락처는 수강 id 뒤에 이 꼬리를 붙여 저장합니다(ref_id 는 text 칸).
const EMERGENCY_SUFFIX = ":emergency";

const digits = (v: string | null) => normalizeSmsPhone(v ?? "");
// 비상연락처를 따로 보낼지 — 번호가 있고 본인 번호와 숫자가 다를 때만.
function separateEmergency(e: { contact: string | null; emergency_contact: string | null }): boolean {
  const em = digits(e.emergency_contact);
  return isValidSmsPhone(em) && em !== digits(e.contact);
}

const PROGRAM_COLS = "id, term_id, name, instructor_id, time_start, time_end, session_weekdays, session_weekday";

export async function loadTermPrograms(termIds: string[]): Promise<Program[]> {
  if (termIds.length === 0) return [];
  const { data, error } = await supabaseAdmin
    .from("saem_programs")
    .select(PROGRAM_COLS)
    .in("term_id", termIds)
    .order("sort_order")
    .order("name");
  if (error) throw new Error(`프로그램 조회 실패: ${error.message}`);
  return (data ?? []) as Program[];
}

function schedule(p: Program): string {
  const days = normalizeWeekdays(p.session_weekdays);
  const w = weekdaysLabel(days.length ? days : p.session_weekday == null ? [] : [p.session_weekday]);
  const t = p.time_start ? `${p.time_start.slice(0, 5)}${p.time_end ? `~${p.time_end.slice(0, 5)}` : ""}` : "";
  return [w === "-" ? "" : w, t].filter(Boolean).join(" ");
}

async function loadEnrollments(programIds: string[]): Promise<Enrollment[]> {
  return inChunks(programIds, async (chunk) => {
    const { data, error } = await supabaseAdmin
      .from("saem_enrollments")
      .select("id, program_id, student_name, contact, emergency_contact")
      .in("program_id", chunk)
      .eq("status", "active");
    if (error) throw new Error(`수강생 조회 실패: ${error.message}`);
    return (data ?? []) as Enrollment[];
  });
}

const hasPhone = (v: string | null) => isValidSmsPhone(normalizeSmsPhone(v ?? ""));

export const saemAcademySource: SmsSource = {
  key: "saem-academy",
  label: "동래미래아카데미",
  icon: "🎓",
  description: "차시·프로그램별 수강생",
  pickerType: "term-program",
  color: "green",
  canUse: (u) => u.isM0 || u.roles.includes("saem"),

  async loadOptions(_u, { filter }) {
    const noEmergency = filter.noEmergency === "1";
    const terms = await loadAcademyTerms();
    const term = terms.find((t) => t.id === filter.term) ?? defaultAcademyTerm(terms);
    const programs = term ? await loadTermPrograms([term.id]) : [];
    const enrollments = await loadEnrollments(programs.map((p) => p.id));
    return {
      filters: [
        {
          key: "term",
          label: "차시",
          kind: "select",
          value: term?.id ?? "",
          options: terms.map((t) => ({ value: t.id, label: academyTermLabel(t) })),
        },
        {
          // 기본은 본인 + 보호자·비상 둘 다. 이번 발송에서만 비상연락처를 뺄 때 켭니다.
          key: "noEmergency",
          label: "이번 발송에서 비상연락처(보호자) 빼기",
          kind: "checkbox",
          value: noEmergency ? "1" : "",
          options: [],
        },
      ],
      grouped: true,
      bulkLabel: "전체 담기",
      items: programs.map((p) => {
        const mine = enrollments.filter((e) => e.program_id === p.id);
        const reachable = mine.filter((e) => hasPhone(e.contact) || (!noEmergency && hasPhone(e.emergency_contact))).length;
        const extra = noEmergency ? 0 : mine.filter(separateEmergency).length;
        return {
          id: p.id,
          name: p.name,
          sub: [schedule(p), extra ? `보호자·비상 번호 +${extra}` : ""].filter(Boolean).join(" · ") || undefined,
          count: mine.length,
          reachable,
          hasPhone: reachable > 0,
        };
      }),
      note: terms.length === 0 ? "동래미래아카데미 차시가 없습니다." : undefined,
    };
  },

  async resolvePhones(_u, sel) {
    const noEmergency = sel.filter?.noEmergency === "1";
    const terms = await loadAcademyTerms();
    const programs = await loadTermPrograms(terms.map((t) => t.id));
    const wanted = new Set(idsOf(sel));
    const picked = programs.filter((p) => wanted.has(p.id));
    const enrollments = await loadEnrollments(picked.map((p) => p.id));
    const nameOf = new Map(picked.map((p) => [p.id, p.name]));
    const label = (e: Enrollment) => `${str(e.student_name) || "수강생"}(${nameOf.get(e.program_id) ?? ""})`;
    // 본인 먼저, 그다음 보호자·비상 — 같은 번호가 겹치면 공용 계산에서 '본인' 쪽이 남습니다.
    const people: ResolvedPerson[] = enrollments.map((e) => ({
      key: `saem-academy:${e.id}`,
      name: label(e),
      phone: e.contact,
      ref: { source: "saem-academy", ref_id: e.id, phone: null },
      tag: TAG_SELF,
    }));
    if (!noEmergency) {
      for (const e of enrollments) {
        if (!separateEmergency(e)) continue; // 본인과 같은 번호·번호 없음은 한 번만(본인)
        people.push({
          key: `saem-academy:${e.id}${EMERGENCY_SUFFIX}`,
          name: `${label(e)} 보호자·비상`,
          phone: e.emergency_contact,
          ref: { source: "saem-academy", ref_id: `${e.id}${EMERGENCY_SUFFIX}`, phone: null },
          tag: TAG_EMERGENCY,
        });
      }
    }
    // 칩 문구 — 한 차시의 프로그램 전부면 "동래미래 4차시", 일부면 "동래미래 4차시 3개 프로그램".
    const termIds = [...new Set(picked.map((p) => p.term_id))];
    const termName = termIds.length === 1 ? terms.find((t) => t.id === termIds[0])?.name ?? "" : `${termIds.length}개 차시`;
    const allOfTerm =
      termIds.length === 1 && programs.filter((p) => p.term_id === termIds[0]).length === picked.length;
    const short = `동래미래 ${termName}${noEmergency ? "(본인만)" : ""}`;
    return {
      label: allOfTerm ? short : picked.length === 1 ? `${short} ${picked[0].name}` : `${short} ${picked.length}개 프로그램`,
      short,
      people,
    };
  },

  // 주소록 참조 — "<수강 id>" 는 본인 번호, "<수강 id>:emergency" 는 보호자·비상 번호.
  async resolveRefs(ids) {
    const baseIds = [...new Set(ids.map((id) => id.replace(EMERGENCY_SUFFIX, "")))];
    const rows = await inChunks(baseIds, async (chunk) => {
      const { data, error } = await supabaseAdmin
        .from("saem_enrollments")
        .select("id, student_name, contact, emergency_contact")
        .in("id", chunk)
        .eq("status", "active");
      if (error) throw new Error(`수강생 조회 실패: ${error.message}`);
      return (data ?? []) as {
        id: string;
        student_name: string | null;
        contact: string | null;
        emergency_contact: string | null;
      }[];
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const out = new Map<string, { name: string; phone: string | null }>();
    for (const id of ids) {
      const emergency = id.endsWith(EMERGENCY_SUFFIX);
      const r = byId.get(id.replace(EMERGENCY_SUFFIX, ""));
      if (!r) continue;
      out.set(
        id,
        emergency
          ? { name: `${str(r.student_name)} 보호자·비상`, phone: r.emergency_contact }
          : { name: str(r.student_name), phone: r.contact },
      );
    }
    return out;
  },
};
