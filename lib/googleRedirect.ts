// 구글 OAuth 콜백 redirect_uri — 시작(login·connect)과 콜백이 반드시 같은 값을 써야 합니다(토큰 교환 검증).
//   1) 미리보기(VERCEL_ENV=preview): 브랜치 고정 주소(VERCEL_BRANCH_URL) 기준.
//      커밋마다 바뀌는 배포 주소로 들어와도 구글 콘솔에 등록한 주소 하나로 맞춥니다.
//      (미리보기 브랜치는 'preview' 하나 — https://dongrae-business-trip-git-preview-nonocines-projects.vercel.app)
//   2) (로그인만) GOOGLE_REDIRECT_URI 가 있으면 그 값.
//   3) 없으면 요청 origin 기준(운영·로컬). 운영 주소가 여럿이면 주소마다 콘솔에 등록해야 합니다.
//   메일 연결(Gmail 권한)은 로그인과 다른 경로를 씁니다 — 로그인 콜백은 세션을 새로 만들고,
//   메일 연결 콜백은 이미 로그인한 사람의 토큰만 저장합니다.
const CALLBACK_PATH = "/api/auth/google/callback";
export const MAIL_CALLBACK_PATH = "/api/mail-connect/callback";

function previewUri(path: string): string | null {
  const branchHost = (process.env.VERCEL_BRANCH_URL ?? "").trim();
  if (process.env.VERCEL_ENV === "preview" && branchHost) return new URL(path, `https://${branchHost}`).toString();
  return null;
}

export function googleCallbackUri(request: Request): string {
  const preview = previewUri(CALLBACK_PATH);
  if (preview) return preview;
  const env = process.env.GOOGLE_REDIRECT_URI;
  if (env) return env;
  return new URL(CALLBACK_PATH, new URL(request.url).origin).toString();
}

// 메일 연결 콜백 — 연결을 시작한 주소(origin)로 돌아와야 로그인 쿠키·연결 확인 쿠키가 함께 옵니다.
export function googleMailCallbackUri(request: Request): string {
  return previewUri(MAIL_CALLBACK_PATH) ?? new URL(MAIL_CALLBACK_PATH, new URL(request.url).origin).toString();
}
