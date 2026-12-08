import "server-only";

// =====================================================================
// 홈페이지 기관방문 신청 동기화(ERP API 10번 institutions) — 2026-12 관장 지시.
//   * 호출: GET {ERP_API_BASE}institutions, X-API-Key = ERP_API_KEY_INSTITUTIONS(전용 키).
//     인자 start_date/end_date(최대 366일), cursor(신청번호), page_size(최대 500).
//     응답에 status·수정일이 없고, 삭제된 신청은 아예 안 나옵니다.
//   * 저장: erp_institution_visits(신청번호 PK). 신청자 연락처는 암호문(encryptSecret) +
//     가림값(010-****-1234)만 — 평문 칸 없음, raw 에서도 뺍니다.
//   * 실행 방식(기존 /api/cron/erp-sync 하루 3회에 붙음)
//     - 평소(12·18시, 수동): cursor = 우리가 가진 가장 큰 신청번호 → 새 신청만.
//       기간은 오늘−30일 ~ 오늘+335일(366일). 이미 가진 번호는 다시 받아도 건너뜁니다.
//     - 아침 7시(한국시간) 실행·첫 연동: 오늘−30일 ~ 오늘+180일 전체를 다시 읽어
//       내용 변경 반영, 응답에 없는 신청은 removed_at(홈페이지에서 삭제).
//   * 새 신청(처음 본 것만, notified_at 으로 중복 방지)
//     - 슬랙 채널(INSTITUTION_SLACK_CHANNEL, 기본 #02_센터전체공유) chat.postMessage.
//       실패하면 관장 DM 으로 대신 + 실패 사유. 둘 다 실패하면 notified_at 을 비워 두고
//       다음 실행에서 다시 시도(처음 본 지 3일이 지나면 포기하고 사유만 남김).
//     - 공지사항 자동 등록(작성자 '홈페이지 자동', expires_at = 방문일 다음 날 0시).
//       내용이 바뀌면 공지 갱신, 사라지면 공지 내림(expires_at = 지금).
//     - 첫 연동(성공한 institutions 실행이 한 번도 없을 때)은 저장만 — 알림·공지 없음.
//     - 방문일이 이미 지난 신청은 알림·공지 없이 표시만.
//   * 과거 전체 가져오기(mode 'backfill', /admin/erp 버튼 — 2026-12 기관방문 대장):
//     start_date/end_date 를 둘 다 빼면 ERP 가 첫 신청부터 전부(신청번호 오름차순) 줍니다.
//     우리가 이미 가진 가장 큰 번호 이하의 새 신청은 알림·공지 없이 저장만(notify_note='backfill'),
//     그보다 큰 번호(정말 새 신청)는 평소처럼 알림 대기. 이미 있는 신청은 홈페이지 내용만 갱신.
//     사라진 신청 표시(removed_at)는 하지 않습니다(아침 7시 −30~+180일 범위에서만).
//   * 기관방문 대장 정리 칸(visit_status·persons_actual·reviewed_* ·staff_note)은 동기화가 건드리지 않습니다.
//     자동 칸만: persons_auto(인원 글자가 바뀌면 다시 뽑음), purpose_category·org_type(비어 있을 때만 추정).
//     정리 칸 SQL(erp_institution_visit_ledger) 적용 전이면 자동 칸 없이 예전처럼 동작합니다.
//   * 직접 등록(source='manual', 신청번호 음수 — erp_institution_visit_manual)은 동기화 대상이 아닙니다.
//     모든 읽기·갱신·사라진 건 표시·알림 대기 조회를 양수 번호(HOMEPAGE_ONLY)로만 합니다.
//   ⚠️ 신청자 이름·연락처는 슬랙·공지·로그·오류 문구에 넣지 않습니다.
// =====================================================================

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { erpGet, erpGetAll } from "@/lib/erp/client";
import { withRun, type ErpRunResult, type ErpSyncTrigger } from "@/lib/erp/runLog";
import { addDaysYmd, kstTodayYmd } from "@/lib/erp/duty";
import { decryptSecret, encryptSecret } from "@/lib/credentialCrypto";
import { sendSlackDMToUser, sendSlackToChannel, siteBaseUrl, slackLink } from "@/lib/slack";
import {
  telMaskOf,
  visitNoticeContent,
  visitNoticeExpiresAt,
  visitNoticeTitle,
  visitSlackText,
  type VisitPublic,
} from "@/lib/erp/institutionFormat";
import { guessOrgType, guessPurposeCategory, parsePersons } from "@/lib/erp/institutionClassify";

