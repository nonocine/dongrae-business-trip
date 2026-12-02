// =====================================================================
// 채용 알림(채용 채널, 실패 시 관장 DM) 검증 — 문구·마감 전 판정(순수) + 로그인 30분 제한·마감 전 요약(가짜 DB·가짜 슬랙).
//   실제 슬랙·DB 를 쓰지 않습니다.
//   실행: npm run test:recruitment-notify
// =====================================================================
import { mock } from "node:test";
import { pathToFileURL } from "node:url";
import path from "node:path";

const root = process.cwd();
const url = (p: string) => pathToFileURL(path.join(root, p)).href;

let passed = 0;
function assert(cond: unknown, message: string) {
  if (!cond) throw new Error(`FAIL: ${message}`);
  passed++;
}

// ---------------------------------------------------------------------
// 1) 순수 — 이름·문구·마감 전 판정
// ---------------------------------------------------------------------
const T = await import(url("lib/recruitmentNotifyText.ts"));
assert(T.notifyDisplayName(" 홍길동 ", "카카오닉") === "홍길동", "이름 우선");
assert(T.notifyDisplayName("", "카카오닉") === "카카오닉", "없으면 카카오 닉네임");
assert(T.notifyDisplayName(null, "") === "새 지원자", "둘 다 없으면 새 지원자");
const login = T.loginNotice({ title: "공고", name: "홍길동", firstVisit: true, state: "none", adminUrl: "https://x/hr/recruitment/a" });
assert(login.startsWith("🔑 [공고] 홍길동님 로그인 (처음 방문 · 상태: 지원서 없음)"), "로그인 문구(처음)");
assert(login.includes("<https://x/hr/recruitment/a|지원자 목록 보기>"), "지원자 목록 링크");
assert(
  T.loginNotice({ title: "공고", name: "a", firstVisit: false, state: "editing", adminUrl: "u" }).includes("(재방문 · 상태: 수정 중)"),
  "로그인 문구(재방문·수정 중)"
);
assert(
  T.draftStartNotice({ title: "공고", name: "a", drafts: 3, submitted: 2, adminUrl: "u" }).startsWith("✏️ [공고] a님 지원서 작성 시작 (작성 중 3명 · 제출 2명)"),
  "작성 시작 문구"
);
assert(T.submitNotice({ title: "공고", text: "a님 지원 완료", total: 5, adminUrl: "u" }).startsWith("📥 [공고] a님 지원 완료 (누적 5명)"), "제출 문구");
assert(
  T.deadlineEveNotice({ title: "공고", whenLabel: "내일", time: "15:00", submitted: 4, drafts: 2, adminUrl: "u" }).startsWith(
    "⏰ [공고] 내일 15:00 마감 · 제출 4명 · 작성 중(미제출) 2명"
  ),
  "마감 전 문구"
);
// KST 기준: 2026-12-15(화) 08:30 → 12-16 15:00 마감 = 내일
const tue = new Date("2026-12-14T23:30:00.000Z");
const end16 = "2026-12-16T06:00:00.000Z";
const t1 = T.deadlineEveTarget(end16, tue);
assert(t1 && t1.whenLabel === "내일" && t1.time === "15:00", "화요일 아침 → 수요일 마감 = 내일");
assert(T.deadlineEveTarget("2026-12-17T06:00:00.000Z", tue) === null, "모레 마감은 아직");
assert(T.deadlineEveTarget("2026-12-15T06:00:00.000Z", tue) === null, "오늘 마감은 대상 아님");
// 금요일 아침(2026-12-18 KST) → 월요일(12-21) 마감까지
const fri = new Date("2026-12-17T23:30:00.000Z");
const mon = T.deadlineEveTarget("2026-12-21T06:00:00.000Z", fri);
assert(mon && mon.whenLabel === "12/21(월)", "금요일엔 월요일 마감도 미리");
assert(T.deadlineEveTarget("2026-12-22T06:00:00.000Z", fri) === null, "금요일에도 화요일 마감은 아님");

