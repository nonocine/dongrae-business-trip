// =====================================================================
// 공용 구글 계정(mail@onnainna.kr) → 공용 메일함(mail_messages) 수집기 — Cron(mail-fetch)·[지금 가져오기] 공용.
//   * 증분: Gmail history API(startHistoryId → 받은편지함에 새로 들어온 메일). 처음(또는 위치가 너무 오래돼
//     404)엔 최근 30일 받은편지함을 목록으로 훑습니다.
//   * 한 번에 최대 FETCH_LIMIT 통 — 남은 것은 settings 'gmail_backlog:<계정 id>' 에 두고 다음 주기에 이어서.
//   * 중복: (mail_account_id, gmail_message_id) unique + Message-ID 헤더가 이미 공용 메일함(네이버 포함)에
//     있으면 건너뜁니다. 반대로 네이버가 나중에 같은 메일을 받으면 lib/mailCollector 가 이 행을 알아봅니다.
//   * 저장 행: source='gmail_shared', mail_account_id, gmail_message_id, gmail_thread_id, to_email,
//     pop_uid='gmail:<계정 id>:<메일 id>'(pop_uid 가 NOT NULL·unique 라서). 첨부는 같은 shared-mail 버킷.
//   * 저장 후 네이버와 같은 흐름 — AI 요약·분류·담당자 추천(runMailClassification) → 담당자 DM.
//   * 구글 원본은 건드리지 않습니다(읽기 권한만 사용, 읽음 표시도 안 바꿈).
// =====================================================================

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { GmailApiError, GmailAuthError, getMessageRaw, getProfile, listHistoryAdded, listMessageIds } from "@/lib/gmailApi";
import { loadSharedAccounts, markAccountError, tokenForAccount, updateAccountFields, type MailAccount } from "@/lib/mailAccounts";
import { parseRawMail } from "@/lib/mailParse";
import { runMailClassification } from "@/lib/mailClassifier";
import { notifyAutoAssigned } from "@/lib/mailNotify";
import { uploadMailAttachments } from "@/lib/mailCollector";
import { readMark, writeMark } from "@/lib/settingsMark";

const FETCH_LIMIT = 20;
const INITIAL_QUERY = "newer_than:30d";
const INITIAL_MAX = 1000; // 처음 30일 훑기 상한(넘으면 최신 1000통만)
const backlogKey = (id: string) => `gmail_backlog:${id}`;

export type GmailFetchSummary = {
  accounts: number;
  saved: number;
  duplicates: number; // Message-ID 가 이미 공용 메일함에 있어 건너뜀
  failed: number;
  remaining: number;
  classified: number;
  autoAssigned: number;
  dmSent: number;
  errors: { email: string; message: string }[];
};

export const gmailSharedPopUid = (accountId: string, messageId: string) => `gmail:${accountId}:${messageId}`;

async function readBacklog(id: string): Promise<string[]> {
  try {
    const v = JSON.parse((await readMark(backlogKey(id))) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

async function knownIds(accountId: string, ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { data, error } = await supabaseAdmin
      .from("mail_messages")
      .select("gmail_message_id")
      .eq("mail_account_id", accountId)
      .in("gmail_message_id", chunk);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as { gmail_message_id: string }[]) out.add(r.gmail_message_id);
  }
  return out;
}

async function initialIds(token: string): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  while (ids.length < INITIAL_MAX) {
    const r = await listMessageIds(token, { q: INITIAL_QUERY, labelIds: ["INBOX"], maxResults: 500, pageToken });
    ids.push(...r.ids.map((x) => x.id));
    if (!r.nextPageToken) break;
    pageToken = r.nextPageToken;
  }
  return ids.slice(0, INITIAL_MAX); // 목록은 최신부터
}

async function messageIdExists(messageId: string | null): Promise<boolean> {
  if (!messageId) return false;
  const { data } = await supabaseAdmin.from("mail_messages").select("id").eq("message_id", messageId).limit(1);
  return ((data as unknown[] | null) ?? []).length > 0;
}

