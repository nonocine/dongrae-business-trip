// =====================================================================
// 개인 메일(본인만) — 서버 전용.
//   * 계정은 항상 세션의 driver_id 로 찾습니다(myMailAccount). 화면이 보낸 계정 id 는 받지 않으므로
//     관장·관리자도 다른 직원의 개인 메일을 열 수 없습니다.
//   * 메일 내용(목록·본문·요약)은 DB 에 저장하지 않습니다. 구글에서 그때그때 읽고, 같은 서버 안에서
//     60초만 메모리에 둡니다(첫 화면 카드를 새로 고칠 때마다 구글을 부르지 않게).
//     예외는 본인이 '공용 업무로 넘기기' 를 누른 그 한 통 — 공용 메일함(mail_messages)으로 복사됩니다.
//   * AI 요약은 본인이 '내 메일 설정' 에서 켰을 때만(ai_summary_enabled) 합니다.
// =====================================================================

import { getGoogleSession } from "@/app/actions";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  GmailApiError,
  GmailAuthError,
  getMessageMeta,
  getMessageRaw,
  getProfile,
  gmailWebLink,
  headerOf,
  inboxUnread,
  listHistoryAdded,
  listMessageIds,
  splitAddress,
} from "@/lib/gmailApi";
import { loadDmAccounts, loadMyAccount, tokenForAccount, updateAccountFields, type MailAccount } from "@/lib/mailAccounts";
import { parseRawMail } from "@/lib/mailParse";
import { classifyMail, runMailClassification } from "@/lib/mailClassifier";
import { notifyAutoAssigned } from "@/lib/mailNotify";
import { uploadMailAttachments } from "@/lib/mailCollector";
import { sendSlackDMDetailed, siteBaseUrl, slackLink } from "@/lib/slack";

export type MyMailState =
  | { kind: "login" } // 구글 로그인 아님
  | { kind: "no_staff" }
  | { kind: "not_connected" }
  | { kind: "error"; message: string } // 연결은 있으나 권한 오류
  | { kind: "ok"; acc: MailAccount; me: { driverId: string; name: string } };

export async function myMailAccount(): Promise<MyMailState> {
  const g = await getGoogleSession();
  if (!g) return { kind: "login" };
  if (!g.driverId) return { kind: "no_staff" };
  const acc = await loadMyAccount(g.driverId);
  if (!acc || acc.status === "revoked") return { kind: "not_connected" };
  // 다른 직원 행이 이 driver 로 잡히는 일은 없지만(조회 조건), 한 번 더 확인합니다.
  if (acc.driver_id !== g.driverId || acc.kind !== "personal") return { kind: "not_connected" };
  if (acc.status === "error") return { kind: "error", message: acc.last_error ?? "다시 연결해 주세요." };
  return { kind: "ok", acc, me: { driverId: g.driverId, name: g.driverName ?? g.name } };
}

// --- 60초 메모리 캐시(계정 id 를 키에 포함 — 계정끼리 섞이지 않음) ---
const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; value: unknown }>();
async function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as T;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 500) for (const k of [...cache.keys()].slice(0, 100)) cache.delete(k);
  return value;
}
export function clearMyMailCache(accountId: string): void {
  for (const k of [...cache.keys()]) if (k.startsWith(`${accountId}|`)) cache.delete(k);
}

export type MyMailItem = {
  id: string;
  threadId: string;
  fromName: string;
  fromEmail: string;
  subject: string;
  date: string | null; // ISO
  unread: boolean;
  snippet: string;
};