export type InstitutionsMode = "auto" | "full" | "incremental" | "backfill";

const API = "institutions";
const TABLE = "erp_institution_visits";
const DEFAULT_CHANNEL = "C0B42A57ENM"; // #02_센터전체공유
const CHANNEL_LABEL = "#02_센터전체공유";
const FALLBACK_DM_USER = "U0ADUPN08Q3"; // 관장
const NOTICE_AUTHOR = "홈페이지 자동";
const NOTICE_SOURCE = "institution_visit";
const PAGE_LIMIT = 200;
const NOTIFY_GIVE_UP_DAYS = 3;
const FULL_SYNC_KST_HOUR = 7;

type Row = Record<string, unknown>;

// --- 값 변환 -------------------------------------------------------------
const txt = (v: unknown): string | null => (v == null || String(v).trim() === "" ? null : String(v).trim());
const ymd = (v: unknown): string | null =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
function kstTs(v: unknown): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const s = v.trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/);
  if (m) return `${m[1]}T${m[2].length === 5 ? `${m[2]}:00` : m[2]}+09:00`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T00:00:00+09:00`;
  return null;
}
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");

// 비교·저장 대상 칸(연락처 제외).
const FIELDS = [
  "institution_name",
  "applicant_name",
  "visit_date",
  "visit_time_text",
  "person_count_text",
  "purpose",
  "registered_at",
] as const;

type Mapped = {
  id: number;
  cols: Record<(typeof FIELDS)[number], string | null>;
  tel: string; // 숫자만(저장하지 않음 — 암호화·가림에만)
  telRaw: string | null;
  raw: Row; // 연락처 뺀 원본
};

function mapRow(r: Row): Mapped | null {
  const id = Number(r.institution_visit_id);
  if (!Number.isFinite(id) || id <= 0) return null;
  const { applicant_tel: telRaw, ...rest } = r;
  return {
    id: Math.trunc(id),
    cols: {
      institution_name: txt(r.institution_name),
      applicant_name: txt(r.applicant_name),
      visit_date: ymd(r.visit_date),
      visit_time_text: txt(r.visit_time_text),
      person_count_text: txt(r.person_count_text),
      purpose: txt(r.purpose),
      registered_at: kstTs(r.registered_at),
    },
    tel: digits(telRaw),
    telRaw: txt(telRaw),
    raw: rest,
  };
}

function telColumns(m: Mapped): { applicant_tel_enc: string | null; applicant_tel_mask: string | null } {
  if (!m.telRaw) return { applicant_tel_enc: null, applicant_tel_mask: null };
  // 마스터키가 없으면 encryptSecret 이 throw — 평문 저장 폴백 없음(실행 실패로 드러남).
  return { applicant_tel_enc: encryptSecret(m.telRaw), applicant_tel_mask: telMaskOf(m.telRaw) };
}

function sameTel(enc: unknown, tel: string): boolean {
  const e = typeof enc === "string" ? enc.trim() : "";
  if (!e) return tel === "";
  try {
    return digits(decryptSecret(e)) === tel;
  } catch {
    return false; // 복호화 실패 — 새로 암호화
  }
}

// 같은 timestamptz 인지(문자열 표기 차이 무시).
function sameValue(col: string, a: unknown, b: unknown): boolean {
  if (a == null || b == null) return a == null && b == null;
  if (col === "registered_at") return Date.parse(String(a)) === Date.parse(String(b));
  return String(a) === String(b);
}

// --- 날짜·모드 ---------------------------------------------------------------
function kstHour(): number {
  return new Date(Date.now() + 9 * 3600 * 1000).getUTCHours();
}
export function institutionFullRange(today = kstTodayYmd()) {
  return { start: addDaysYmd(today, -30), end: addDaysYmd(today, 180) };
}
function incrementalRange(today = kstTodayYmd()) {
  const start = addDaysYmd(today, -30);
  return { start, end: addDaysYmd(start, 365) }; // 양 끝 포함 366일
}

async function hadSuccessfulRun(): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("erp_sync_runs")
    .select("id")
    .eq("api", API)
    .eq("ok", true)
    .limit(1);
  if (error) throw new Error(`erp_sync_runs 확인 실패: ${error.message}`);
  return (data ?? []).length > 0;
}

async function maxKnownId(): Promise<number | null> {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select("institution_visit_id")
    .gt("institution_visit_id", 0) // 직접 등록(음수) 제외
    .order("institution_visit_id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`${TABLE} 확인 실패(${error.code ?? "?"}): ${error.message}`);
  const v = (data as { institution_visit_id?: number } | null)?.institution_visit_id;
  return v == null ? null : Number(v);
}

// 새 신청만 — cursor = 가진 가장 큰 신청번호. 그 뒤는 next_cursor 로 이어 받습니다.
async function fetchAfter(range: { start: string; end: string }, cursor: number | null) {
  const out: Row[] = [];
  let cur: string | null = cursor == null ? null : String(cursor);
  const seen = new Set<string>();
  for (let page = 0; page < PAGE_LIMIT; page++) {
    const r = await erpGet("institutions", { start_date: range.start, end_date: range.end, page_size: 500, cursor: cur });
    out.push(...r.data);
    if (!r.truncated || !r.nextCursor) return { data: out, truncated: false };
    if (seen.has(r.nextCursor)) return { data: out, truncated: true };
    seen.add(r.nextCursor);
    cur = r.nextCursor;
  }
  return { data: out, truncated: true };
}

// --- 공지 -------------------------------------------------------------------
function publicOf(id: number, cols: Mapped["cols"] | Row): VisitPublic {
  const c = cols as Row;
  return {
    id,
    institution_name: (c.institution_name as string | null) ?? null,
    visit_date: (c.visit_date as string | null) ?? null,
    visit_time_text: (c.visit_time_text as string | null) ?? null,
    person_count_text: (c.person_count_text as string | null) ?? null,
    purpose: (c.purpose as string | null) ?? null,
  };
}

async function createNotice(v: VisitPublic): Promise<string> {
  const { data, error } = await supabaseAdmin
    .from("announcements")
    .insert({
      title: visitNoticeTitle(v),
      content: visitNoticeContent(v),
      author_driver_id: null,
      author_name: NOTICE_AUTHOR,
      is_pinned: false,
      target_scope: "all",
      attachments: [],
      expires_at: visitNoticeExpiresAt(v.visit_date),
      source: NOTICE_SOURCE,
    })
    .select("id")
    .single();
  if (error || !data) throw new Error(`공지 등록 실패: ${error?.message ?? "응답 없음"}`);
  return String((data as { id: unknown }).id);
}

async function refreshNotice(noticeId: string, v: VisitPublic): Promise<void> {
  const { error } = await supabaseAdmin
    .from("announcements")
    .update({
      title: visitNoticeTitle(v),
      content: visitNoticeContent(v),
      expires_at: visitNoticeExpiresAt(v.visit_date),
      updated_at: new Date().toISOString(),
    })
    .eq("id", noticeId);
  if (error) throw new Error(`공지 갱신 실패: ${error.message}`);
}

async function takeDownNotices(noticeIds: string[]): Promise<void> {
  if (!noticeIds.length) return;
  const now = new Date().toISOString();
  for (let i = 0; i < noticeIds.length; i += 200) {
    const { error } = await supabaseAdmin
      .from("announcements")
      .update({ expires_at: now, updated_at: now })
      .in("id", noticeIds.slice(i, i + 200));
    if (error) throw new Error(`공지 내림 실패: ${error.message}`);
  }
}

// --- 슬랙 -------------------------------------------------------------------
async function notifySlack(v: VisitPublic): Promise<{ ok: boolean; note: string }> {
  const base = siteBaseUrl();
  const link = base ? slackLink(`${base}/institution-visits/${v.id}`, "동업자씨에서 보기") : null;
  const text = visitSlackText(v, link);
  const channel = (process.env.INSTITUTION_SLACK_CHANNEL ?? "").trim() || DEFAULT_CHANNEL;
  const ch = await sendSlackToChannel(channel, text);
  if (ch.ok) return { ok: true, note: "channel" };
  const label = channel === DEFAULT_CHANNEL ? CHANNEL_LABEL : channel;
  const reason = ch.reason ?? "알 수 없는 오류";
  const dm = await sendSlackDMToUser(
    FALLBACK_DM_USER,
    `${text}\n⚠️ ${label} 채널 전송에 실패해 관장님께 대신 보냅니다 — 사유: ${reason}`
  );
  if (dm.ok) return { ok: true, note: `dm(채널 실패: ${reason})`.slice(0, 300) };
  return { ok: false, note: `실패(채널: ${reason} / DM: ${dm.reason ?? "알 수 없음"})`.slice(0, 300) };
}

// 알림 대기(notified_at 비어 있고 살아 있는 신청) 처리 — 새 신청 + 지난번 실패분 재시도.
async function processPending(): Promise<{ sent: number; failed: number }> {
  const today = kstTodayYmd();
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select(
      "institution_visit_id, institution_name, visit_date, visit_time_text, person_count_text, purpose, first_seen_at, notice_id"
    )
    .is("notified_at", null)
    .is("removed_at", null)
    .gt("institution_visit_id", 0) // 직접 등록은 알림 없음
    .order("institution_visit_id", { ascending: true })
    .limit(50);
  if (error) throw new Error(`${TABLE} 알림 대기 확인 실패: ${error.message}`);
  let sent = 0;
  let failed = 0;
  for (const r of (data ?? []) as Row[]) {
    const id = Number(r.institution_visit_id);
    const v = publicOf(id, r);
    const now = new Date().toISOString();
    // 방문일이 지난 신청 — 알림·공지 없이 표시만.
    if (v.visit_date && v.visit_date < today) {
      await supabaseAdmin.from(TABLE).update({ notified_at: now, notify_note: "past(방문일 지남 — 알림 생략)" }).eq("institution_visit_id", id);
      continue;
    }
    // 공지(한 번만 — notice_id 로 중복 방지). 실패해도 슬랙은 보냅니다.
    let noticeId = (r.notice_id as string | null) ?? null;
    let noticeErr: string | null = null;
    if (!noticeId) {
      try {
        noticeId = await createNotice(v);
        await supabaseAdmin.from(TABLE).update({ notice_id: noticeId }).eq("institution_visit_id", id);
      } catch (e) {
        noticeErr = e instanceof Error ? e.message : String(e);
      }
    }
    const res = await notifySlack(v);
    const note = `${res.note}${noticeErr ? ` · ${noticeErr}` : ""}`.slice(0, 500);
    if (res.ok) {
      sent++;
      await supabaseAdmin.from(TABLE).update({ notified_at: now, notify_note: note }).eq("institution_visit_id", id);
    } else {
      failed++;
      const firstSeen = Date.parse(String(r.first_seen_at ?? ""));
      const giveUp = Number.isFinite(firstSeen) && Date.now() - firstSeen > NOTIFY_GIVE_UP_DAYS * 86400000;
      await supabaseAdmin
        .from(TABLE)
        .update(giveUp ? { notified_at: now, notify_note: `포기 — ${note}`.slice(0, 500) } : { notify_note: note })
        .eq("institution_visit_id", id);
    }
  }
  return { sent, failed };
}

// --- 본체 -------------------------------------------------------------------
type Existing = Row & { institution_visit_id: number; removed_at: string | null; notice_id: string | null };

const AUTO_COLS = "persons_auto, purpose_category, org_type";

// ledger=false — 정리 칸 SQL 적용 전(칸 없음). 그때는 자동 칸을 쓰지 않습니다.
async function loadExisting(ids: number[]): Promise<{ map: Map<number, Existing>; ledger: boolean }> {
  const m = new Map<number, Existing>();
  let ledger = true;
  for (let i = 0; i < ids.length; i += 200) {
    const base = `institution_visit_id, ${FIELDS.join(", ")}, applicant_tel_enc, removed_at, notice_id`;
    let { data, error } = await supabaseAdmin
      .from(TABLE)
      .select(ledger ? `${base}, ${AUTO_COLS}` : base)
      .in("institution_visit_id", ids.slice(i, i + 200))
      .gt("institution_visit_id", 0);
    if (error?.code === "42703" && ledger) {
      ledger = false;
      ({ data, error } = await supabaseAdmin.from(TABLE).select(base).in("institution_visit_id", ids.slice(i, i + 200)).gt("institution_visit_id", 0));
    }
    if (error) throw new Error(`${TABLE} 읽기 실패(${error.code ?? "?"}): ${error.message}`);
    for (const r of (data ?? []) as unknown as Existing[]) m.set(Number(r.institution_visit_id), r);
  }
  if (ids.length === 0) ledger = await hasLedgerColumns();
  return { map: m, ledger };
}

async function hasLedgerColumns(): Promise<boolean> {
  const { error } = await supabaseAdmin.from(TABLE).select(AUTO_COLS).limit(1);
  return !error;
}

// 새 신청의 자동 칸.
function autoColumns(cols: Mapped["cols"]): Row {
  return {
    persons_auto: parsePersons(cols.person_count_text),
    purpose_category: guessPurposeCategory(cols.purpose, cols.institution_name),
    org_type: guessOrgType(cols.institution_name, cols.purpose),
  };
}

// 이미 있는 신청의 자동 칸 — 인원 글자가 바뀌었거나 비어 있으면 다시, 분류는 비어 있을 때만.
function autoPatchFor(ex: Existing, cols: Mapped["cols"]): Row {
  const p: Row = {};
  const persons = parsePersons(cols.person_count_text);
  const textChanged = !sameValue("person_count_text", ex.person_count_text, cols.person_count_text);
  if ((textChanged || ex.persons_auto == null) && (ex.persons_auto ?? null) !== persons) p.persons_auto = persons;
  if (ex.purpose_category == null) p.purpose_category = guessPurposeCategory(cols.purpose, cols.institution_name);
  if (ex.org_type == null) p.org_type = guessOrgType(cols.institution_name, cols.purpose);
  return p;
}

export async function syncInstitutions(trigger: ErpSyncTrigger, mode: InstitutionsMode = "auto"): Promise<ErpRunResult> {
  // 키가 아직 없으면(관장이 Vercel 에 넣기 전) 실패로 세지 않고 건너뜁니다 — 실행 기록도 남기지 않음.
  if (!(process.env.ERP_API_KEY_INSTITUTIONS ?? "").trim()) {
    return { api: API, ok: true, fetched: 0, upserted: 0, removed: 0, error: "ERP_API_KEY_INSTITUTIONS 미설정 — 건너뜀", range: null };
  }
  const bootstrap = !(await hadSuccessfulRun());
  const backfill = mode === "backfill";
  const full = !backfill && (mode === "full" || bootstrap || (mode === "auto" && trigger === "cron" && kstHour() === FULL_SYNC_KST_HOUR));
  const range = backfill ? null : full ? institutionFullRange() : incrementalRange();

  return withRun(API, trigger, range, async () => {
    const notes: string[] = [];
    let r: { data: Row[]; truncated: boolean };
    // 과거 전체 — 이 번호 이하의 새 신청은 지난 신청(알림 없음), 더 크면 정말 새 신청(알림 대기).
    const backfillMax = backfill ? await maxKnownId() : null;
    if (backfill) {
      // 기간을 둘 다 빼면 첫 신청부터 전부(신청번호 오름차순, page_size 500·next_cursor).
      r = await erpGetAll("institutions", {}, { maxPages: PAGE_LIMIT });
      notes.push("과거 전체 가져오기");
    } else if (full) {
      const fr = range!;
      r = await erpGetAll("institutions", { start_date: fr.start, end_date: fr.end }, { maxPages: PAGE_LIMIT });
    } else {
      r = await fetchAfter(range!, await maxKnownId());
    }
    if (r.truncated) notes.push("페이지 상한 도달");

    const byId = new Map<number, Mapped>();
    for (const x of r.data) {
      const m = mapRow(x);
      // 홈페이지 신청번호는 양수 — 0·음수(직접 등록 번호대)는 받지 않습니다.
      if (m && m.id > 0) byId.set(m.id, m);
    }
    const { map: existing, ledger } = await loadExisting([...byId.keys()]);
    const now = new Date().toISOString();
    let backfilled = 0;

    const inserts: Row[] = [];
    const seenOnly: number[] = [];
    let changed = 0;
    for (const m of byId.values()) {
      const ex = existing.get(m.id);
      if (!ex) {
        const past = backfill && !bootstrap && (backfillMax == null || m.id <= backfillMax);
        if (past) backfilled++;
        inserts.push({
          institution_visit_id: m.id,
          ...m.cols,
          ...telColumns(m),
          ...(ledger ? autoColumns(m.cols) : {}),
          raw: m.raw,
          first_seen_at: now,
          last_seen_at: now,
          synced_at: now,
          removed_at: null,
          // 첫 연동·과거 전체 가져오기는 저장만(이미 있던 과거·미래 신청에 알림·공지를 보내지 않음).
          notified_at: bootstrap || past ? now : null,
          notify_note: bootstrap ? "initial(첫 연동 — 알림 없음)" : past ? "backfill" : null,
        });
        continue;
      }
      // 평소 실행은 새 신청만 — 이미 가진 번호는 건너뜁니다(변경 반영은 7시 전체 실행·과거 전체 가져오기).
      if (!full && !backfill) continue;
      const fieldsChanged = FIELDS.some((c) => !sameValue(c, ex[c], m.cols[c]));
      const telChanged = !sameTel(ex.applicant_tel_enc, m.tel);
      const revived = ex.removed_at != null;
      const autoPatch = ledger ? autoPatchFor(ex, m.cols) : {};
      if (!fieldsChanged && !telChanged && !revived) {
        if (Object.keys(autoPatch).length) {
          const { error } = await supabaseAdmin
            .from(TABLE)
            .update({ ...autoPatch, last_seen_at: now, synced_at: now })
            .eq("institution_visit_id", m.id);
          if (error) throw new Error(`${TABLE} 자동 칸 채우기 실패(${error.code ?? "?"}): ${error.message}`);
        } else {
          seenOnly.push(m.id);
        }
        continue;
      }
      // 홈페이지 내용만 — 정리 칸(visit_status·persons_actual·메모 등)은 보내지 않습니다.
      const patch: Row = { ...m.cols, ...autoPatch, raw: m.raw, last_seen_at: now, synced_at: now, removed_at: null };
      if (telChanged) Object.assign(patch, telColumns(m));
      const { error } = await supabaseAdmin.from(TABLE).update(patch).eq("institution_visit_id", m.id);
      if (error) throw new Error(`${TABLE} 갱신 실패(${error.code ?? "?"}): ${error.message}`);
      changed++;
      // 홈페이지에서 내용이 바뀌었거나 다시 나타남 → 공지 갱신(내림 시각도 다시).
      if (ex.notice_id && (fieldsChanged || revived)) {
        try {
          await refreshNotice(ex.notice_id, publicOf(m.id, m.cols));
        } catch (e) {
          notes.push(e instanceof Error ? e.message : String(e));
        }
      }
    }

    for (let i = 0; i < inserts.length; i += 500) {
      const { error } = await supabaseAdmin.from(TABLE).insert(inserts.slice(i, i + 500));
      if (error) throw new Error(`${TABLE} 저장 실패(${error.code ?? "?"}): ${error.message}`);
    }
    for (let i = 0; i < seenOnly.length; i += 200) {
      const { error } = await supabaseAdmin
        .from(TABLE)
        .update({ last_seen_at: now, synced_at: now })
        .in("institution_visit_id", seenOnly.slice(i, i + 200));
      if (error) throw new Error(`${TABLE} 확인 시각 갱신 실패: ${error.message}`);
    }

    // 사라진 신청 — 전체 실행에서만, 응답이 다 왔을 때만(잘못 지우지 않게).
    let removed = 0;
    if (full && range && !r.truncated) {
      const gone: { id: number; notice: string | null }[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabaseAdmin
          .from(TABLE)
          .select("institution_visit_id, notice_id")
          .is("removed_at", null)
          .gt("institution_visit_id", 0) // 직접 등록은 삭제 표시 대상 아님
          .gte("visit_date", range.start)
          .lte("visit_date", range.end)
          .order("institution_visit_id", { ascending: true })
          .range(from, from + 999);
        if (error) throw new Error(`${TABLE} 사라진 건 확인 실패: ${error.message}`);
        for (const x of (data ?? []) as { institution_visit_id: number; notice_id: string | null }[])
          if (!byId.has(Number(x.institution_visit_id))) gone.push({ id: Number(x.institution_visit_id), notice: x.notice_id });
        if (!data || data.length < 1000) break;
      }
      for (let i = 0; i < gone.length; i += 200) {
        const { error } = await supabaseAdmin
          .from(TABLE)
          .update({ removed_at: now })
          .in("institution_visit_id", gone.slice(i, i + 200).map((g) => g.id))
          .gt("institution_visit_id", 0)
          .is("removed_at", null);
        if (error) throw new Error(`${TABLE} 사라진 건 표시 실패: ${error.message}`);
      }
      try {
        await takeDownNotices(gone.map((g) => g.notice).filter((x): x is string => !!x));
      } catch (e) {
        notes.push(e instanceof Error ? e.message : String(e));
      }
      removed = gone.length;
    } else if (full && r.truncated) {
      notes.push("사라진 건 처리 생략");
    }

    if (backfill) notes.push(`과거분 저장 ${backfilled}건(알림 없음)`);
    if (!ledger) notes.push("정리 칸 SQL 적용 전 — 자동 분류 생략");
    if (bootstrap) {
      notes.push(`첫 연동 — 알림 없이 저장 ${inserts.length}건`);
    } else {
      const p = await processPending();
      if (p.failed) notes.push(`슬랙 알림 실패 ${p.failed}건`);
    }

    return {
      fetched: r.data.length,
      upserted: inserts.length + changed,
      removed,
      note: notes.length ? notes.join(" / ").slice(0, 500) : undefined,
    };
  });
}
