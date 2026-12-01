import { requireHrAdmin } from "@/app/(app)/hr/actions";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { buildApplicantDoc } from "@/lib/applicantDocxBuilder";
import {
  mapApplicantRow,
  resolveApplicantDocInput,
  safeFileBase,
} from "@/lib/recruitmentApplicantDocData";
import { APPLICATION_FORM_COLUMNS } from "@/lib/recruitmentApplicationData";
import { docxResponse } from "@/lib/recruitmentDocx";

// docx(Packer) + Storage 다운로드는 Node 런타임. 매 요청 최신값.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// =====================================================================
// 개별 입사지원서 docx 다운로드 — /hr/recruitment/[slug]/applicant/[id]/document
//   * [id] = recruitment_applications.id (이 공고의 지원서 id) — 2026-12 부터.
//     (지원서 입력값이 공고별 지원서 행에 있으므로 지원자 id 로는 어느 공고 것인지 모름)
//   * ?version=n — 수정 재제출로 보관된 n번째 제출본(관리자만, 이 화면이 이미 관리자 전용).
//   * 공고(slug) 소속 검증 후 그 지원서 1건을 docx 1개로 반환.
// =====================================================================
export async function GET(
  request: Request,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  await requireHrAdmin("recruitment"); // 미인증 시 '/' redirect
  const { slug, id } = await params;
  if (!id) return new Response("지원서 정보가 누락되었습니다.", { status: 400 });

  // 공고 id 해석.
  const { data: postingRow, error: pErr } = await supabaseAdmin
    .from("recruitment_postings")
    .select("id")
    .eq("slug", slug)
    .maybeSingle();
  if (pErr) throw new Error(pErr.message);
  if (!postingRow)
    return new Response("공고를 찾을 수 없습니다.", { status: 404 });
  const postingId = String((postingRow as { id: unknown }).id);

  // 소속 검증 — 이 공고에 접수(draft 제외)된 지원서인지.
  const { data: appRow, error: aErr } = await supabaseAdmin
    .from("recruitment_applications")
    .select(`id, status, ${APPLICATION_FORM_COLUMNS}, person:recruitment_applicants(applicant_number)`)
    .eq("id", id)
    .eq("posting_id", postingId)
    .neq("status", "draft")
    .maybeSingle();
  if (aErr) throw new Error(aErr.message);
  if (!appRow)
    return new Response("이 공고의 지원서가 아닙니다.", { status: 404 });
  const row = appRow as unknown as Record<string, unknown>;
  const person = row.person as { applicant_number?: unknown } | null;
  const applicantNumber = String(person?.applicant_number ?? "");

  // 이전 제출본(수정 재제출 이력).
  const versionRaw = new URL(request.url).searchParams.get("version");
  let source: Record<string, unknown> = row;
  let suffix = "";
  if (versionRaw) {
    const version = Number(versionRaw);
    if (!Number.isInteger(version) || version < 1)
      return new Response("제출본 번호가 올바르지 않습니다.", { status: 400 });
    const { data: ver, error: vErr } = await supabaseAdmin
      .from("recruitment_application_versions")
      .select("data")
      .eq("application_id", id)
      .eq("version", version)
      .maybeSingle();
    if (vErr) throw new Error(vErr.message);
    const data = (ver as { data?: unknown } | null)?.data;
    if (!data || typeof data !== "object" || Array.isArray(data))
      return new Response("해당 제출본이 없습니다.", { status: 404 });
    source = data as Record<string, unknown>;
    suffix = `_제출본${version}`;
  }

  const mapped = mapApplicantRow({ ...source, applicant_number: applicantNumber });
  const input = await resolveApplicantDocInput(mapped);
  const buffer = await buildApplicantDoc(input);

  const base = safeFileBase(input.name, input.applicant_number || "지원자");
  return docxResponse(buffer, `지원서_${base}${suffix}.docx`);
}
