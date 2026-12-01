import { requireHrAdmin } from "@/app/(app)/hr/actions";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  buildAnnouncementDoc,
  type AnnouncementPosting,
} from "@/lib/recruitmentDocBuilders";
import { docxResponse } from "@/lib/recruitmentDocx";
import { publicSiteUrl } from "@/lib/siteUrl";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const s = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length > 0 ? t : null;
};

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  await requireHrAdmin("recruitment"); // 미인증 시 '/' redirect
  const { slug } = await params;

  // select("*") — salary_grade 등 없는 컬럼이 있어도 안전(undefined → 빈칸).
  const { data, error } = await supabaseAdmin
    .from("recruitment_postings")
    .select("*")
    .eq("slug", slug)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return new Response("공고를 찾을 수 없습니다.", { status: 404 });

  const r = data as Record<string, unknown>;
  const posting: AnnouncementPosting = {
    slug: String(r.slug ?? slug),
    title: String(r.title ?? ""),
    field: String(r.field ?? ""),
    recruit_count: Number(r.recruit_count ?? 0),
    qualifications: s(r.qualifications),
    disqualifications: s(r.disqualifications),
    ideal_profile: s(r.ideal_profile),
    please_skip: s(r.please_skip),
    preferred: s(r.preferred),
    salary_grade: s(r.salary_grade), // 컬럼 없으면 null → 빈칸
    work_contract_period: s(r.work_contract_period),
    work_location: s(r.work_location),
    work_hours: s(r.work_hours),
    work_duties: s(r.work_duties),
    salary_info: s(r.salary_info),
    application_start: String(r.application_start ?? ""),
    application_end: String(r.application_end ?? ""),
    screening_criteria: s(r.screening_criteria),
    interview_criteria: s(r.interview_criteria),
    interview_candidate_announce_date: s(r.interview_candidate_announce_date),
    interview_datetime: s(r.interview_datetime),
    interview_location: s(r.interview_location),
    final_result_announce_date: s(r.final_result_announce_date),
    appointment_date: s(r.appointment_date),
    notice: s(r.notice),
    // 공고문 '온라인 지원' 주소 — 관리자가 접속한 주소가 아니라 고정 공개 주소(2026-12).
    origin: publicSiteUrl(),
  };

  const buffer = await buildAnnouncementDoc(posting);
  const filename = `채용공고_${posting.field || "직원"}_${posting.slug}.docx`;
  return docxResponse(buffer, filename);
}