function toItem(m: Awaited<ReturnType<typeof getMessageMeta>>): MyMailItem {
  const from = splitAddress(headerOf(m, "From"));
  return {
    id: m.id,
    threadId: m.threadId,
    fromName: from.name,
    fromEmail: from.email,
    subject: headerOf(m, "Subject"),
    date: m.internalDate ? new Date(Number(m.internalDate)).toISOString() : null,
    unread: (m.labelIds ?? []).includes("UNREAD"),
    snippet: decodeEntities(m.snippet ?? ""),
  };
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

// 받은편지함 목록 — q 는 Gmail 검색어 그대로(보낸사람·제목·본문). 20통씩.
export async function listMyInbox(
  acc: MailAccount,
  opts: { q?: string; pageToken?: string; size?: number },
): Promise<{ items: MyMailItem[]; nextPageToken: string | null }> {
  const q = (opts.q ?? "").trim().slice(0, 200);
  const size = Math.min(Math.max(opts.size ?? 20, 1), 50);
  return cached(`${acc.id}|list|${q}|${opts.pageToken ?? ""}|${size}`, async () => {
    const t = await tokenForAccount(acc);
    const { ids, nextPageToken } = await listMessageIds(t, { q: q || undefined, labelIds: ["INBOX"], maxResults: size, pageToken: opts.pageToken });
    const metas = await Promise.all(ids.map((x) => getMessageMeta(t, x.id)));
    return { items: metas.map(toItem), nextPageToken };
  });
}

export async function myUnreadCount(acc: MailAccount): Promise<number> {
  return cached(`${acc.id}|unread`, async () => {
    const t = await tokenForAccount(acc);
    return (await inboxUnread(t)).messagesUnread ?? 0;
  });
}

export type MyMailDetail = MyMailItem & {
  to: string;
  text: string;
  html: string | null;
  attachments: { name: string; size: number }[];
  gmailUrl: string;
};

function isGmailId(id: string): boolean {
  return /^[A-Za-z0-9_-]{6,64}$/.test(id);
}

// 본문 — 원문을 읽어 공용 메일함과 같은 해석기로. (본인 계정 토큰이라 남의 메일 id 를 넣어도 읽히지 않습니다.)
export async function readMyMail(acc: MailAccount, id: string): Promise<MyMailDetail | null> {
  if (!isGmailId(id)) return null;
  return cached(`${acc.id}|detail|${id}`, async () => {
    const t = await tokenForAccount(acc);
    let raw: Awaited<ReturnType<typeof getMessageRaw>>;
    try {
      raw = await getMessageRaw(t, id);
    } catch (e) {
      if (e instanceof GmailApiError && (e.status === 404 || e.status === 400)) return null;
      throw e;
    }
    const mail = await parseRawMail(raw.raw, { popStuffed: false });
    return {
      id,
      threadId: raw.threadId,
      fromName: mail.from_name,
      fromEmail: mail.from_email,
      subject: mail.subject,
      date: mail.received_at,
      unread: raw.labelIds.includes("UNREAD"),
      snippet: "",
      to: mail.to_email ?? "",
      text: mail.body_text,
      html: mail.body_html,
      attachments: mail.attachments.map((a) => ({ name: a.filename, size: a.size })),
      gmailUrl: gmailWebLink(acc.email, id),
    };
  });
}

// AI 요약 — 본인이 켰을 때만. 저장하지 않습니다.
export async function summarizeMyMail(acc: MailAccount, id: string): Promise<{ ok: true; summary: string } | { ok: false; message: string }> {
  if (!acc.ai_summary_enabled) return { ok: false, message: "내 메일 설정에서 AI 요약을 켜야 쓸 수 있습니다." };
  const d = await readMyMail(acc, id);
  if (!d) return { ok: false, message: "메일을 찾을 수 없습니다." };
  const r = await classifyMail({ from: d.fromName || d.fromEmail, subject: d.subject, body: d.text });
  if (!r.ok) return { ok: false, message: r.credit ? "AI 사용 한도가 다 되어 요약하지 못했습니다." : "요약하지 못했습니다. 잠시 뒤 다시 눌러 주세요." };
  return { ok: true, summary: r.value.summary };
}

// --- 공용 업무로 넘기기 — 본인이 누른 한 통만 공용 메일함으로 복사 ---
//   source='gmail_personal_forward' + mail_account_id=이 개인 계정 → 공용 메일함 화면이 '개인→공용' 배지로 표시.
//   답장은 개인 계정으로 보내지 않습니다(개인 계정엔 보내기 권한이 없음) —
//   공용 구글 계정(mail@onnainna.kr)에서 새 메일로 나갑니다(app/(app)/mail/actions.ts replyChannelFor).

export async function forwardMyMailToShared(
  acc: MailAccount,
  me: { name: string },
  id: string,
  input: { assignee: string; note: string },
): Promise<{ ok: true; mailId: string } | { ok: false; message: string; mailId?: string }> {
  if (!isGmailId(id)) return { ok: false, message: "메일을 찾을 수 없습니다." };
  const t = await tokenForAccount(acc);
  let raw: Awaited<ReturnType<typeof getMessageRaw>>;
  try {
    raw = await getMessageRaw(t, id);
  } catch (e) {
    if (e instanceof GmailApiError && (e.status === 404 || e.status === 400)) return { ok: false, message: "메일을 찾을 수 없습니다." };
    throw e;
  }
  const mail = await parseRawMail(raw.raw, { popStuffed: false });

  // 이미 공용 메일함에 있는 메일(같은 Message-ID, 또는 이미 넘긴 것)이면 복사하지 않습니다.
  const { data: dupByAcc } = await supabaseAdmin
    .from("mail_messages")
    .select("id")
    .eq("mail_account_id", acc.id)
    .eq("gmail_message_id", id)
    .limit(1);
  let dup = (dupByAcc as { id: string }[] | null)?.[0];
  if (!dup && mail.message_id) {
    const { data } = await supabaseAdmin.from("mail_messages").select("id").eq("message_id", mail.message_id).is("deleted_at", null).limit(1);
    dup = (data as { id: string }[] | null)?.[0];
  }
  if (dup) return { ok: false, message: "이미 공용 메일함에 있는 메일입니다.", mailId: dup.id };

  const assignee = input.assignee.trim();
  const note = input.note.trim().slice(0, 500);
  const memo = note;
  const { data: inserted, error } = await supabaseAdmin
    .from("mail_messages")
    .insert({
      pop_uid: `gmail-personal:${acc.id}:${id}`,
      message_id: mail.message_id,
      from_name: mail.from_name,
      from_email: mail.from_email,
      subject: mail.subject,
      body_text: mail.body_text,
      body_html: mail.body_html,
      received_at: mail.received_at,
      fetched_at: new Date().toISOString(),
      has_attachments: mail.attachments.length > 0,
      attachments: [],
      status: "unread",
      memo,
      assignee_name: assignee,
      source: "gmail_personal_forward",
      mail_account_id: acc.id,
      gmail_message_id: id,
      gmail_thread_id: raw.threadId,
      to_email: mail.delivered_to ?? mail.to_email ?? acc.email,
    })
    .select("id")
    .single();
  if (error) {
    if (error.code === "23505") return { ok: false, message: "이미 공용 메일함에 있는 메일입니다." };
    throw new Error(error.message);
  }
  const mailId = String((inserted as { id: string }).id);
  const att = await uploadMailAttachments(mailId, mail.attachments);
  if (att.metas.length > 0) await supabaseAdmin.from("mail_messages").update({ attachments: att.metas }).eq("id", mailId);

  // 기존 흐름 — AI 요약·분류·담당자 추천. 담당자를 골랐으면 그대로 두고 그 사람에게 알립니다.
  const ai = await runMailClassification({ ids: [mailId], keepAssignee: !!assignee });
  if (assignee) {
    await notifyAutoAssigned([
      { id: mailId, subject: mail.subject || "(제목 없음)", from: mail.from_name || mail.from_email, summary: `${me.name} 님이 개인 메일에서 넘김`, assignee },
    ]);
  } else if (ai.autoAssigned.length > 0) {
    await notifyAutoAssigned(ai.autoAssigned);
  }
  return { ok: true, mailId };
}

// --- 새 메일 슬랙 DM(크론) — slack_dm_enabled 켠 개인 계정만 ---
//   history_id(받은편지함 위치)만 저장합니다. 처음 켜면 '지금' 위치부터라 예전 메일은 알리지 않습니다.
const DM_MAX_ITEMS = 5;

export type PersonalDmSummary = { accounts: number; sent: number; failed: number };

export async function runPersonalMailNotify(): Promise<PersonalDmSummary> {
  const out: PersonalDmSummary = { accounts: 0, sent: 0, failed: 0 };
  let accounts: MailAccount[] = [];
  try {
    accounts = await loadDmAccounts();
  } catch (e) {
    console.warn("[my-mail] 알림 대상 조회 실패:", e instanceof Error ? e.message : e);
    return out;
  }
  for (const acc of accounts) {
    out.accounts++;
    try {
      const t = await tokenForAccount(acc);
      if (!acc.history_id) {
        const p = await getProfile(t);
        await updateAccountFields(acc.id, { history_id: p.historyId, last_sync_at: new Date().toISOString(), last_error: null });
        continue;
      }
      let added: { ids: string[]; historyId: string };
      try {
        added = await listHistoryAdded(t, acc.history_id);
      } catch (e) {
        if (e instanceof GmailApiError && e.status === 404) {
          // 위치가 너무 오래됨 — 지금부터 다시(놓친 알림은 보내지 않음).
          const p = await getProfile(t);
          await updateAccountFields(acc.id, { history_id: p.historyId, last_sync_at: new Date().toISOString() });
          continue;
        }
        throw e;
      }
      const metas = (await Promise.all(added.ids.slice(-20).map((id) => getMessageMeta(t, id).catch(() => null)))).filter(
        (m): m is NonNullable<typeof m> => !!m && (m.labelIds ?? []).includes("INBOX"),
      );
      if (metas.length > 0) {
        const items = metas.map(toItem).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
        const text = await dmText(acc, t, items);
        const r = await sendSlackDMDetailed(acc.email, text);
        if (r.ok) {
          out.sent++;
          if (acc.last_error) await updateAccountFields(acc.id, { last_error: null });
        } else {
          out.failed++;
          await updateAccountFields(acc.id, { last_error: `슬랙 알림 실패: ${r.reason ?? "알 수 없음"}` });
        }
      }
      await updateAccountFields(acc.id, { history_id: added.historyId, last_sync_at: new Date().toISOString() });
      clearMyMailCache(acc.id);
    } catch (e) {
      out.failed++;
      if (!(e instanceof GmailAuthError)) console.warn(`[my-mail] 알림 실패(${acc.id}):`, e instanceof Error ? e.message : e);
    }
  }
  return out;
}

async function dmText(acc: MailAccount, token: string, items: MyMailItem[]): Promise<string> {
  const base = siteBaseUrl();
  const lines = [`📧 내 메일에 새 메일 ${items.length}통`];
  for (const it of items.slice(0, DM_MAX_ITEMS)) {
    lines.push(`• ${it.fromName || it.fromEmail} — ${it.subject || "(제목 없음)"}`);
    if (acc.ai_summary_enabled) {
      try {
        const raw = await getMessageRaw(token, it.id);
        const mail = await parseRawMail(raw.raw, { popStuffed: false });
        const r = await classifyMail({ from: it.fromName || it.fromEmail, subject: it.subject, body: mail.body_text });
        if (r.ok) lines.push(`   요약: ${r.value.summary}`);
      } catch {
        /* 요약은 부가기능 */
      }
    }
  }
  if (items.length > DM_MAX_ITEMS) lines.push(`외 ${items.length - DM_MAX_ITEMS}통`);
  lines.push(base ? slackLink(`${base}/mail/me`, "내 메일 열기") : "/mail/me");
  return lines.join("\n");
}

// 알림을 켤 때 — 지금 위치를 저장해 예전 메일을 한꺼번에 알리지 않게.
export async function resetNotifyPosition(acc: MailAccount): Promise<void> {
  const t = await tokenForAccount(acc);
  const p = await getProfile(t);
  await updateAccountFields(acc.id, { history_id: p.historyId });
}
