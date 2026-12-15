// =====================================================================
// 보도자료 작성·발송(2026-12) — 서버 전용.
//   * 보내는 계정: 공용 구글 계정(mail@onnainna.kr, gmail.send). 기자마다 한 통씩(받는 사람에 다른 기자가 보이지 않게).
//   * 흐름: 작성(press_releases draft) → [보내기] 받는 사람을 press_release_sends 에 queued 로 쌓음 →
//     화면이 sendBatch 를 여러 번 불러 몇 통씩 보냄(서버 시간 한도 안에서) → 다 끝나면 sent / partial / failed.
//   * 같은 보도자료를 같은 이메일로 두 번 보내지 않음(DB 유일 색인 press_release_sends_once).
//   * 첨부는 Storage 'press' 버킷 releases/<id>/… (비공개). 합계 18MB.
// =====================================================================
import Anthropic from "@anthropic-ai/sdk";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { cleanHtml, htmlToText } from "@/lib/approvalServer";
import { sendViaSharedGmail } from "@/lib/gmailSend";
import { loadSharedAccounts } from "@/lib/mailAccounts";
import {
  pickRecipients,
  PRESS_ATTACH_MAX_TOTAL,
  type PressRecipientFilter,
  type PressRelease,
  type PressReleaseAttachment,
  type PressReporter,
} from "@/lib/press";

const BUCKET = "press";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function normFilter(v: unknown): PressRecipientFilter {
  const o = (v ?? {}) as Partial<PressRecipientFilter>;
  const ids = (x: unknown) => (Array.isArray(x) ? x.filter((i): i is string => typeof i === "string").slice(0, 500) : []);
  const base = o.base === "wrote" || o.base === "regular" || o.base === "none" ? o.base : "receive";
  return { base, tags: ids(o.tags).slice(0, 20), add: ids(o.add), remove: ids(o.remove) };
}

function toRelease(r: Record<string, unknown>): PressRelease {
  return {
    id: String(r.id),
    title: String(r.title ?? ""),
    subject: String(r.subject ?? ""),
    body_html: (r.body_html as string | null) ?? null,
    body_text: (r.body_text as string | null) ?? null,
    attachments: Array.isArray(r.attachments) ? (r.attachments as PressReleaseAttachment[]) : [],
    status: (r.status as PressRelease["status"]) ?? "draft",
    recipient_filter: normFilter(r.recipient_filter),
    greeting: r.greeting !== false,
    sent_count: Number(r.sent_count ?? 0),
    fail_count: Number(r.fail_count ?? 0),
    created_by: (r.created_by as string | null) ?? null,
    sent_by: (r.sent_by as string | null) ?? null,
    sent_at: (r.sent_at as string | null) ?? null,
    created_at: String(r.created_at ?? ""),
    updated_at: String(r.updated_at ?? ""),
  };
}

export async function listReleases(): Promise<PressRelease[]> {
  const { data, error } = await supabaseAdmin.from("press_releases").select("*").order("created_at", { ascending: false }).limit(200);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(toRelease);
}

export async function loadRelease(id: string): Promise<PressRelease | null> {
  const { data, error } = await supabaseAdmin.from("press_releases").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? toRelease(data as Record<string, unknown>) : null;
}

export type PressSendRow = { id: string; reporter_id: string | null; to_email: string; to_name: string | null; outlet: string | null; is_test: boolean; status: string; error_message: string | null; sent_at: string | null };
export async function listSends(releaseId: string): Promise<PressSendRow[]> {
  const { data, error } = await supabaseAdmin
    .from("press_release_sends")
    .select("id, reporter_id, to_email, to_name, outlet, is_test, status, error_message, sent_at")
    .eq("release_id", releaseId)
    .order("created_at");
  if (error) throw new Error(error.message);
  return (data ?? []) as PressSendRow[];
}

export async function loadReportersForSend(): Promise<PressReporter[]> {
  const { data, error } = await supabaseAdmin.from("press_reporters").select("*").order("name");
  if (error) throw new Error(error.message);
  return (data ?? []) as PressReporter[];
}

export type ReleaseInput = { id: string | null; title: string; subject: string; html: string; greeting: boolean; filter: PressRecipientFilter };

