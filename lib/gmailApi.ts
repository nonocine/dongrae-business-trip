// =====================================================================
// Gmail API 얇은 도우미 — 서버 전용(클라이언트 import 금지). 외부 SDK 없이 fetch 로 부릅니다.
//   * 토큰: mail_accounts.refresh_token_enc(lib/credentialCrypto 로 암호화) → access token 은
//     메모리에만(만료 1분 전까지 재사용). access token 은 DB·로그에 남기지 않습니다.
//   * 범위: gmail.readonly(읽기) · gmail.send(공용 계정 답장). 로그인 범위(openid email profile)와 따로 받습니다.
//   * refresh token 이 취소·만료되면(invalid_grant) GmailAuthError — 부르는 쪽이 계정을 'error' 로 표시합니다.
// =====================================================================

export const GMAIL_READ_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

export class GmailAuthError extends Error {}
export class GmailApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

function clientCreds(): { id: string; secret: string } {
  const id = (process.env.GOOGLE_CLIENT_ID ?? "").trim();
  const secret = (process.env.GOOGLE_CLIENT_SECRET ?? "").trim();
  if (!id || !secret) throw new Error("구글 연동 설정이 없습니다. (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)");
  return { id, secret };
}

export function googleClientId(): string {
  return clientCreds().id;
}

// 인가 코드 → 토큰. refresh_token 이 없으면(동의 화면을 건너뛴 경우) 실패로 봅니다.
export async function exchangeCode(code: string, redirectUri: string): Promise<{ accessToken: string; refreshToken: string; scopes: string[] }> {
  const { id, secret } = clientCreds();
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: id, client_secret: secret, redirect_uri: redirectUri }).toString(),
    cache: "no-store",
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; scope?: string; error?: string };
  if (!res.ok || !j.access_token) throw new Error(`token_${j.error ?? res.status}`);
  if (!j.refresh_token) throw new Error("no_refresh_token");
  return { accessToken: j.access_token, refreshToken: j.refresh_token, scopes: String(j.scope ?? "").split(/\s+/).filter(Boolean) };
}

// refresh token → access token (메모리 캐시). 키는 계정 id.
const tokenCache = new Map<string, { token: string; exp: number }>();

export async function accessTokenFor(cacheKey: string, refreshToken: string): Promise<string> {
  const hit = tokenCache.get(cacheKey);
  if (hit && hit.exp - 60_000 > Date.now()) return hit.token;
  const { id, secret } = clientCreds();
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: id, client_secret: secret }).toString(),
    cache: "no-store",
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (!res.ok || !j.access_token) {
    tokenCache.delete(cacheKey);
    if (j.error === "invalid_grant" || j.error === "unauthorized_client")
      throw new GmailAuthError("구글 메일 권한이 취소되었거나 만료되었습니다. 다시 연결해 주세요.");
    throw new Error(`구글 토큰을 받지 못했습니다(${j.error ?? res.status}).`);
  }
  tokenCache.set(cacheKey, { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 });
  return j.access_token;
}

export function forgetAccessToken(cacheKey: string): void {
  tokenCache.delete(cacheKey);
}

// 토큰 취소 — 실패해도 throw 하지 않습니다(이미 취소된 토큰 등). 결과만 돌려줍니다.
export async function revokeToken(token: string): Promise<boolean> {
  try {
    const res = await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      cache: "no-store",
    });
    return res.ok || res.status === 400; // 400 = 이미 무효
  } catch {
    return false;
  }
}

