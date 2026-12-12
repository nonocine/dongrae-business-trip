// =====================================================================
// 구글 메일 연결 계정(mail_accounts) — 서버 전용.
//   * kind='personal': 직원 본인 계정(driver_id 필수). 본인만 읽습니다 — 모든 조회는 세션의 driver_id 로만 찾고,
//     화면이 보낸 계정 id 는 믿지 않습니다(관장 포함 남의 개인 메일은 못 봄).
//   * kind='shared'  : 공용 계정(mail@onnainna.kr). M0 만 연결·해제. 수집기(lib/gmailCollector)가 씁니다.
//   * refresh token 은 lib/credentialCrypto(AES-256-GCM)로 암호화해 refresh_token_enc 에만 둡니다.
//   * 해제 = 구글에 토큰 취소(revoke) + 행 status='revoked'(토큰 칸은 비움). 행은 지우지 않습니다 —
//     공용 메일함에 이미 들어간 메일이 mail_account_id 로 이 행을 가리킵니다.
// =====================================================================

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { decryptSecret, encryptSecret } from "@/lib/credentialCrypto";
import { GmailAuthError, accessTokenFor, forgetAccessToken, revokeToken } from "@/lib/gmailApi";

export type MailAccountKind = "personal" | "shared";
export type MailAccountStatus = "active" | "revoked" | "error";

export type MailAccount = {
  id: string;
  kind: MailAccountKind;
  driver_id: string | null;
  email: string;
  display_name: string | null;
  scopes: string[];
  status: MailAccountStatus;
  last_error: string | null;
  history_id: string | null;
  last_sync_at: string | null;
  slack_dm_enabled: boolean;
  ai_summary_enabled: boolean;
  connected_by: string | null;
  connected_at: string;
  has_token: boolean;
};

// 공용 계정 주소 — 다른 계정으로 '공용 연결'을 하지 못하게 이 주소만 받습니다.
export function sharedMailAddress(): string {
  return ((process.env.SHARED_GMAIL_ADDRESS ?? "").trim() || "mail@onnainna.kr").toLowerCase();
}

const COLS =
  "id, kind, driver_id, email, display_name, scopes, status, last_error, history_id, last_sync_at, slack_dm_enabled, ai_summary_enabled, connected_by, connected_at, refresh_token_enc";

function toAccount(r: Record<string, unknown>): MailAccount {
  return {
    id: String(r.id),
    kind: r.kind === "shared" ? "shared" : "personal",
    driver_id: (r.driver_id as string | null) ?? null,
    email: String(r.email ?? ""),
    display_name: (r.display_name as string | null) ?? null,
    scopes: Array.isArray(r.scopes) ? (r.scopes as string[]) : [],
    status: r.status === "revoked" || r.status === "error" ? r.status : "active",
    last_error: (r.last_error as string | null) ?? null,
    history_id: (r.history_id as string | null) ?? null,
    last_sync_at: (r.last_sync_at as string | null) ?? null,
    slack_dm_enabled: r.slack_dm_enabled === true,
    ai_summary_enabled: r.ai_summary_enabled === true,
    connected_by: (r.connected_by as string | null) ?? null,
    connected_at: String(r.connected_at ?? ""),
    has_token: typeof r.refresh_token_enc === "string" && r.refresh_token_enc.length > 0,
  };
}