export async function saveRelease(input: ReleaseInput, by: string): Promise<string> {
  const title = input.title.trim().slice(0, 200);
  const subject = (input.subject.trim() || title).slice(0, 200);
  if (!title) throw new Error("제목을 적어 주세요.");
  const html = cleanHtml(input.html);
  const row = {
    title,
    subject,
    body_html: html,
    body_text: htmlToText(html),
    greeting: input.greeting,
    recipient_filter: normFilter(input.filter),
    updated_at: new Date().toISOString(),
  };
  if (input.id) {
    const cur = await loadRelease(input.id);
    if (!cur) throw new Error("보도자료를 찾을 수 없습니다.");
    if (cur.status !== "draft") throw new Error("이미 보낸 보도자료는 고칠 수 없습니다. [복사해서 새로 쓰기]를 쓰세요.");
    const { error } = await supabaseAdmin.from("press_releases").update(row).eq("id", input.id);
    if (error) throw new Error(error.message);
    return input.id;
  }
  const { data, error } = await supabaseAdmin
    .from("press_releases")
    .insert({ ...row, status: "draft", created_by: by })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return String((data as { id: string }).id);
}

export async function copyRelease(id: string, by: string): Promise<string> {
  const r = await loadRelease(id);
  if (!r) throw new Error("보도자료를 찾을 수 없습니다.");
  const { data, error } = await supabaseAdmin
    .from("press_releases")
    .insert({
      title: `${r.title} (복사)`.slice(0, 200),
      subject: r.subject,
      body_html: r.body_html,
      body_text: r.body_text,
      greeting: r.greeting,
      recipient_filter: r.recipient_filter,
      status: "draft",
      created_by: by,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return String((data as { id: string }).id);
}

export async function deleteDraftRelease(id: string): Promise<void> {
  const r = await loadRelease(id);
  if (!r) return;
  if (r.status !== "draft") throw new Error("보낸 보도자료는 지울 수 없습니다(발송 기록).");
  if (r.attachments.length) await supabaseAdmin.storage.from(BUCKET).remove(r.attachments.map((a) => a.path));
  await supabaseAdmin.from("press_release_sends").delete().eq("release_id", id);
  const { error } = await supabaseAdmin.from("press_releases").delete().eq("id", id).eq("status", "draft");
  if (error) throw new Error(error.message);
}

// --- 첨부 ---------------------------------------------------------------
export async function prepareReleaseAttachment(id: string, filename: string): Promise<{ path: string; token: string }> {
  const r = await loadRelease(id);
  if (!r) throw new Error("먼저 임시저장해 주세요.");
  if (r.status !== "draft") throw new Error("보낸 보도자료에는 첨부를 더할 수 없습니다.");
  const safe = filename.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(-120) || "file";
  const path = `releases/${id}/${crypto.randomUUID()}-${safe}`;
  const { data, error } = await supabaseAdmin.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw new Error(error?.message ?? "올릴 주소를 만들지 못했습니다.");
  return { path, token: data.token };
}

export async function confirmReleaseAttachment(id: string, meta: PressReleaseAttachment): Promise<void> {
  const r = await loadRelease(id);
  if (!r || r.status !== "draft") throw new Error("보도자료를 찾을 수 없거나 이미 보냈습니다.");
  if (!meta.path.startsWith(`releases/${id}/`)) throw new Error("첨부 경로가 올바르지 않습니다.");
  const total = r.attachments.reduce((s, a) => s + a.size, 0) + meta.size;
  if (total > PRESS_ATTACH_MAX_TOTAL) {
    await supabaseAdmin.storage.from(BUCKET).remove([meta.path]);
    throw new Error("첨부 합계가 18MB를 넘습니다(메일 한 통 한도). 사진을 줄이거나 나눠 주세요.");
  }
  const attachments = [...r.attachments, { path: meta.path, name: meta.name.slice(0, 200), size: meta.size, mime: meta.mime }];
  const { error } = await supabaseAdmin.from("press_releases").update({ attachments }).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function dropReleaseAttachment(id: string, path: string): Promise<void> {
  const r = await loadRelease(id);
  if (!r || r.status !== "draft") throw new Error("보도자료를 찾을 수 없거나 이미 보냈습니다.");
  await supabaseAdmin.storage.from(BUCKET).remove([path]);
  const { error } = await supabaseAdmin
    .from("press_releases")
    .update({ attachments: r.attachments.filter((a) => a.path !== path) })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

async function attachmentFiles(r: PressRelease) {
  const out: { filename: string; content: Buffer; contentType?: string }[] = [];
  for (const a of r.attachments) {
    const { data, error } = await supabaseAdmin.storage.from(BUCKET).download(a.path);
    if (error || !data) throw new Error(`첨부 「${a.name}」를 읽지 못했습니다.`);
    out.push({ filename: a.name, content: Buffer.from(await data.arrayBuffer()), ...(a.mime ? { contentType: a.mime } : {}) });
  }
  return out;
}

// --- 메일 본문 ------------------------------------------------------------
const FOOTER_TEXT = "\n\n—\n동래구청소년센터 | mail@onnainna.kr\n보도자료 수신을 원하지 않으시면 이 메일에 '수신거부'라고 답장해 주세요.";
export function mailBody(r: Pick<PressRelease, "body_html" | "body_text" | "greeting">, toName: string | null) {
  const hello = r.greeting && toName ? `${toName.trim()} 기자님, 안녕하세요.\n동래구청소년센터입니다.\n\n` : "";
  const text = `${hello}${r.body_text ?? ""}${FOOTER_TEXT}`;
  const helloHtml = hello ? `<p>${esc(toName!.trim())} 기자님, 안녕하세요.<br>동래구청소년센터입니다.</p>` : "";
  const html = `<div style="font-family:'Malgun Gothic',sans-serif;font-size:14px;line-height:1.7;color:#111">${helloHtml}${r.body_html ?? ""}<hr style="border:0;border-top:1px solid #ddd;margin:24px 0 8px"><p style="font-size:12px;color:#666">동래구청소년센터 | mail@onnainna.kr<br>보도자료 수신을 원하지 않으시면 이 메일에 '수신거부'라고 답장해 주세요.</p></div>`;
  return { text, html };
}

async function sharedAccount() {
  const acc = (await loadSharedAccounts()).find((a) => a.status === "active" && a.scopes.some((s) => s.endsWith("gmail.send")));
  if (!acc) throw new Error("보내기 권한이 있는 공용 구글 계정이 없습니다. 관리 > 메일 계정 연결에서 mail@onnainna.kr 을 연결해 주세요.");
  return acc;
}

// 시험 발송 — 보내는 사람 본인에게 한 통(받는 사람 이름 자리에 '홍길동').
export async function sendTest(id: string, to: string): Promise<void> {
  const r = await loadRelease(id);
  if (!r) throw new Error("보도자료를 찾을 수 없습니다.");
  const acc = await sharedAccount();
  const { text, html } = mailBody(r, "홍길동");
  const res = await sendViaSharedGmail(acc, { to, subject: `[시험] ${r.subject}`, text, html, attachments: await attachmentFiles(r) });
  await supabaseAdmin.from("press_release_sends").insert({
    release_id: id,
    to_email: to,
    to_name: "(시험)",
    is_test: true,
    status: "sent",
    gmail_message_id: res.id,
    sent_at: new Date().toISOString(),
  });
}

// [보내기] — 받는 사람을 쌓고 보내는 중으로. 이미 쌓였으면(다시 누름) 남은 것만 이어서.
export async function startSend(id: string, by: string): Promise<{ queued: number }> {
  const r = await loadRelease(id);
  if (!r) throw new Error("보도자료를 찾을 수 없습니다.");
  if (r.status === "sent") throw new Error("이미 보낸 보도자료입니다.");
  if (!r.body_text?.trim()) throw new Error("본문이 비어 있습니다.");
  await sharedAccount();
  if (r.status === "draft") {
    const recips = pickRecipients(await loadReportersForSend(), r.recipient_filter);
    if (recips.length === 0) throw new Error("받는 사람이 없습니다. 받는 사람 조건을 확인해 주세요.");
    const rows = recips.map((x) => ({ release_id: id, reporter_id: x.id, to_email: x.email!.trim().toLowerCase(), to_name: x.name, outlet: x.outlet, status: "queued" }));
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await supabaseAdmin.from("press_release_sends").insert(rows.slice(i, i + 200));
      // 이미 쌓인 줄이 있으면(드묾) 하나씩 넣고 겹치는 것은 건너뜀.
      if (error) for (const one of rows.slice(i, i + 200)) await supabaseAdmin.from("press_release_sends").insert(one);
    }
    const { error } = await supabaseAdmin.from("press_releases").update({ status: "sending", sent_by: by }).eq("id", id).eq("status", "draft");
    if (error) throw new Error(error.message);
  }
  const { count } = await supabaseAdmin.from("press_release_sends").select("id", { count: "exact", head: true }).eq("release_id", id).eq("status", "queued").eq("is_test", false);
  return { queued: count ?? 0 };
}

// 남은 것 n통 보내기 — 다 보내면 결과 상태로 마감.
export async function sendBatch(id: string, n = 8): Promise<{ sent: number; failed: number; left: number }> {
  const r = await loadRelease(id);
  if (!r) throw new Error("보도자료를 찾을 수 없습니다.");
  const { data, error } = await supabaseAdmin
    .from("press_release_sends")
    .select("id, to_email, to_name")
    .eq("release_id", id)
    .eq("status", "queued")
    .eq("is_test", false)
    .order("created_at")
    .limit(n);
  if (error) throw new Error(error.message);
  const batch = (data ?? []) as { id: string; to_email: string; to_name: string | null }[];
  let sent = 0;
  let failed = 0;
  if (batch.length) {
    const acc = await sharedAccount();
    const files = await attachmentFiles(r);
    for (const b of batch) {
      const { text, html } = mailBody(r, b.to_name);
      try {
        const res = await sendViaSharedGmail(acc, { to: b.to_email, subject: r.subject, text, html, attachments: files });
        await supabaseAdmin.from("press_release_sends").update({ status: "sent", gmail_message_id: res.id, sent_at: new Date().toISOString(), error_message: null }).eq("id", b.id);
        sent++;
      } catch (e) {
        await supabaseAdmin
          .from("press_release_sends")
          .update({ status: "failed", error_message: (e instanceof Error ? e.message : String(e)).slice(0, 500) })
          .eq("id", b.id);
        failed++;
      }
    }
  }
  const { count: left } = await supabaseAdmin.from("press_release_sends").select("id", { count: "exact", head: true }).eq("release_id", id).eq("status", "queued").eq("is_test", false);
  if ((left ?? 0) === 0) await finishRelease(id);
  return { sent, failed, left: left ?? 0 };
}

async function finishRelease(id: string) {
  const { data } = await supabaseAdmin.from("press_release_sends").select("status").eq("release_id", id).eq("is_test", false);
  const rows = (data ?? []) as { status: string }[];
  const ok = rows.filter((x) => x.status === "sent").length;
  const bad = rows.filter((x) => x.status === "failed").length;
  const status = bad === 0 ? "sent" : ok === 0 ? "failed" : "partial";
  await supabaseAdmin.from("press_releases").update({ status, sent_count: ok, fail_count: bad, sent_at: new Date().toISOString() }).eq("id", id);
}

// 실패한 것 다시 보내기 — failed → queued 로 돌리고 보내는 중으로.
export async function retryFailed(id: string): Promise<number> {
  const { data, error } = await supabaseAdmin
    .from("press_release_sends")
    .update({ status: "queued", error_message: null })
    .eq("release_id", id)
    .eq("status", "failed")
    .eq("is_test", false)
    .select("id");
  if (error) throw new Error(error.message);
  if ((data ?? []).length) await supabaseAdmin.from("press_releases").update({ status: "sending" }).eq("id", id);
  return (data ?? []).length;
}

// --- AI 초안 --------------------------------------------------------------
const DRAFT_SYSTEM = `당신은 부산 동래구청소년센터의 홍보 담당자입니다. 직원이 준 메모로 언론사에 보낼 보도자료를 씁니다.
규칙:
- 메모에 있는 사실만 씁니다. 날짜·숫자·이름·장소를 지어내지 마세요. 모르는 것은 [ ] 로 비워 두세요(예: [참가 인원]).
- 보도문 문체("~했다", "~밝혔다"). 첫 문단에 누가·언제·어디서·무엇을·왜를 담습니다.
- 4~6문단, 마지막 문단에 센터 관계자(관장 등 직함) 한마디를 메모에 있을 때만 큰따옴표로 넣습니다.
- 청소년 개인의 실명은 쓰지 않습니다.
- 출력 형식: 첫 줄에 "제목: …" (기사 제목처럼, 40자 안팎), 둘째 줄에 "부제: …"(선택), 빈 줄 다음에 본문 문단들. 다른 말은 쓰지 마세요.`;

export async function aiDraft(memo: string): Promise<{ title: string; html: string }> {
  const key = (process.env.ANTHROPIC_API_KEY_PRESS || process.env.ANTHROPIC_API_KEY || "").trim();
  if (!key) throw new Error("AI 키가 없어 초안을 쓸 수 없습니다.");
  const text = memo.trim().slice(0, 6000);
  if (text.length < 20) throw new Error("메모를 조금 더 적어 주세요(누가·언제·어디서·무엇을).");
  const c = new Anthropic({ apiKey: key, timeout: 60_000, maxRetries: 1 });
  const res = await c.messages.create({
    model: "claude-sonnet-4-6",
    max_tokens: 2000,
    system: DRAFT_SYSTEM,
    messages: [{ role: "user", content: `메모:\n${text}` }],
  });
  const out = res.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
  const lines = out.split(/\n/);
  let title = "";
  let sub = "";
  const body: string[] = [];
  for (const l of lines) {
    const t = l.trim();
    if (!title && /^제목\s*[:：]/.test(t)) title = t.replace(/^제목\s*[:：]\s*/, "");
    else if (!sub && /^부제\s*[:：]/.test(t)) sub = t.replace(/^부제\s*[:：]\s*/, "");
    else if (t) body.push(t);
  }
  const html = [sub ? `<p><strong>- ${esc(sub)} -</strong></p>` : "", ...body.map((p) => `<p>${esc(p)}</p>`)].join("");
  return { title: title.slice(0, 200), html };
}
