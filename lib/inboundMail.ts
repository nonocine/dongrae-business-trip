// =====================================================================
// 수신공문 자동 접수(2026-12, 관장 결정) — 기관 메일·문서24 메일 → 외부수신 문서.
//   * 후보: 공용 메일함(mail_messages) 중
//       ① AI 분류 '공문'  ② 문서24(doc24@gdoc.go.kr) "○○ 접수 문서"(첨부 zip)
//       ③ 관공서 주소(korea.kr·go.kr) 첨부 메일 — 홈택스(세금계산서)는 뺌.
//     문서24 "만료 문서"·"문서 접수 안내"(첨부 없음)는 뺍니다(같은 문서의 알림·재발송).
//   * AI가 공문인지 한 번 더 보고, 제목·보낸 곳·담당자를 정합니다(담당 = AI 추천 그대로).
//     키가 없거나 실패하면 메일함의 분류·추천을 그대로 씁니다(공문 담당 기본 김혜지 — 메일함 규칙).
//   * 접수 = approval_documents(doc_type 'inbound', status 'draft', 기안자 = 담당자) + 첨부 복사.
//     문서24 zip 은 풀어서 안의 파일(PDF·한글 등)을 하나씩 첨부로 넣습니다.
//   * 메일 1건당 1번만(approval_inbound_mails.mail_message_id unique).
//   * 접수번호는 처리(공람 완료·결재 완료) 때 '접수 26-N'으로 붙습니다(ERP와 같음).
// =====================================================================
import Anthropic from "@anthropic-ai/sdk";
import JSZip from "jszip";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { MAIL_BUCKET } from "@/lib/mail";
import { ASSIGNEE_RULES, isClassifierConfigured } from "@/lib/mailClassifier";
import { sendSlackDM } from "@/lib/slack";
import { APP_BASE_URL } from "@/lib/pendingDigest";
import { APPROVAL_FILES_BUCKET, listStaff, replaceLines, type ApprovalMe } from "@/lib/approvalServer";

const DOC24 = "doc24@gdoc.go.kr";
const MODEL = "claude-sonnet-4-6";
const MAX_FILES = 15;
const MAX_FILE_BYTES = 25 * 1024 * 1024;

type Raw = Record<string, unknown>;
export type MailRow = {
  id: string;
  from_name: string;
  from_email: string;
  subject: string;
  body_text: string;
  received_at: string;
  attachments: { name: string; size: number; storage_path: string | null; skip_reason: string | null }[];
  ai_category: string | null;
  ai_summary: string | null;
  ai_suggested_assignee: string | null;
  assignee_name: string | null;
};

export type InboundSource = "mail" | "doc24";

export function sourceOf(m: Pick<MailRow, "from_email">): InboundSource {
  return m.from_email.toLowerCase() === DOC24 ? "doc24" : "mail";
}

// 후보인가(규칙만, AI 전). 이유가 있으면 후보 아님.
export function candidateSkip(m: Pick<MailRow, "from_email" | "subject" | "ai_category" | "attachments">): string | null {
  const from = m.from_email.toLowerCase();
  const hasFiles = m.attachments.some((a) => a.storage_path && !a.skip_reason);
  if (from === DOC24) {
    if (!/접수\s*문서/.test(m.subject)) return "문서24 알림(접수 문서가 아님)";
    if (!hasFiles) return "문서24 첨부 없음";
    return null;
  }
  if (/hometax/.test(from)) return "홈택스(세금계산서)";
  if (m.ai_category === "공문") return null;
  if (/(korea\.kr|go\.kr)$/.test(from) && hasFiles) return null;
  return "공문 후보 아님";
}

// 문서24 zip 이름 → 제목. "1797 팽나무하우스 … 안내.zip" → "팽나무하우스 … 안내"
export function titleFromDoc24(name: string): string {
  return name.replace(/\.zip$/i, "").replace(/^\d{1,6}\s+/, "").trim();
}

// 메일 제목 정리 — RE:/FW:/[외부] 같은 머리 떼기.
export function cleanSubject(s: string): string {
  let t = s.trim();
  for (let i = 0; i < 4; i++) t = t.replace(/^(re|fw|fwd|회신|전달)\s*:\s*/i, "").trim();
  return t || "(제목 없음)";
}

export type InboundJudgement = {
  official: boolean;
  title: string;
  sender_org: string;
  assignee: string;
  reason: string;
  summary: string;
  by: "ai" | "rule";
};