export async function gmailFetch<T>(accessToken: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${accessToken}`, ...(init?.body ? { "Content-Type": "application/json" } : {}), ...(init?.headers ?? {}) },
    cache: "no-store",
  });
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    if (res.status === 401) throw new GmailAuthError("구글 메일 권한이 없습니다. 다시 연결해 주세요.");
    throw new GmailApiError(j.error?.message ?? `Gmail API 오류(${res.status})`, res.status);
  }
  return (await res.json()) as T;
}

// --- 응답 타입(쓰는 칸만) ---
export type GmailProfile = { emailAddress: string; historyId: string; messagesTotal?: number };
export type GmailHeader = { name: string; value: string };
export type GmailMessageMeta = {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: { headers?: GmailHeader[] };
};
export type GmailHistory = {
  history?: { messagesAdded?: { message: { id: string; threadId: string; labelIds?: string[] } }[] }[];
  historyId?: string;
  nextPageToken?: string;
};

export const getProfile = (t: string) => gmailFetch<GmailProfile>(t, "/profile");

export async function listMessageIds(
  t: string,
  opts: { q?: string; labelIds?: string[]; maxResults?: number; pageToken?: string },
): Promise<{ ids: { id: string; threadId: string }[]; nextPageToken: string | null; resultSizeEstimate: number }> {
  const p = new URLSearchParams();
  if (opts.q) p.set("q", opts.q);
  for (const l of opts.labelIds ?? []) p.append("labelIds", l);
  p.set("maxResults", String(opts.maxResults ?? 20));
  if (opts.pageToken) p.set("pageToken", opts.pageToken);
  const j = await gmailFetch<{ messages?: { id: string; threadId: string }[]; nextPageToken?: string; resultSizeEstimate?: number }>(t, `/messages?${p}`);
  return { ids: j.messages ?? [], nextPageToken: j.nextPageToken ?? null, resultSizeEstimate: j.resultSizeEstimate ?? 0 };
}

const META_HEADERS = ["From", "To", "Subject", "Date", "Message-ID"];
export function getMessageMeta(t: string, id: string): Promise<GmailMessageMeta> {
  const p = new URLSearchParams({ format: "metadata" });
  for (const h of META_HEADERS) p.append("metadataHeaders", h);
  return gmailFetch<GmailMessageMeta>(t, `/messages/${encodeURIComponent(id)}?${p}`);
}

// 원문(RFC 822) — mailparser 로 읽습니다(문자셋·첨부 처리를 공용 메일함과 같게).
export async function getMessageRaw(t: string, id: string): Promise<{ raw: Buffer; threadId: string; labelIds: string[] }> {
  const j = await gmailFetch<{ raw?: string; threadId: string; labelIds?: string[] }>(t, `/messages/${encodeURIComponent(id)}?format=raw`);
  return { raw: Buffer.from(String(j.raw ?? ""), "base64url"), threadId: j.threadId, labelIds: j.labelIds ?? [] };
}

export function inboxUnread(t: string): Promise<{ messagesUnread?: number; messagesTotal?: number }> {
  return gmailFetch(t, "/labels/INBOX");
}

// history.list — startHistoryId 이후 받은편지함에 새로 들어온 메일. 너무 오래된 id 면 404(GmailApiError.status).
export async function listHistoryAdded(t: string, startHistoryId: string, labelId = "INBOX", maxPages = 5): Promise<{ ids: string[]; historyId: string }> {
  const ids = new Set<string>();
  let pageToken: string | undefined;
  let historyId = startHistoryId;
  for (let i = 0; i < maxPages; i++) {
    const p = new URLSearchParams({ startHistoryId, historyTypes: "messageAdded", labelId, maxResults: "500" });
    if (pageToken) p.set("pageToken", pageToken);
    const j = await gmailFetch<GmailHistory>(t, `/history?${p}`);
    for (const h of j.history ?? []) for (const a of h.messagesAdded ?? []) {
      const labels = a.message.labelIds ?? [];
      if (labels.includes("DRAFT") || labels.includes("SENT")) continue;
      ids.add(a.message.id);
    }
    if (j.historyId) historyId = j.historyId;
    if (!j.nextPageToken) break;
    pageToken = j.nextPageToken;
  }
  return { ids: [...ids], historyId };
}

// 보내기 — raw(RFC 822 바이트). threadId 를 주면 같은 스레드로 이어집니다.
export function sendRaw(t: string, raw: Buffer, threadId?: string | null): Promise<{ id: string; threadId: string }> {
  return gmailFetch(t, "/messages/send", {
    method: "POST",
    body: JSON.stringify({ raw: raw.toString("base64url"), ...(threadId ? { threadId } : {}) }),
  });
}

export function headerOf(m: GmailMessageMeta, name: string): string {
  const h = m.payload?.headers?.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h?.value ?? "";
}

// "홍길동 <a@b.c>" → { name, email }
export function splitAddress(v: string): { name: string; email: string } {
  const m = v.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].trim(), email: m[2].trim() };
  return { name: "", email: v.trim() };
}

// Gmail 웹에서 그 메일 열기 — authuser 로 같은 브라우저의 다른 구글 계정과 섞이지 않게.
export function gmailWebLink(email: string, messageId: string): string {
  return `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}#all/${encodeURIComponent(messageId)}`;
}
