import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // 채용 지원서의 사진(최대 8MB) / 첨부서류(최대 16MB) 업로드는 Server Action
    // 기본 본문 크기 한도(1MB) 를 초과합니다. 20MB 까지 허용하여
    // framework 단에서 거부되는 일이 없도록 합니다.
    serverActions: {
      bodySizeLimit: "20mb",
    },
  },
  // 공용 메일함 수집기 — POP3(net/tls 소켓)·MIME 파서는 번들링하지 않고
  // 서버 런타임에서 그대로 require 하게 둡니다(동적 의존성이 많아 번들 시 깨짐).
  serverExternalPackages: ["node-pop3", "mailparser"],
  // 급여명세서 PDF(급여 3차)는 서버에서 나눔고딕 TTF 를 fs 로 읽습니다.
  // Vercel 서버리스 번들에 폰트가 포함되도록 급여 라우트에 강제 트레이싱합니다.
  outputFileTracingIncludes: {
    "/hr/salary": ["./lib/fonts/*.ttf"],
    "/hr/salary/**": ["./lib/fonts/*.ttf"],
    // 기관 대장 PDF 출력(나눔고딕).
    "/hr/org-records/**": ["./lib/fonts/*.ttf"],
    // 기관방문 대장 PDF(가로 A4, 나눔고딕).
    "/hr/facility/institution-visits/**": ["./lib/fonts/*.ttf"],
    // 강사 근무일지·출석부 PDF + 일괄 출력용 폰트 라우트(pdf-font).
    "/hr/saems/programs/**": ["./lib/fonts/*.ttf"],
    // 강사 계약서 직인 날인 → PDF(서버 액션은 계약서 탭·강사 상세 페이지에서 불림).
    "/hr/saems/contracts": ["./lib/fonts/*.ttf"],
    "/hr/saems/contracts/**": ["./lib/fonts/*.ttf"],
    "/hr/saems/instructors/**": ["./lib/fonts/*.ttf"],
    // 동래방카 필수 운영서식(급식계획·공결확인서) — 원본 양식 PDF 위에 나눔고딕으로 찍습니다.
    "/bangka/**": ["./lib/fonts/*.ttf", "./lib/forms/bangka/*.pdf"],
    // 연차 사용촉진 촉구서·지정 통보서·이행 현황 PDF(나눔고딕).
    "/hr/leave-plans": ["./lib/fonts/*.ttf"],
    "/hr/leave-plans/**": ["./lib/fonts/*.ttf"],
    // 의무교육 수료증 일괄 받기 — 표지(나눔고딕).
    "/hr/trainings/**": ["./lib/fonts/*.ttf"],
    // 지원자 본인 지원서 PDF 내려받기(/recruitment/[slug]/apply/pdf, 나눔고딕).
    "/recruitment/**": ["./lib/fonts/*.ttf"],
  },
};

export default nextConfig;
