import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { googleMailCallbackUri } from "@/lib/googleRedirect";
import { GMAIL_READ_SCOPE, GMAIL_SEND_SCOPE } from "@/lib/gmailApi";
import { sharedMailAddress } from "@/lib/mailAccounts";
import { MAIL_CONNECT_COOKIE, MAIL_CONNECT_MAX_AGE, mailConnectActor, safeMailNext, type MailConnectState } from "@/lib/mailConnect";
import { signPayload } from "@/lib/signedCookie";

// 메일 연결 시작 — /api/mail-connect/start?kind=personal|shared&next=/profile/mail
//   로그인(/api/auth/google/login)과 분리된 흐름입니다. 로그인 범위(openid email profile)는 그대로 두고,
//   메일 권한은 원하는 사람만 여기서 따로 받습니다(access_type=offline + prompt=consent → refresh token).
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const kind = url.searchParams.get("kind") === "shared" ? "shared" : "personal";
  const next = safeMailNext(url.searchParams.get("next"), kind);
  const back = (code: string) => {
    const u = new URL(next, url.origin);
    u.searchParams.set("mail_connect", code);
    return NextResponse.redirect(u.toString());
  };

  const clientId = (process.env.GOOGLE_CLIENT_ID ?? "").trim();
  if (!clientId) return back("config");
  const actor = await mailConnectActor();
  if (!actor) return back("login_required");
  if (kind === "personal" && !actor.driverId) return back("no_staff");
  if (kind === "shared" && !actor.isM0) return back("forbidden");

  const state: MailConnectState = {
    nonce: randomBytes(18).toString("base64url"),
    kind,
    driverId: actor.driverId,
    email: actor.email,
    next,
    exp: Date.now() + MAIL_CONNECT_MAX_AGE * 1000,
  };

  const scopes = kind === "shared" ? [GMAIL_READ_SCOPE, GMAIL_SEND_SCOPE] : [GMAIL_READ_SCOPE];
  const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  auth.searchParams.set("response_type", "code");
  auth.searchParams.set("client_id", clientId);
  auth.searchParams.set("redirect_uri", googleMailCallbackUri(request));
  auth.searchParams.set("scope", scopes.join(" "));
  auth.searchParams.set("access_type", "offline");
  auth.searchParams.set("prompt", "consent");
  auth.searchParams.set("include_granted_scopes", "true");
  auth.searchParams.set("login_hint", kind === "shared" ? sharedMailAddress() : actor.email);
  auth.searchParams.set("state", state.nonce);

  const res = NextResponse.redirect(auth.toString());
  res.cookies.set(MAIL_CONNECT_COOKIE, signPayload(state), {
    httpOnly: true,
    secure: url.protocol === "https:",
    sameSite: "lax",
    path: "/api/mail-connect",
    maxAge: MAIL_CONNECT_MAX_AGE,
  });
  return res;
}