const SYSTEM = `너는 부산 동래구청소년센터의 문서 접수 담당이다. 기관 메일로 들어온 메일이 "외부 공문(수신문서)"인지 판단하고 접수 정보를 정한다.
공문: 관공서·교육청·학교·공공기관·협회 등이 기관에 보낸 협조 요청, 안내, 자료 제출 요청, 회의 통보, 공모·사업 안내, 문서24로 온 문서.
공문 아님: 광고, 뉴스레터, 세금계산서·영수증, 개인 사이의 업무 메일 답장(공문 첨부 없이 대화만), 자동 알림.
담당 배정 규칙:
${ASSIGNEE_RULES}
규칙에 딱 맞지 않으면 공문 담당(규칙에 적힌 사람)으로 정한다.
반드시 JSON 한 개만 답한다: {"official":true|false,"title":"접수 제목(원래 공문 제목, 60자 이내)","sender_org":"보낸 기관 이름(모르면 빈칸)","assignee":"담당자 이름","reason":"판단 이유 한 줄","summary":"공문 요지 한 줄"}`;

let _client: Anthropic | null = null;
function client() {
  if (!_client) _client = new Anthropic();
  return _client;
}

function fallbackJudge(m: MailRow): InboundJudgement {
  const src = sourceOf(m);
  const title = src === "doc24" ? titleFromDoc24(m.attachments[0]?.name ?? m.subject) : cleanSubject(m.subject);
  return {
    official: true,
    title,
    sender_org: src === "doc24" ? "" : m.from_name || m.from_email,
    assignee: m.assignee_name || m.ai_suggested_assignee || "김혜지",
    reason: "AI 판단 없이 메일함 분류로 접수",
    summary: m.ai_summary ?? "",
    by: "rule",
  };
}

export async function judgeInbound(m: MailRow): Promise<InboundJudgement> {
  const base = fallbackJudge(m);
  if (!isClassifierConfigured()) return base;
  try {
    const files = m.attachments.map((a) => a.name).slice(0, 10).join(", ");
    const text = [
      `보낸사람: ${m.from_name} <${m.from_email}>`,
      `메일 제목: ${m.subject}`,
      `첨부: ${files || "(없음)"}`,
      sourceOf(m) === "doc24" ? "※ 문서24(정부 전자문서 유통)로 접수된 문서 — 첨부 zip 이름이 공문 제목이다." : "",
      "본문:",
      (m.body_text ?? "").slice(0, 2500) || "(본문 없음)",
    ]
      .filter(Boolean)
      .join("\n");
    const r = await client().messages.create({
      model: MODEL,
      max_tokens: 400,
      system: SYSTEM,
      messages: [{ role: "user", content: text }],
    });
    const out = r.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    const j = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1)) as Raw;
    return {
      official: j.official === true || (sourceOf(m) === "doc24" && j.official !== false),
      title: String(j.title ?? "").trim().slice(0, 120) || base.title,
      sender_org: String(j.sender_org ?? "").trim().slice(0, 80) || base.sender_org,
      assignee: String(j.assignee ?? "").trim() || base.assignee,
      reason: String(j.reason ?? "").trim().slice(0, 200),
      summary: String(j.summary ?? "").trim().slice(0, 300) || base.summary,
      by: "ai",
    };
  } catch (e) {
    console.warn("[inbound] AI 판단 실패:", e instanceof Error ? e.message : e);
    return base;
  }
}

// zip 안 파일 이름 — UTF-8 표시가 없으면 대개 EUC-KR(CP949).
function decodeZipName(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("euc-kr").decode(bytes);
    } catch {
      return new TextDecoder("latin1").decode(bytes);
    }
  }
}

const MIME: Record<string, string> = {
  pdf: "application/pdf",
  hwp: "application/x-hwp",
  hwpx: "application/haansofthwpx",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  zip: "application/zip",
  txt: "text/plain",
  html: "text/html",
};
function extOf(name: string): string {
  return (name.match(/\.([A-Za-z0-9]{1,8})$/)?.[1] ?? "bin").toLowerCase();
}

type Attachment = { path: string; name: string; size: number; mime: string | null; uploaded_at: string };

async function putFile(docId: string, name: string, bytes: Uint8Array): Promise<Attachment> {
  const ext = extOf(name);
  const path = `docs/${docId}/${crypto.randomUUID()}.${ext}`;
  const mime = MIME[ext] ?? "application/octet-stream";
  const { error } = await supabaseAdmin.storage
    .from(APPROVAL_FILES_BUCKET)
    .upload(path, bytes, { contentType: mime, upsert: false });
  if (error) throw new Error(error.message);
  return { path, name: name.slice(0, 200), size: bytes.length, mime, uploaded_at: new Date().toISOString() };
}

