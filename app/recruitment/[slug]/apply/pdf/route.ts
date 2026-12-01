import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getApplyPosting, getKakaoSession } from "../actions";
import {
  mapApplicantRow,
  resolveApplicantDocInput,
  safeFileBase,
} from "@/lib/recruitmentApplicantDocData";
import {
  APPLICATION_FORM_COLUMNS,
  normalizeDocumentMap,
} from "@/lib/recruitmentApplicationData";
import { buildApplicantPdf, type ApplicantPdfAttachment } from "@/lib/applicantPdf";

// pdf-lib + 나눔고딕(fs) + Storage 사진 다운로드 → Node 런타임. 매 요청 최신값.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// =====================================================================
// 내 지원서 PDF 내려받기 — /recruitment/[slug]/apply/pdf (2026-12)
//   * 본인 확인: 카카오 세션(서명 쿠키)의 본인 지원서만. 다른 사람 것은 주소를 알아도 못 받음.
//   * 공개 중(published) 공고만 — 마감 처리·보관되면 지원서 화면처럼 열람 불가(404).
//   * 제출한 지원서(마지막 제출본)만. 작성 중·수정 중 내용은 넣지 않습니다.
//   * 파일명: 지원서_<공고주소>_<이름>.pdf
// =====================================================================
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const session = await getKakaoSession();
  if (!session) return new Response("카카오 로그인이 필요합니다.", { status: 401 });

  const posting = await getApplyPosting(slug);
  if (!posting) return new Response("공고를 찾을 수 없습니다.", { status: 404 });

  const { data: person, error: pErr } = await supabaseAdmin
    .from("recruitment_applicants")
    .select("id, applicant_number")
    .eq("kakao_id", session.kakaoId)
    .maybeSingle();
  if (pErr) throw new Error(pErr.message);
  if (!person) return new Response("지원서를 찾을 수 없습니다.", { status: 404 });
  const p = person as { id: string; applicant_number: string };

  const { data: app, error: aErr } = await supabaseAdmin
    .from("recruitment_applications")
    .select(`id, status, ${APPLICATION_FORM_COLUMNS}`)
    .eq("posting_id", posting.id)
    .eq("applicant_id", p.id)
    .maybeSingle();
  if (aErr) throw new Error(aErr.message);
  const row = app as unknown as Record<string, unknown> | null;
  if (!row) return new Response("지원서를 찾을 수 없습니다.", { status: 404 });
  if (row.status === "draft")
    return new Response("제출 후 받을 수 있습니다.", { status: 409 });

  const mapped = mapApplicantRow({ ...row, applicant_number: p.applicant_number });
  const input = await resolveApplicantDocInput(mapped);

  // 첨부서류 목록 — 공고 항목 순서, 파일 내용 없이 파일명만.
  const docs = normalizeDocumentMap(row.documents);
  const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
  const attachments: ApplicantPdfAttachment[] = posting.required_documents.map((d) => ({
    label: d.required ? `${d.label} (필수)` : d.label,
    fileName: docs[d.key] ? baseName(docs[d.key]) : null,
  }));
  for (const [k, path] of Object.entries(docs)) {
    if (!posting.required_documents.some((d) => d.key === k))
      attachments.push({ label: k, fileName: baseName(path) });
  }

  const bytes = await buildApplicantPdf(input, attachments, { postingTitle: posting.title });
  const fileName = `지원서_${safeFileBase(posting.slug, "공고")}_${safeFileBase(input.name, "지원자")}.pdf`;
  return new Response(bytes as BodyInit, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
