// =====================================================================
// 지원자 본인용 지원서 PDF(lib/applicantPdf) 그리기 검증 — DB·네트워크 없음.
//   한글·긴 글·사진(PNG)·손글씨 서명·첨부 목록이 들어간 지원서가 3쪽 이상 PDF 로 나오는지.
//   실행: npm run test:applicant-pdf   (결과 파일: test-output/applicant-sample.pdf)
// =====================================================================
import { mkdirSync, writeFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { buildApplicantPdf } from "../lib/applicantPdf";

let passed = 0;
function assert(cond: unknown, message: string) {
  if (!cond) throw new Error(`FAIL: ${message}`);
  passed++;
}

// 1x1 PNG(사진·서명 대용).
const PNG_1X1 = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64"
  )
);

const long = "청소년과 함께 성장하는 지도자가 되고 싶습니다. ".repeat(60);
const bytes = await buildApplicantPdf(
  {
    applicant_number: "A-TEST-1234",
    name: "홍길동",
    name_hanja: "洪吉童",
    birth_date: "1995-03-01",
    gender: "M",
    address: "부산광역시 동래구 어딘가로 123, 아주 긴 주소가 줄바꿈되는지 확인하는 동 호수까지",
    email: "test@example.com",
    phone: "010-0000-0000",
    education: [{ school: "가나다대학교", enter_date: "2014-03", graduate_date: "2018-02", degree: "졸업", major: "청소년지도학", note: "부산" } as never],
    licenses: [{ name: "청소년지도사 2급", acquired_date: "2018-12-01", registration_number: "제2018-0001호", issuer: "여성가족부" } as never],
    career: [{ company: "○○청소년수련관", start_date: "2019-01", end_date: "", current: true, department: "청소년활동팀·팀원", duties: "프로그램 기획 ① 운영 ② 평가" } as never],
    awards: [],
    trainings: [{ name: "청소년 안전교육", institution: "한국청소년활동진흥원", start_date: "2020-05-01", end_date: "2020-05-02", hours: "16시간" } as never],
    motivation: long,
    self_development: "자기개발 계획\n둘째 줄",
    career_summary: "",
    philosophy: null,
    agreed_privacy: true,
    agreed_criminal_check: true,
    agreed_truth: true,
    consent_at: "2026-12-01T03:00:00.000Z",
    consent_signature_type: "drawn",
    consent_signature_text: null,
    photoImage: PNG_1X1,
    signatureImage: PNG_1X1,
  },
  [
    { label: "졸업증명서 (필수)", fileName: "diploma.pdf" },
    { label: "경력증명서", fileName: null },
  ],
  { postingTitle: "2099년 테스트 채용" }
);

assert(Buffer.from(bytes.slice(0, 5)).toString() === "%PDF-", "PDF 파일");
const doc = await PDFDocument.load(bytes);
assert(doc.getPageCount() >= 3, `3쪽 이상(지원서·자기소개서·동의) — ${doc.getPageCount()}쪽`);
mkdirSync("test-output", { recursive: true });
writeFileSync("test-output/applicant-sample.pdf", bytes);

console.log(`✓ applicant-pdf: ${passed}개 확인 통과 (${doc.getPageCount()}쪽, ${bytes.length.toLocaleString()} bytes)`);