// 내 개인 계정 — driver_id 로만 찾습니다. 해제한 것도 돌려줍니다(화면이 '다시 연결' 을 보여 줌).
export async function loadMyAccount(driverId: string | null): Promise<MailAccount | null> {
  if (!driverId) return null;
  const { data, error } = await supabaseAdmin
    .from("mail_accounts")
    .select(COLS)
    .eq("kind", "personal")
    .eq("driver_id", driverId)
    .order("connected_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);
  const row = (data as Record<string, unknown>[] | null)?.[0];
  return row ? toAccount(row) : null;
}

export async function loadSharedAccounts(): Promise<MailAccount[]> {
  const { data, error } = await supabaseAdmin.from("mail_accounts").select(COLS).eq("kind", "shared").order("connected_at");
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(toAccount);
}

export async function loadAccountById(id: string): Promise<MailAccount | null> {
  const { data, error } = await supabaseAdmin.from("mail_accounts").select(COLS).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? toAccount(data as Record<string, unknown>) : null;
}

// 연결한 개인 계정 수(관리 화면 숫자용 — 누가 연결했는지만, 메일 내용은 없음).
export async function countPersonalAccounts(): Promise<{ active: number; error: number }> {
  const { data, error } = await supabaseAdmin.from("mail_accounts").select("status").eq("kind", "personal");
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as { status: string }[];
  return { active: rows.filter((r) => r.status === "active").length, error: rows.filter((r) => r.status === "error").length };
}

// 개인 계정 중 새 메일 슬랙 알림을 켠 것(크론용).
export async function loadDmAccounts(): Promise<MailAccount[]> {
  const { data, error } = await supabaseAdmin
    .from("mail_accounts")
    .select(COLS)
    .eq("kind", "personal")
    .eq("status", "active")
    .eq("slack_dm_enabled", true);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(toAccount);
}

async function refreshTokenOf(id: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin.from("mail_accounts").select("refresh_token_enc").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  const enc = (data as { refresh_token_enc?: string | null } | null)?.refresh_token_enc;
  return enc ? decryptSecret(enc) : null;
}

// 계정 → access token. 권한이 취소됐으면 계정을 'error' 로 표시하고 GmailAuthError 를 다시 던집니다.
export async function tokenForAccount(acc: Pick<MailAccount, "id" | "status">): Promise<string> {
  if (acc.status === "revoked") throw new GmailAuthError("연결을 해제한 계정입니다. 다시 연결해 주세요.");
  const refresh = await refreshTokenOf(acc.id);
  if (!refresh) throw new GmailAuthError("저장된 권한이 없습니다. 다시 연결해 주세요.");
  try {
    return await accessTokenFor(acc.id, refresh);
  } catch (e) {
    if (e instanceof GmailAuthError) await markAccountError(acc.id, e.message);
    throw e;
  }
}

export async function markAccountError(id: string, message: string): Promise<void> {
  try {
    await supabaseAdmin
      .from("mail_accounts")
      .update({ status: "error", last_error: message.slice(0, 500), updated_at: new Date().toISOString() })
      .eq("id", id)
      .neq("status", "revoked");
  } catch {
    /* 표시용 — 실패해도 본 작업을 막지 않습니다 */
  }
}

// 연결 저장(콜백). 같은 이메일 행이 있으면 다시 살립니다(email unique).
export async function saveConnection(input: {
  kind: MailAccountKind;
  driverId: string | null;
  email: string;
  displayName: string | null;
  refreshToken: string;
  scopes: string[];
  connectedBy: string;
}): Promise<{ id: string } | { error: string }> {
  const email = input.email.trim().toLowerCase();
  const { data: existing, error: exErr } = await supabaseAdmin
    .from("mail_accounts")
    .select("id, kind, driver_id")
    .eq("email", email)
    .maybeSingle();
  if (exErr) throw new Error(exErr.message);
  const ex = existing as { id: string; kind: string; driver_id: string | null } | null;
  if (ex && ex.kind !== input.kind)
    return { error: input.kind === "personal" ? "이 주소는 공용 계정으로 연결돼 있습니다." : "이 주소는 개인 계정으로 연결돼 있습니다." };
  if (ex && input.kind === "personal" && ex.driver_id !== input.driverId) return { error: "다른 직원이 연결한 주소입니다." };

  const row = {
    kind: input.kind,
    driver_id: input.kind === "personal" ? input.driverId : null,
    email,
    display_name: input.displayName,
    refresh_token_enc: encryptSecret(input.refreshToken),
    scopes: input.scopes,
    status: "active",
    last_error: null,
    // 새로 연결하면 수집 위치를 처음부터(공용: 최근 30일, 개인 알림: 지금부터).
    history_id: null,
    connected_by: input.connectedBy,
    connected_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  if (ex) {
    forgetAccessToken(ex.id);
    const { error } = await supabaseAdmin.from("mail_accounts").update(row).eq("id", ex.id);
    if (error) throw new Error(error.message);
    return { id: ex.id };
  }
  // 개인: 한 직원은 한 계정 — 예전 주소로 연결한 행이 있으면 해제 상태로 남겨 둡니다.
  if (input.kind === "personal" && input.driverId) {
    const old = await loadMyAccount(input.driverId);
    if (old && old.status !== "revoked") await disconnectAccount(old.id, input.connectedBy);
  }
  const { data, error } = await supabaseAdmin.from("mail_accounts").insert(row).select("id").single();
  if (error) throw new Error(error.message);
  return { id: String((data as { id: string }).id) };
}

// 해제 — 구글에 토큰 취소 + status='revoked' + 토큰 칸 비움.
export async function disconnectAccount(id: string, by: string): Promise<{ revoked: boolean }> {
  let revoked = false;
  try {
    const refresh = await refreshTokenOf(id);
    if (refresh) revoked = await revokeToken(refresh);
  } catch {
    /* 복호화 실패 등 — 그래도 DB 쪽은 끊습니다 */
  }
  forgetAccessToken(id);
  const { error } = await supabaseAdmin
    .from("mail_accounts")
    .update({
      status: "revoked",
      refresh_token_enc: null,
      slack_dm_enabled: false,
      last_error: revoked ? null : `구글 쪽 토큰 취소를 확인하지 못했습니다(${by} 해제). 구글 계정 > 보안 > 서드파티 앱에서 직접 해제할 수 있습니다.`,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);
  if (error) throw new Error(error.message);
  return { revoked };
}

export async function updateAccountFields(
  id: string,
  patch: Partial<Pick<MailAccount, "slack_dm_enabled" | "ai_summary_enabled" | "history_id" | "last_sync_at" | "last_error">> & { status?: MailAccountStatus },
): Promise<void> {
  const { error } = await supabaseAdmin
    .from("mail_accounts")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

// 연결·해제·설정 기록 — audit_logs. 실패해도 본 작업은 막지 않습니다. 메일 내용은 넣지 않습니다.
export async function writeMailAudit(input: { driverId: string | null; name: string; action: string; id: string; summary: string }): Promise<void> {
  try {
    await supabaseAdmin.from("audit_logs").insert({
      actor_driver_id: input.driverId,
      actor_name: input.name,
      action: input.action,
      target_table: "mail_accounts",
      target_id: input.id,
      summary: input.summary,
    });
  } catch (e) {
    console.error("[mail-account audit] 기록 실패(본 작업은 완료됨)", input.action, e);
  }
}
