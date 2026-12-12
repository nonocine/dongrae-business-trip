// 구글 로그인 콜백 redirect_uri — login·callback 이 반드시 같은 값을 써야 합니다(토큰 교환 검증).
//   1) 미리보기(VERCEL_ENV=preview): 브랜치 고정 주소(VERCEL_BRANCH_URL) 기준.
//      커밋마다 바뀌는 배포 주소로 들어와도 구글 콘솔에 등록한 주소 하나로 맞춥니다.
//      (미리보기 브랜치는 'preview' 하나 — https://dongrae-business-trip-git-preview-nonocines-projects.vercel.app)
//   2) GOOGLE_REDIRECT_URI 가 있으면 그 값.
//   3) 없으면 요청 origin 기준(운영·로컬).
const CALLBACK_PATH = "/api/auth/google/callback";

export function googleCallbackUri(request: Request): string {
  const branchHost = (process.env.VERCEL_BRANCH_URL ?? "").trim();
  if (process.env.VERCEL_ENV === "preview" && branchHost) {
    return new URL(CALLBACK_PATH, `https://${branchHost}`).toString();
  }
  const env = process.env.GOOGLE_REDIRECT_URI;
  if (env) return env;
  return new URL(CALLBACK_PATH, new URL(request.url).origin).toString();
}
