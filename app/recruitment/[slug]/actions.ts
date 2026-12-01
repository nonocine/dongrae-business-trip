"use server";

import { cookies } from "next/headers";
import { supabase } from "@/lib/supabase";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession } from "@/app/actions";

// 채용 공고 — 조회 페이지가 사용하는 필드만 정의(스코프 최소화).
// 첨부서류(required_documents) 등 지원 단계 필드는 지원 페이지 작업 시
// lib/supabase.ts 로 승격할 예정.
export type RecruitmentPosting = {
  id: string;
  slug: string;
  title: string;
  field: string;
  recruit_count: number;
  application_start: string;
  application_end: string;
  qualifications: string | null;
  disqualifications: string | null;
  headline: string | null;
  ideal_profile: string | null;
  please_skip: string | null;
  preferred: string | null;
  salary_info: string | null;
  work_contract_period: string | null;
  work_location: string | null;
  work_hours: string | null;
  work_duties: string | null;
  process_info: string | null;
  screening_criteria: string | null;
  interview_criteria: string | null;
  notice: string | null;
  // 채용 일정(자유 입력 글자 그대로) — 공고 상세 타임라인(2026-12).
  interview_candidate_announce_date: string | null;
  interview_datetime: string | null;
  interview_location: string | null;
  final_result_announce_date: string | null;
  appointment_date: string | null;
  // 제출서류 — 이름·필수 여부만.
  required_documents: { label: string; required: boolean }[];
};

function normalizeRecruitmentPosting(
  raw: Record<string, unknown>
): RecruitmentPosting {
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
    notice: (raw.notice as string | null) ?? null,
    interview_candidate_announce_date:
      (raw.interview_candidate_announce_date as string | null) ?? null,
    interview_datetime: (raw.interview_datetime as string | null) ?? null,
    interview_location: (raw.interview_location as string | null) ?? null,
    final_result_announce_date: (raw.final_result_announce_date as string | null) ?? null,
    appointment_date: (raw.appointment_date as string | null) ?? null,
    required_documents: Array.isArray(raw.required_documents)
      ? (raw.required_documents as Record<string, unknown>[])
          .map((d) => ({ label: String(d?.label ?? "").trim(), required: d?.required === true }))
          .filter((d) => d.label)
      : [],
  };
}

// 채용 공고 조회 — slug 로 단건 조회.
//   * status='published' 인 공고만 반환합니다.
//   * draft/closed 는 비공개이므로 null 을 반환하고, 페이지에서 404 처리합니다.
export async function getRecruitmentPosting(
  slug: string
): Promise<RecruitmentPosting | null> {
  if (!slug) return null;
  const { data, error } = await supabase
    .from("recruitment_postings")
    .select("*")
    .eq("slug", slug)
    .eq("status", "published")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return normalizeRecruitmentPosting(data as Record<string, unknown>);
}

// 공개 목록/메인 배너용 — "진행 중"(접수중) 공고만 마감 임박순으로.
//   * 진행 중 기준 = status='published' AND application_end >= now.
//     → 마감된 published 공고는 목록/배너에서 제외(헛지원 방지),
//       draft/closed 는 status 조건에서 제외.
//   * 공개 카드에 필요한 요약 필드만 반환. 에러 시 빈 배열(목록/배너 숨김).
//   * 메인 배너(app/page.tsx)는 건수(length)만, 공개 목록(/recruitment)은
//     분야·기간·인원까지 사용합니다.
export type PublishedRecruitmentSummary = {
  slug: string;
  title: string;
  field: string;
  recruit_count: number;
  application_start: string;
  application_end: string;
};

// 공고 조회수 +1 — 공개 상세 페이지(/recruitment/[slug])의 클라이언트에서 1회 호출.
//   * 외부 지원자 조회만 집계: 직원/관장/구글 로그인 세션이면 카운트하지 않음.
//   * status='published' 인 공고만 집계(비공개/마감 draft·closed 는 제외).
//   * 가벼운 중복방지: 같은 공고를 6시간 내 재조회하면 쿠키로 1회만 집계.
//   * supabaseAdmin(service_role)로 view_count = view_count + 1.
//   * 부가 기능이므로 어떤 실패도 페이지 렌더에 영향을 주지 않도록 조용히 무시.
export async function recordRecruitmentView(slug: string): Promise<void> {
  try {
    if (!slug) return;
    // 로그인된 직원·관장·구글 사용자(=관리자측)의 조회는 집계 제외.
    if (await getSession()) return;

    const store = await cookies();
    const cookieName = `rv_${slug}`;
    // 짧은 시간 내 같은 공고 재조회는 1회만 — 새로고침 무한 증가 방지.
    if (store.get(cookieName)) return;

    const { data, error } = await supabaseAdmin
      .from("recruitment_postings")
      .select("id,view_count")
      .eq("slug", slug)
      .eq("status", "published")
      .maybeSingle();
    if (error || !data) return;

    const row = data as Record<string, unknown>;
    const current = Number(row.view_count ?? 0);
    const { error: upErr } = await supabaseAdmin
      .from("recruitment_postings")
      .update({ view_count: current + 1 })
      .eq("id", String(row.id ?? ""));
    if (upErr) return;

    store.set(cookieName, "1", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 6, // 6시간
      secure: process.env.NODE_ENV === "production",
    });
  } catch {
    // 조회수 집계 실패는 무시(페이지 동작에 영향 없음).
  }
}

export async function listPublishedRecruitmentSummaries(): Promise<
  PublishedRecruitmentSummary[]
> {
  try {
    const { data, error } = await supabase
      .from("recruitment_postings")
      .select("slug,title,field,recruit_count,application_start,application_end")
      .eq("status", "published")
      .gte("application_end", new Date().toISOString())
      .order("application_end", { ascending: true });
    if (error || !Array.isArray(data)) return [];
    return data.map((r) => {
      const row = r as Record<string, unknown>;
      return {
        slug: String(row.slug ?? ""),
        title: String(row.title ?? ""),
        field: String(row.field ?? ""),
        recruit_count: Number(row.recruit_count ?? 0),
        application_start: String(row.application_start ?? ""),
        application_end: String(row.application_end ?? ""),
      };
    });
  } catch {
    return [];
  }
}