// ---------------------------------------------------------------------
// 2) 가짜 DB·가짜 슬랙으로 로그인 알림 30분 제한 · 마감 전 요약
// ---------------------------------------------------------------------
type Row = Record<string, unknown>;
const db: Record<string, Row[]> = {
  recruitment_postings: [
    { id: "p1", slug: "t-open", title: "테스트 공고", status: "published", application_end: end16 },
    { id: "p2", slug: "t-later", title: "나중 공고", status: "published", application_end: "2026-12-30T06:00:00.000Z" },
  ],
  recruitment_applicants: [{ id: "A", kakao_id: "k-a" }],
  recruitment_applications: [
    { posting_id: "p1", applicant_id: "A", status: "submitted", name: "홍길동", edit_draft: null },
    { posting_id: "p1", applicant_id: "B", status: "draft", name: null, edit_draft: null },
    { posting_id: "p1", applicant_id: "C", status: "screening_passed", name: "x", edit_draft: null },
  ],
  recruitment_notify_log: [],
};
let clock = new Date("2026-12-15T01:00:00.000Z");
function query(table: string) {
  const f: ((r: Row) => boolean)[] = [];
  let insertRows: Row[] | null = null;
  const run = () => {
    const all = (db[table] ??= []);
    if (insertRows) {
      const rows = insertRows.map((r) => ({ created_at: clock.toISOString(), ...r }));
      all.push(...rows);
      return rows;
    }
    return all.filter((r) => f.every((x) => x(r)));
  };
  const q = {
    select: () => q,
    eq: (k: string, v: unknown) => (f.push((r) => r[k] === v), q),
    gt: (k: string, v: string) => (f.push((r) => String(r[k]) > v), q),
    gte: (k: string, v: string) => (f.push((r) => String(r[k]) >= v), q),
    limit: () => q,
    insert: (r: Row | Row[]) => ((insertRows = Array.isArray(r) ? r : [r]), q),
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    then: (res: (v: unknown) => void) => res({ data: run(), error: null }),
  };
  return q;
}
const dms: { to: string; text: string }[] = []; // 채널·DM 모두 여기(to = 채널 또는 사용자 ID)
let channelFail: string | null = null; // 채널 전송을 실패시키는 사유(테스트용)
mock.module(url("lib/supabaseAdmin.ts"), { namedExports: { supabaseAdmin: { from: (t: string) => query(t) } } });
mock.module(url("lib/slack.ts"), {
  namedExports: {
    sendSlackDMToUser: async (to: string, text: string) => {
      dms.push({ to, text });
      return { ok: true, reason: null };
    },
    sendSlackToChannel: async (to: string, text: string) => {
      if (channelFail) return { ok: false, reason: channelFail };
      dms.push({ to, text });
      return { ok: true, reason: null };
    },
  },
});
const N = await import(url("lib/recruitmentNotify.ts"));
const { DIRECTOR_SLACK_ID, RECRUIT_SLACK_CHANNEL_DEFAULT } = await import(url("lib/slackIds.ts"));
delete process.env.RECRUIT_SLACK_CHANNEL;

assert((await N.notifyRecruitmentLogin({ slug: "t-open", kakaoId: "k-a", nickname: "닉", now: clock })) === "sent", "첫 로그인 → 알림");
assert(dms.length === 1 && dms[0].to === RECRUIT_SLACK_CHANNEL_DEFAULT && RECRUIT_SLACK_CHANNEL_DEFAULT === "C0BP0UJTUGL", "채용 채널(기본 C0BP0UJTUGL)로");
assert(dms[0].text.includes("홍길동님 로그인 (재방문 · 상태: 제출 완료)"), "지원서 이름·상태 반영");
assert(!JSON.stringify(db.recruitment_notify_log).includes("k-a"), "기록에 카카오 ID 원문 없음(해시)");

clock = new Date(clock.getTime() + 10 * 60 * 1000);
assert((await N.notifyRecruitmentLogin({ slug: "t-open", kakaoId: "k-a", nickname: "닉", now: clock })) === "skipped", "30분 안 재로그인 → 건너뜀");
assert(dms.length === 1, "DM 추가 없음");

clock = new Date(clock.getTime() + 25 * 60 * 1000);
assert((await N.notifyRecruitmentLogin({ slug: "t-open", kakaoId: "k-a", nickname: "닉", now: clock })) === "sent", "30분 지나면 다시 알림");

assert((await N.notifyRecruitmentLogin({ slug: "t-open", kakaoId: "k-new", nickname: "카카오닉", now: clock })) === "sent", "새 사람");
assert(dms.at(-1)!.text.includes("카카오닉님 로그인 (처음 방문 · 상태: 지원서 없음)"), "처음 방문 · 닉네임");
assert((await N.notifyRecruitmentLogin({ slug: "none", kakaoId: "k-a", nickname: "", now: clock })) === "skipped", "없는 공고 → 건너뜀");

// 환경변수로 채널 바꾸기
process.env.RECRUIT_SLACK_CHANNEL = "C_TEST";
clock = new Date(clock.getTime() + 31 * 60 * 1000);
await N.notifyRecruitmentLogin({ slug: "t-open", kakaoId: "k-a", nickname: "닉", now: clock });
assert(dms.at(-1)!.to === "C_TEST", "RECRUIT_SLACK_CHANNEL 이 있으면 그 채널");
delete process.env.RECRUIT_SLACK_CHANNEL;
// 채널 전송 실패 → 관장 DM 으로 대신 + 사유
channelFail = "봇이 채널에 없음(not_in_channel)";
clock = new Date(clock.getTime() + 31 * 60 * 1000);
assert((await N.notifyRecruitmentLogin({ slug: "t-open", kakaoId: "k-a", nickname: "닉", now: clock })) === "sent", "채널 실패해도 DM 으로 전달");
assert(dms.at(-1)!.to === DIRECTOR_SLACK_ID && dms.at(-1)!.text.endsWith("(채널 전송 실패: 봇이 채널에 없음(not_in_channel))"), "관장 DM + 실패 사유");
channelFail = null;

const eve = await N.runRecruitmentDeadlineEve({ now: tue });
assert(eve.texts.length === 1 && eve.sent === 1, "마감 전 요약 1건(내일 마감 공고만)");
assert(eve.texts[0].includes("[테스트 공고] 내일 15:00 마감 · 제출 2명 · 작성 중(미제출) 1명"), "제출·작성 중 인원");
const before = dms.length;
const dry = await N.runRecruitmentDeadlineEve({ now: tue, dryRun: true });
assert(dry.texts.length === 1 && dms.length === before, "dry 면 보내지 않음");

console.log(`✓ recruitment-notify: ${passed}개 확인 통과`);
