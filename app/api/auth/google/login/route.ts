import { NextResponse } from "next/server";
import { GOOGLE_WORKSPACE_DOMAIN } from "@/lib/googleAuth";
import { googleCallbackUri } from "@/lib/googleRedirect";
import { buildGoogleAuthUrl } from "@/lib/googleAuthUrl";

// Google Workspace 로그인 시작 — /api/auth/google/login?next=/hr 진입 시
// Google 인가 페이지로 302 redirect. 로그인 후 이동 경로는 state 로 전달.

export const dynamic = "force-dynamic";

// 콜백 redirect_uri — 토큰 교환과 반드시 동일해야 하므로 login/callback 동일 규칙(lib/googleRedirect).
const callbackUri = googleCallbackUri;

// 오픈 리다이렉트 방지 — 내부 절대경로만 허용.
function safeNext(raw: string): string {
  const n = raw.trim();
  if (n.startsWith("/") && !n.startsWith("//")) return n;
  return "/hr";
}

export async function GET(request: Request) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    return new NextResponse(
      "Google 로그인 설정이 누락되었습니다. (GOOGLE_CLIENT_ID)",
      { status: 500 }
    );
  }

  const url = new URL(request.url);
  const next = safeNext(url.searchParams.get("next") ?? "/hr");

  // 도메인 힌트(hd) — Workspace 계정 선택을 onnainna.kr 로 유도(서버에서 재검증함).
  const auth = buildGoogleAuthUrl({
    clientId,
    redirectUri: callbackUri(request),
    scopes: ["openid", "email", "profile"],
    hd: GOOGLE_WORKSPACE_DOMAIN,
    prompt: "select_account",
    state: next,
  });

  return NextResponse.redirect(auth);
}
