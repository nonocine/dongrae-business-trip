import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { googleMailCallbackUri } from "@/lib/googleRedirect";
import { GMAIL_READ_SCOPE, GMAIL_SEND_SCOPE, exchangeCode, getProfile, revokeToken } from "@/lib/gmailApi";
import { saveConnection, sharedMailAddress, writeMailAudit } from "@/lib/mailAccounts";
import { MAIL_CONNECT_COOKIE, mailConnectActor, type MailConnectState } from "@/lib/mailConnect";
import { verifyPayload } from "@/lib/signedCookie";

// 메일 연결 콜백 — 로그인 콜백(/api/auth/google/callback)과 다른 경로. 세션을 만들지 않고,
//   지금 로그인한 사람이 시작한 연결인지 확인한 뒤 refresh token 을 암호화해 mail_accounts 에 저장합니다.
//   메일 내용은 여기서 읽지 않습니다(주소 확인용 profile 만).
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const store = await cookies();
  const state = verifyPayload<MailConnectState>(store.get(MAIL_CONNECT_COOKIE)?.value);
  const origin = url.origin;
  const done = (code: string, next?: string) => {
    const u = new URL(next ?? state?.next ?? "/profile/mail", origin);
    u.searchParams.set("mail_connect", code);
    const res = NextResponse.redirect(u.toString());
    res.cookies.set(MAIL_CONNECT_COOKIE, "", { path: "/api/mail-connect", maxAge: 0 });
    return res;
  };

  // 구글이 error 로 돌려보낸 경우 — 허용 거부(access_denied)와 그 밖의 오류를 나눠 안내합니다(둘 다 아무것도 저장하지 않음).
  const gErr = url.searchParams.get("error");
  if (gErr) return done(gErr === "access_denied" ? "denied" : "google_error");
  if (!state || state.exp < Date.now() || state.nonce !== url.searchParams.get("state")) return done("state");
  const code = (url.searchParams.get("code") ?? "").trim();
  if (!code) return done("denied");

  // 시작한 사람이 지금도 같은 사람으로 로그인해 있는지.
  const actor = await mailConnectActor();
  if (!actor || actor.email !== state.email || actor.driverId !== state.driverId) return done("login_required");
  if (state.kind === "shared" && !actor.isM0) return done("forbidden");

  let token: Awaited<ReturnType<typeof exchangeCode>>;
  try {
    token = await exchangeCode(code, googleMailCallbackUri(request));
  } catch (e) {
    return done(e instanceof Error && e.message === "no_refresh_token" ? "no_refresh" : "error");
  }
  // 이번에 받은 권한으로만 판단 — 부분 허용(체크 해제)이면 저장하지 않고 토큰도 돌려보냅니다.
  const reject = async (c: string) => {
    await revokeToken(token.refreshToken);
    return done(c);
  };
  if (!token.scopes.includes(GMAIL_READ_SCOPE)) return reject("scope");
  if (state.kind === "shared" && !token.scopes.includes(GMAIL_SEND_SCOPE)) return reject("send_scope");

  let email = "";
  try {
    email = (await getProfile(token.accessToken)).emailAddress.trim().toLowerCase();
  } catch {
    return reject("error");
  }
  if (state.kind === "personal" && email !== actor.email) return reject("wrong_email");
  if (state.kind === "shared" && email !== sharedMailAddress()) return reject("wrong_shared");

  try {
    const res = await saveConnection({
      kind: state.kind,
      driverId: state.kind === "personal" ? actor.driverId : null,
      email,
      displayName: state.kind === "shared" ? "공용 메일" : actor.name,
      refreshToken: token.refreshToken,
      scopes: token.scopes,
      connectedBy: actor.name,
    });
    if ("error" in res) return reject("conflict");
    await writeMailAudit({
      driverId: actor.driverId,
      name: actor.name,
      action: state.kind === "shared" ? "mail_account.connect_shared" : "mail_account.connect_personal",
      id: res.id,
      summary: `${state.kind === "shared" ? "공용" : "개인"} 메일 연결 — ${email}`,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    return reject(msg.includes("CREDENTIAL_MASTER_KEY") ? "config" : "error");
  }
  return done("ok");
}
