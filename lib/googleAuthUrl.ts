// 구글 인가 화면 주소 만들기 — 로그인(/api/auth/google/login)과 메일 연결(/api/mail-connect/start)이 같이 씁니다.
//   * 값은 모두 URLSearchParams.set 으로 한 번씩만 넣습니다(같은 이름 두 번·이중 인코딩 방지).
//   * 크롬에 구글 계정이 여러 개 로그인돼 있으면 계정 선택 단계에서 "400 malformed" 가 날 수 있어,
//     메일 연결은 login_hint(어느 계정인지)와 hd(onnainna.kr)를 함께 넣어 계정을 미리 정해 줍니다.
//   * scripts/test-gmail.ts 가 중복·이중 인코딩을 검사합니다.
export const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";

export type GoogleAuthUrlInput = {
  clientId: string;
  redirectUri: string;
  scopes: string[];
  state: string;
  prompt: string; // "select_account" | "consent" | "select_account consent"
  hd?: string;
  loginHint?: string;
  accessType?: "online" | "offline";
  includeGrantedScopes?: boolean;
};

export function buildGoogleAuthUrl(input: GoogleAuthUrlInput): string {
  const auth = new URL(GOOGLE_AUTH_ENDPOINT);
  const p = auth.searchParams;
  p.set("response_type", "code");
  p.set("client_id", input.clientId.trim());
  p.set("redirect_uri", input.redirectUri);
  p.set("scope", [...new Set(input.scopes.map((s) => s.trim()).filter(Boolean))].join(" "));
  if (input.accessType) p.set("access_type", input.accessType);
  if (input.includeGrantedScopes) p.set("include_granted_scopes", "true");
  if (input.hd) p.set("hd", input.hd.trim());
  if (input.loginHint) p.set("login_hint", input.loginHint.trim());
  p.set("prompt", input.prompt);
  p.set("state", input.state);
  return auth.toString();
}
