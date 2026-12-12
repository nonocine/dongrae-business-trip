// 구글 메일 연동 순수 부분 검사 — npm run test:gmail
//   Gmail 원문 해석(받는 주소·byte-stuffing 끄기) · 답장 MIME(In-Reply-To) · 주소 나누기 · 출처 표시.
import assert from "node:assert/strict";
import MailComposer from "nodemailer/lib/mail-composer";
import { parseRawMail } from "../lib/mailParse";
import { splitAddress } from "../lib/gmailApi";
import { MAIL_OPEN_FILTER, mailMineHref, mailRecentSinceIso, mailTodoTotal, mailUnassignedHref } from "../lib/mail";
import { MAIL_SOURCE_FILTERS, mailReplyRoute, mailSourceLabel, sharedGmailSendProblem, toMailSource } from "../lib/mail";
import { safeMailNext } from "../lib/mailConnectPure";
import { buildGoogleAuthUrl } from "../lib/googleAuthUrl";

(async () => {
  const raw = Buffer.from(
    [
      "Delivered-To: mail@onnainna.kr",
      "From: =?UTF-8?B?7ZmN6ri464+Z?= <hong@example.com>",
      "To: Center <mail@onnainna.kr>",
      "Subject: =?UTF-8?B?7YWM7Iqk7Yq4?=",
      "Message-ID: <abc123@example.com>",
      "Date: Fri, 11 Dec 2026 10:00:00 +0900",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "..두 점으로 시작하는 줄",
      "",
    ].join("\r\n"),
  );
  const m = await parseRawMail(raw, { popStuffed: false });
  assert.equal(m.from_name, "홍길동");
  assert.equal(m.subject, "테스트");
  assert.equal(m.message_id, "<abc123@example.com>");
  assert.equal(m.to_email, "mail@onnainna.kr");
  assert.equal(m.delivered_to, "mail@onnainna.kr");
  assert.ok(m.body_text.startsWith(".."), "Gmail 원문은 POP3 점 되돌리기를 하면 안 됩니다.");
  const pop = await parseRawMail(raw);
  assert.ok(pop.body_text.startsWith(".") && !pop.body_text.startsWith(".."), "POP3 원문은 점을 되돌려야 합니다.");

  const built = await new Promise<Buffer>((res, rej) =>
    new MailComposer({ from: "동래구청소년센터 <mail@onnainna.kr>", to: "hong@example.com", subject: "RE: 테스트", text: "답장", inReplyTo: m.message_id!, references: m.message_id! })
      .compile()
      .build((e, b) => (e ? rej(e) : res(b))),
  );
  const head = built.toString("utf8");
  assert.match(head, /^In-Reply-To: <abc123@example\.com>/m);
  assert.match(head, /^References: <abc123@example\.com>/m);

  assert.deepEqual(splitAddress('"홍 길동" <hong@example.com>'), { name: "홍 길동", email: "hong@example.com" });
  assert.deepEqual(splitAddress("hong@example.com"), { name: "", email: "hong@example.com" });

  // 출처 표시·필터 — 개인 메일에서 넘긴 메일은 source='gmail_personal_forward' 로 따로 구분.
  assert.equal(mailSourceLabel({ source: "naver_pop" }), "네이버");
  assert.equal(mailSourceLabel({ source: "gmail_shared" }), "구글");
  assert.equal(mailSourceLabel({ source: "gmail_personal_forward" }), "개인→공용");
  assert.equal(MAIL_SOURCE_FILTERS.google, "gmail_shared");
  assert.equal(MAIL_SOURCE_FILTERS.personal, "gmail_personal_forward");
  assert.equal(toMailSource("gmail_personal_forward"), "gmail_personal_forward");
  assert.equal(toMailSource("이상한 값"), "naver_pop");

  // 답장 경로 — 개인→공용 메일은 네이버가 아니라 공용 구글 계정으로 새 메일.
  assert.equal(mailReplyRoute("naver_pop", null), "naver");
  assert.equal(mailReplyRoute("gmail_shared", "shared"), "gmail_thread");
  assert.equal(mailReplyRoute("gmail_shared", null), "naver", "계정 행이 사라진 구글 메일은 네이버로");
  assert.equal(mailReplyRoute("gmail_personal_forward", "personal"), "gmail_new");
  assert.equal(mailReplyRoute("gmail_personal_forward", null), "gmail_new");

  // 공용 구글 계정이 없거나 끊겼거나 보내기 권한이 없으면 보내지 않고 안내.
  const SEND = "https://www.googleapis.com/auth/gmail.send";
  assert.equal(sharedGmailSendProblem({ status: "active", scopes: [SEND], has_token: true }), null);
  assert.match(sharedGmailSendProblem(null) ?? "", /연결돼 있지 않아/);
  assert.match(sharedGmailSendProblem({ status: "revoked", scopes: [SEND], has_token: false }) ?? "", /연결이 끊겨/);
  assert.match(sharedGmailSendProblem({ status: "error", scopes: [SEND], has_token: true }) ?? "", /연결이 끊겨/);
  assert.match(sharedGmailSendProblem({ status: "active", scopes: ["https://www.googleapis.com/auth/gmail.readonly"], has_token: true }) ?? "", /보내기 권한/);

  assert.equal(safeMailNext("//evil.com", "personal"), "/profile/mail", "다른 사이트로 돌려보내면 안 됩니다.");
  assert.equal(safeMailNext("https://evil.com", "shared"), "/admin/mail-accounts");
  assert.equal(safeMailNext("/mail/me", "personal"), "/mail/me");
  // 구글 인가 주소 — 로그인·메일 연결이 같은 함수. 파라미터 중복·이중 인코딩이 없어야 합니다.
  const redirect = "https://dongrae-business-trip-git-preview-nonocines-projects.vercel.app/api/mail-connect/callback";
  const connectUrl = buildGoogleAuthUrl({
    clientId: " client-123.apps.googleusercontent.com ",
    redirectUri: redirect,
    scopes: ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/gmail.readonly"],
    accessType: "offline",
    includeGrantedScopes: true,
    hd: "onnainna.kr",
    loginHint: "mail@onnainna.kr",
    prompt: "consent",
    state: "n0nce_-x",
  });
  const cu = new URL(connectUrl);
  assert.equal(cu.origin + cu.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  const keys = [...cu.searchParams.keys()];
  assert.equal(keys.length, new Set(keys).size, `파라미터가 중복됐습니다: ${keys.join(",")}`);
  assert.equal(cu.searchParams.get("redirect_uri"), redirect, "redirect_uri 가 한 번만 인코딩돼야 합니다.");
  assert.ok(!connectUrl.includes("%25"), "이중 인코딩(%25)이 있으면 안 됩니다.");
  assert.equal(cu.searchParams.get("login_hint"), "mail@onnainna.kr");
  assert.equal(cu.searchParams.get("hd"), "onnainna.kr");
  assert.equal(cu.searchParams.get("prompt"), "consent");
  assert.equal(cu.searchParams.get("access_type"), "offline");
  assert.equal(cu.searchParams.get("include_granted_scopes"), "true");
  assert.equal(cu.searchParams.get("client_id"), "client-123.apps.googleusercontent.com");
  assert.equal(cu.searchParams.get("scope"), "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send", "범위는 공백 하나로, 중복 없이");
  assert.equal(cu.searchParams.get("state"), "n0nce_-x");

  const loginUrl = new URL(
    buildGoogleAuthUrl({ clientId: "c", redirectUri: "http://localhost:3000/api/auth/google/callback", scopes: ["openid", "email", "profile"], hd: "onnainna.kr", prompt: "select_account", state: "/hr?tab=1&x=가" }),
  );
  const lkeys = [...loginUrl.searchParams.keys()];
  assert.equal(lkeys.length, new Set(lkeys).size);
  assert.equal(loginUrl.searchParams.get("scope"), "openid email profile");
  assert.equal(loginUrl.searchParams.get("state"), "/hr?tab=1&x=가", "state 는 그대로 돌아와야 합니다.");
  assert.equal(loginUrl.searchParams.get("login_hint"), null, "로그인은 계정 지정 없음");
  assert.equal(loginUrl.searchParams.get("access_type"), null, "로그인은 오프라인 권한 없음");

  // 공용 메일 '할 일' — 배지는 내게 배정·미처리 + 담당자 미지정(최근 30일), 숫자를 누르면 같은 조건 목록.
  assert.equal(mailTodoTotal({ mine: 3, unassigned: 4 }), 7);
  assert.equal(mailTodoTotal(null), 0);
  assert.equal(mailRecentSinceIso(new Date("2026-12-31T00:00:00Z")), "2026-12-01T00:00:00.000Z");
  const mine = new URL(mailMineHref("김 혜지&1"), "http://x");
  assert.equal(mine.pathname, "/mail");
  assert.equal(mine.searchParams.get("status"), MAIL_OPEN_FILTER);
  assert.equal(mine.searchParams.get("assignee"), "김 혜지&1", "이름은 그대로 돌아와야 합니다.");
  assert.equal(mine.searchParams.get("recent"), "30");
  const un = new URL(mailUnassignedHref(), "http://x");
  assert.equal(un.searchParams.get("assignee"), "__none__");
  assert.equal(un.searchParams.get("recent"), "30");
  assert.equal(un.searchParams.get("status"), MAIL_OPEN_FILTER);

  console.log("구글 메일 연동 검사 통과");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