async function fetchAccount(acc: MailAccount, sum: GmailFetchSummary, savedIds: string[]): Promise<void> {
  const token = await tokenForAccount(acc);
  let historyId = acc.history_id;
  let fresh: string[] = [];
  let backlog = await readBacklog(acc.id);

  if (historyId) {
    try {
      const h = await listHistoryAdded(token, historyId);
      fresh = h.ids.reverse(); // history 는 오래된 순 → 최신부터
      historyId = h.historyId;
    } catch (e) {
      if (!(e instanceof GmailApiError && e.status === 404)) throw e;
      historyId = null; // 위치가 너무 오래됨 — 최근 30일을 다시 훑습니다(이미 있는 것은 건너뜀).
    }
  }
  if (!historyId) {
    historyId = (await getProfile(token)).historyId; // 훑기 전에 위치를 잡아 사이에 온 메일을 놓치지 않게
    backlog = await initialIds(token);
  }

  const candidates = [...new Set([...fresh, ...backlog])];
  const known = await knownIds(acc.id, candidates);
  const todo = candidates.filter((id) => !known.has(id));
  const picks = todo.slice(0, FETCH_LIMIT);
  const rest = todo.slice(FETCH_LIMIT);

  for (const gid of picks) {
    try {
      const raw = await getMessageRaw(token, gid);
      if (raw.labelIds.includes("DRAFT") || (raw.labelIds.includes("SENT") && !raw.labelIds.includes("INBOX"))) continue;
      const mail = await parseRawMail(raw.raw, { popStuffed: false });
      if (await messageIdExists(mail.message_id)) {
        sum.duplicates++;
        continue;
      }
      const { data: inserted, error } = await supabaseAdmin
        .from("mail_messages")
        .insert({
          pop_uid: gmailSharedPopUid(acc.id, gid),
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
          source: "gmail_shared",
          mail_account_id: acc.id,
          gmail_message_id: gid,
          gmail_thread_id: raw.threadId,
          to_email: mail.delivered_to ?? mail.to_email ?? acc.email,
        })
        .select("id")
        .single();
      if (error) {
        if (error.code === "23505") continue; // 수동 실행과 Cron 이 겹침
        throw new Error(error.message);
      }
      const id = String((inserted as { id: string }).id);
      const att = await uploadMailAttachments(id, mail.attachments);
      if (att.metas.length > 0) await supabaseAdmin.from("mail_messages").update({ attachments: att.metas }).eq("id", id);
      sum.saved++;
      savedIds.push(id);
    } catch (e) {
      if (e instanceof GmailAuthError) throw e;
      sum.failed++;
      rest.push(gid); // 다음 주기에 다시
      console.warn(`[gmail-shared] 메일 처리 실패(${gid}):`, e instanceof Error ? e.message : e);
    }
  }

  sum.remaining += rest.length;
  await writeMark(backlogKey(acc.id), JSON.stringify(rest.slice(0, INITIAL_MAX)));
  await updateAccountFields(acc.id, { history_id: historyId, last_sync_at: new Date().toISOString(), last_error: null, status: "active" });
}

export async function runGmailSharedFetch(): Promise<GmailFetchSummary> {
  const sum: GmailFetchSummary = { accounts: 0, saved: 0, duplicates: 0, failed: 0, remaining: 0, classified: 0, autoAssigned: 0, dmSent: 0, errors: [] };
  const accounts = (await loadSharedAccounts()).filter((a) => a.status !== "revoked" && a.has_token);
  const savedIds: string[] = [];
  for (const acc of accounts) {
    sum.accounts++;
    try {
      await fetchAccount(acc, sum, savedIds);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      sum.errors.push({ email: acc.email, message });
      // 권한 오류는 tokenForAccount 가 이미 'error' 로 표시했습니다. 그 밖의 오류는 메시지만 남깁니다.
      if (!(e instanceof GmailAuthError)) await updateAccountFields(acc.id, { last_error: message.slice(0, 500) }).catch(() => markAccountError(acc.id, message));
    }
  }
  // 네이버와 같은 흐름 — AI 요약·분류·담당자 추천 → 담당자 DM(부가기능, 내부에서 예외를 삼킴).
  if (savedIds.length > 0) {
    const ai = await runMailClassification({ ids: savedIds });
    sum.classified = ai.processed;
    sum.autoAssigned = ai.autoAssigned.length;
    if (ai.autoAssigned.length > 0) sum.dmSent = (await notifyAutoAssigned(ai.autoAssigned)).sent;
  }
  return sum;
}