// 메일 첨부 → 결재 첨부. 문서24 zip 은 풀어서 넣고, 못 풀면 zip 그대로.
async function copyFiles(docId: string, m: MailRow): Promise<{ list: Attachment[]; failed: number }> {
  const list: Attachment[] = [];
  let failed = 0;
  for (const a of m.attachments) {
    if (list.length >= MAX_FILES) break;
    if (!a.storage_path || a.skip_reason) continue;
    try {
      const { data, error } = await supabaseAdmin.storage.from(MAIL_BUCKET).download(a.storage_path);
      if (error || !data) throw new Error(error?.message ?? "내려받기 실패");
      const bytes = new Uint8Array(await data.arrayBuffer());
      if (extOf(a.name) === "zip") {
        try {
          const zip = await JSZip.loadAsync(bytes, { decodeFileName: (b) => decodeZipName(b as Uint8Array) });
          const entries = Object.values(zip.files).filter((f) => !f.dir && !/(^|\/)(__MACOSX|\.)/.test(f.name));
          if (entries.length === 0) throw new Error("빈 zip");
          for (const f of entries) {
            if (list.length >= MAX_FILES) break;
            const b = await f.async("uint8array");
            if (b.length > MAX_FILE_BYTES) {
              failed++;
              continue;
            }
            list.push(await putFile(docId, f.name.split("/").pop() || f.name, b));
          }
          continue;
        } catch {
          // 못 풀면 zip 째로
        }
      }
      if (bytes.length > MAX_FILE_BYTES) {
        failed++;
        continue;
      }
      list.push(await putFile(docId, a.name, bytes));
    } catch (e) {
      console.warn("[inbound] 첨부 복사 실패:", e instanceof Error ? e.message : e);
      failed++;
    }
  }
  return { list, failed };
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function kstDateTime(iso: string): string {
  const d = new Date(iso);
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

function bodyHtml(m: MailRow, j: InboundJudgement, src: InboundSource): string {
  const rows: [string, string][] = [
    ["접수 경로", src === "doc24" ? "문서24(메일로 전달)" : "기관 메일"],
    ["보낸 곳", j.sender_org || `${m.from_name} <${m.from_email}>`],
    ["보낸 주소", m.from_email],
    ["받은 시각", kstDateTime(m.received_at)],
    ["메일 제목", m.subject],
    ["요지", j.summary || "-"],
  ];
  const table = rows.map(([k, v]) => `<p><strong>${esc(k)}</strong> : ${esc(v)}</p>`).join("");
  const body = (m.body_text ?? "").trim();
  const excerpt = body
    ? `<p><strong>메일 본문</strong></p>${body
        .slice(0, 3000)
        .split(/\n+/)
        .map((l) => `<p>${esc(l)}</p>`)
        .join("")}`
    : "";
  return `${table}<p>※ 원문은 붙임 파일을 확인하세요.</p>${excerpt}`;
}

export type IntakeResult = {
  scanned: number;
  registered: { mailId: string; docId: string; title: string; assignee: string; files: number; failed: number }[];
  skipped: { mailId: string; subject: string; reason: string }[];
  errors: { mailId: string; subject: string; message: string }[];
};

function toMail(r: Raw): MailRow {
  return {
    id: String(r.id),
    from_name: String(r.from_name ?? ""),
    from_email: String(r.from_email ?? ""),
    subject: String(r.subject ?? ""),
    body_text: String(r.body_text ?? ""),
    received_at: String(r.received_at ?? ""),
    attachments: Array.isArray(r.attachments) ? (r.attachments as MailRow["attachments"]) : [],
    ai_category: (r.ai_category as string | null) ?? null,
    ai_summary: (r.ai_summary as string | null) ?? null,
    ai_suggested_assignee: (r.ai_suggested_assignee as string | null) ?? null,
    assignee_name: (r.assignee_name as string | null) ?? null,
  };
}

// 접수 실행 — from~to(YYYY-MM-DD, KST) 메일 중 아직 처리 안 한 것.
export async function runInboundIntake(opts: {
  from: string;
  to: string;
  notify: boolean;
  limit?: number;
  actorName: string;
}): Promise<IntakeResult> {
  const fromIso = `${opts.from}T00:00:00+09:00`;
  const toIso = `${opts.to}T23:59:59+09:00`;
  const { data, error } = await supabaseAdmin
    .from("mail_messages")
    .select(
      "id, from_name, from_email, subject, body_text, received_at, attachments, ai_category, ai_summary, ai_suggested_assignee, assignee_name"
    )
    .is("deleted_at", null)
    .gte("received_at", fromIso)
    .lte("received_at", toIso)
    .or(`ai_category.eq.공문,from_email.eq.${DOC24},from_email.ilike.%korea.kr,from_email.ilike.%go.kr`)
    .order("received_at", { ascending: true })
    .limit(500);
  if (error) throw new Error(error.message);
  const mails = ((data ?? []) as Raw[]).map(toMail);
  const { data: done } = await supabaseAdmin
    .from("approval_inbound_mails")
    .select("mail_message_id")
    .in("mail_message_id", mails.map((m) => m.id).length ? mails.map((m) => m.id) : ["00000000-0000-0000-0000-000000000000"]);
  const seen = new Set(((done ?? []) as Raw[]).map((r) => String(r.mail_message_id)));

  const staff = await listStaff();
  const byName = new Map(staff.map((s) => [s.name, s]));
  const head = staff.find((s) => s.rank === "관장") ?? staff[0];
  const runId = crypto.randomUUID();
  const res: IntakeResult = { scanned: 0, registered: [], skipped: [], errors: [] };
  const limit = Math.min(opts.limit ?? 30, 60);

  for (const m of mails) {
    if (seen.has(m.id)) continue;
    const pre = candidateSkip(m);
    if (pre) continue; // 후보 아님 — 기록하지 않음(다음 실행에도 조용히 건너뜀)
    if (res.scanned >= limit) break;
    res.scanned++;
    const src = sourceOf(m);
    try {
      const j = await judgeInbound(m);
      if (!j.official) {
        await supabaseAdmin.from("approval_inbound_mails").insert({
          mail_message_id: m.id,
          source: src,
          status: "skipped",
          ai_title: j.title,
          ai_sender_org: j.sender_org,
          ai_assignee: j.assignee,
          ai_reason: j.reason,
          ai_summary: j.summary,
          skip_reason: j.reason || "AI: 공문 아님",
          run_id: runId,
        });
        res.skipped.push({ mailId: m.id, subject: m.subject, reason: j.reason || "공문 아님" });
        continue;
      }
      // AI가 고른 이름이 재직자가 아니면(퇴직 등) 메일함 담당 → 공문 담당(김혜지) → 관장 순.
      const who = byName.get(j.assignee) ?? byName.get(m.assignee_name ?? "") ?? byName.get("김혜지") ?? head;
      const year = Number(kstDateTime(m.received_at).slice(0, 4)) || new Date().getFullYear();
      const html = bodyHtml(m, j, src);
      const { data: ins, error: ie } = await supabaseAdmin
        .from("approval_documents")
        .insert({
          fiscal_year: year,
          doc_type: "inbound",
          doc_subtype: "general",
          org_unit: "G1",
          retention: "5y",
          visibility: "public",
          is_electronic: true,
          title: j.title.slice(0, 200),
          body: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 5000),
          body_fields: { html },
          status: "draft",
          drafter_driver_id: who.id,
          drafter_name: who.name,
          drafter_department: who.department,
          sender_org: j.sender_org || (src === "doc24" ? "문서24" : m.from_name || m.from_email),
          recipient_text: "동래구청소년센터",
          meta: {
            source: "inbound_mail",
            via: src,
            mail_id: m.id,
            from_email: m.from_email,
            received_at: m.received_at,
            judged_by: j.by,
            ai_reason: j.reason,
          },
        })
        .select("id")
        .single();
      if (ie) throw new Error(ie.message);
      const docId = String((ins as { id: string }).id);
      await supabaseAdmin
        .from("approval_events")
        .insert({ document_id: docId, action: "create", actor_name: "시스템", comment: `메일 자동 접수 — 담당 ${who.name}` });
      const meLike: ApprovalMe = {
        driverId: who.id,
        name: who.name,
        rank: who.rank,
        stampPath: null,
        department: who.department,
        isDirector: false,
      };
      await replaceLines(docId, meLike, [], []);
      const files = await copyFiles(docId, m);
      if (files.list.length) await supabaseAdmin.from("approval_documents").update({ attachments: files.list }).eq("id", docId);
      await supabaseAdmin.from("approval_inbound_mails").insert({
        mail_message_id: m.id,
        document_id: docId,
        source: src,
        status: "registered",
        ai_title: j.title,
        ai_sender_org: j.sender_org,
        ai_assignee: who.name,
        ai_reason: j.reason,
        ai_summary: j.summary,
        files_copied: files.list.length,
        files_failed: files.failed,
        run_id: runId,
      });
      res.registered.push({ mailId: m.id, docId, title: j.title, assignee: who.name, files: files.list.length, failed: files.failed });
      if (opts.notify) {
        const { data: p } = await supabaseAdmin.from("employee_profiles").select("email").eq("driver_id", who.id).maybeSingle();
        await sendSlackDM(
          ((p as Raw | null)?.email as string | null) ?? null,
          `📥 수신공문 접수: 「${j.title}」 — 담당으로 배정됐습니다. 공람 또는 결재로 처리해 주세요. <${APP_BASE_URL}/approvals/inbound/${docId}|열기>`
        ).catch(() => undefined);
      }
    } catch (e) {
      res.errors.push({ mailId: m.id, subject: m.subject, message: e instanceof Error ? e.message : String(e) });
    }
  }
  return res;
}
