// =====================================================================
// 채용 지원자 "액션" 검증 — 실제 서버 액션(app/recruitment/[slug]/apply/actions.ts)을
//   그대로 부르고, DB·Storage·쿠키만 메모리 가짜로 바꿔 확인합니다(운영 DB 를 건드리지 않음).
//
//   증명하려는 것
//   (2026-10 Storage 공개 정책 제거 대비, 업로드가 service_role 로 바뀜)
//     · 지원자 B 의 세션으로 A 의 applicant_id 를 보내도 A 폴더에 쓰지 못한다
//     · 업로드 경로는 항상 "세션 지원자" 폴더 — 폼 값으로 바꿀 수 없다
//     · A 의 사진·서류를 B 가 지우거나 서명 URL 로 열 수 없다(직원 서류·직인도)
//     · 로그인 없음·임시저장 전·제출 완료 후·기간 밖은 업로드 거부
//     · 위장 파일(MIME 과 내용 불일치)·서류 key 경로 조작 거부
//   (2026-12 지원서 공고별 분리 · 이전 지원서 불러오기 · 제출 후 수정)
//     · 다른 공고에 임시저장해도 이전 공고 지원서는 바뀌지 않는다
//     · [이전 지원서 불러오기](2026-12 긴급 수정) — 제출된 적 있는 이전 지원서만 원본, 빈 칸만 채움,
//       파일 삭제 없음, 불러오기 직전 스냅샷 → [되돌리기], 자동 저장 작성 이력 최근 10개
//     · 2026-12 정책: 제출 후 지원자 수정 불가 — 수정 시작·업로드·임시저장·재제출 모두 거부,
//       예전 edit_draft 는 그대로 두고 지원자에게는 마지막 제출본만
//     · 관리자가 작성 중으로 되돌린 뒤: 보관본 파일은 지우지 않고 새 파일 -r{n}, 처음 제출 시각 유지
//
//   실행: npm run test:applicant-upload-actions
//     (node --experimental-test-module-mocks — 모듈 교체에 필요)
// =====================================================================

import { mock } from "node:test";
import { pathToFileURL } from "node:url";
import path from "node:path";

process.env.SESSION_SECRET ||= "test-secret-for-applicant-upload";

const root = process.cwd();
const url = (p: string) => pathToFileURL(path.join(root, p)).href;

let passed = 0;
function assert(cond: unknown, message: string) {
  if (!cond) throw new Error(`FAIL: ${message}`);
  passed++;
}

// ---------------------------------------------------------------------
// 메모리 가짜 DB/Storage
// ---------------------------------------------------------------------
const POSTING = { id: "11111111-1111-1111-1111-111111111111", slug: "test-open" };
const CLOSED = { id: "22222222-2222-2222-2222-222222222222", slug: "test-closed" };
const OLD = { id: "33333333-3333-3333-3333-333333333333", slug: "test-old" };
const A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const KAKAO_A = "kakao-a";
const KAKAO_B = "kakao-b";
const KAKAO_C = "kakao-c";

type Row = Record<string, unknown>;
const now = Date.now();
const docsDef = [
  { key: "resume", label: "이력서", required: true },
  { key: "cert", label: "자격증", required: false },
];
const aOldPhoto = `recruitment/${OLD.id}/${A}/photo.jpg`;
const aOldResume = `recruitment/${OLD.id}/${A}/resume.pdf`;
const cResume = `recruitment/${POSTING.id}/${C}/resume.pdf`;

const db: Record<string, Row[]> = {
  recruitment_postings: [
    {
      id: POSTING.id,
      slug: POSTING.slug,
      status: "published",
      title: "테스트",
      field: "청소년지도사",
      application_start: new Date(now - 86400000).toISOString(),
      application_end: new Date(now + 86400000).toISOString(),
      required_documents: docsDef,
    },
    {
      id: CLOSED.id,
      slug: CLOSED.slug,
      status: "published",
      title: "마감",
      field: "x",
      application_start: new Date(now - 10 * 86400000).toISOString(),
      application_end: new Date(now - 86400000).toISOString(),
      required_documents: [{ key: "resume", label: "이력서", required: true }],
    },
    {
      id: OLD.id,
      slug: OLD.slug,
      status: "archived",
      title: "이전 공고",
      field: "x",
      application_start: new Date(now - 90 * 86400000).toISOString(),
      application_end: new Date(now - 60 * 86400000).toISOString(),
      required_documents: docsDef,
    },
  ],
  // 카카오 계정 행 — 2026-12 부터 '같은 사람' 확인 + 접수번호만.
  recruitment_applicants: [
    { id: A, kakao_id: KAKAO_A, applicant_number: "A-1" },
    { id: B, kakao_id: KAKAO_B, applicant_number: "A-2" },
    { id: C, kakao_id: KAKAO_C, applicant_number: "A-3" },
  ],
  recruitment_applications: [
    {
      id: "app-a",
      posting_id: POSTING.id,
      applicant_id: A,
      status: "draft",
      name: "A 작성중",
      photo_url: `recruitment/${POSTING.id}/${A}/photo.jpg`,
      documents: { resume: `recruitment/${POSTING.id}/${A}/resume.pdf` },
    },
    { id: "app-b", posting_id: POSTING.id, applicant_id: B, status: "draft", photo_url: null, documents: {} },
    // C 는 이미 제출 완료(아직 수정하기 전).
    {
      id: "app-c",
      posting_id: POSTING.id,
      applicant_id: C,
      status: "submitted",
      name: "C 제출본",
      email: "c@example.com",
      revision_count: 0,
      submitted_at: new Date(now - 3600000).toISOString(),
      photo_url: null,
      documents: { resume: cResume },
    },
    // A 가 예전 공고에 낸 지원서(불러오기 원본).
    {
      id: "app-a-old",
      posting_id: OLD.id,
      applicant_id: A,
      status: "final_rejected",
      name: "A 예전",
      motivation: "예전 동기",
      agreed_privacy: true,
      consent_signature: "A",
      submitted_at: new Date(now - 70 * 86400000).toISOString(),
      photo_url: aOldPhoto,
      documents: { resume: aOldResume, other_key: `recruitment/${OLD.id}/${A}/other_key.pdf` },
    },
  ],
  recruitment_application_versions: [],
  recruitment_application_snapshots: [],
  recruitment_status_logs: [],
};

const storage = new Map<string, number>(); // path → size
storage.set(`recruitment/${POSTING.id}/${A}/photo.jpg`, 10);
storage.set(`recruitment/${POSTING.id}/${A}/resume.pdf`, 10);
storage.set(aOldPhoto, 11);
storage.set(aOldResume, 11);
storage.set(cResume, 12);
storage.set("org/center_seal.png", 10);
const uploads: string[] = [];
const removed: string[] = [];
const signed: string[] = [];
const signedMeta: { path: string; seconds?: number; download?: string }[] = [];
const copies: [string, string][] = [];

let seq = 0;
// 작성 이력 스냅샷 저장을 일부러 실패시키는 스위치(되돌리기 안전장치 검증용).
let failSnapshots = false;
function query(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  type Op =
    | { kind: "select" }
    | { kind: "update"; patch: Row }
    | { kind: "insert"; rows: Row[] }
    | { kind: "upsert"; rows: Row[]; onConflict: string }
    | { kind: "delete" };
  let op: Op = { kind: "select" };
  let head = false;
  const exec = (): Row[] => {
    const all = (db[table] ??= []);
    if (op.kind === "insert") {
      if (table === "recruitment_application_snapshots" && failSnapshots) throw new Error("snapshot insert failed");
      const rows: Row[] = op.rows.map((r) => ({ id: r.id ?? `${table}-${++seq}`, ...structuredClone(r) }));
      if (table === "recruitment_application_versions") {
        for (const r of rows)
          if (all.some((x) => x.application_id === r.application_id && x.version === r.version))
            throw new Error("duplicate key value violates unique constraint");
      }
      all.push(...rows);
      return rows;
    }
    if (op.kind === "upsert") {
      const keys = op.onConflict.split(",");
      const out: Row[] = [];
      for (const r of op.rows) {
        const ex = all.find((x) => keys.every((k) => x[k] === r[k]));
        if (ex) {
          Object.assign(ex, structuredClone(r));
          out.push(ex);
        } else {
          const nr: Row = { id: `${table}-${++seq}`, ...structuredClone(r) };
          all.push(nr);
          out.push(nr);
        }
      }
      return out;
    }
    const matched = all.filter((r) => filters.every((f) => f(r)));
    if (op.kind === "update") {
      const patch = op.patch;
      matched.forEach((r) => Object.assign(r, structuredClone(patch)));
      return matched;
    }
    if (op.kind === "delete") {
      db[table] = all.filter((r) => !matched.includes(r));
      return matched;
    }
    return matched;
  };
  const run = () => {
    try {
      return { data: exec(), error: null as null | { message: string } };
    } catch (e) {
      return { data: null, error: { message: (e as Error).message } };
    }
  };
  const q = {
    select: (_c?: string, o?: { head?: boolean }) => {
      if (o?.head) head = true;
      return q;
    },
    eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
    neq: (k: string, v: unknown) => (filters.push((r) => r[k] !== v), q),
    is: (k: string, v: unknown) => (filters.push((r) => (r[k] ?? null) === v), q),
    in: (k: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[k])), q),
    order: () => q,
    limit: () => q,
    update: (p: Row) => ((op = { kind: "update", patch: p }), q),
    insert: (rows: Row | Row[]) => ((op = { kind: "insert", rows: Array.isArray(rows) ? rows : [rows] }), q),
    upsert: (rows: Row | Row[], o?: { onConflict?: string }) => (
      (op = { kind: "upsert", rows: Array.isArray(rows) ? rows : [rows], onConflict: o?.onConflict ?? "id" }), q
    ),
    delete: () => ((op = { kind: "delete" }), q),
    maybeSingle: async () => {
      const r = run();
      return r.error ? r : { data: r.data?.[0] ?? null, error: null };
    },
    single: async () => {
      const r = run();
      return r.error ? r : { data: r.data?.[0] ?? null, error: null };
    },
    then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) => {
      const r = run();
      return Promise.resolve(
        head ? { data: null, error: r.error, count: r.data?.length ?? 0 } : r
      ).then(resolve, reject);
    },
  };
  return q;
}

const fakeClient = {
  from: (t: string) => query(t),
  storage: {
    from: () => ({
      upload: async (p: string, data: Uint8Array) => {
        uploads.push(p);
        storage.set(p, data.byteLength);
        return { error: null };
      },
      remove: async (ps: string[]) => {
        removed.push(...ps);
        ps.forEach((p) => storage.delete(p));
        return { error: null };
      },
      copy: async (from: string, to: string) => {
        if (!storage.has(from)) return { error: { message: "not found" } };
        if (storage.has(to)) return { error: { message: "exists" } };
        copies.push([from, to]);
        storage.set(to, storage.get(from)!);
        return { error: null };
      },
      createSignedUrl: async (p: string, seconds?: number, opts?: { download?: string }) => {
        signed.push(p);
        signedMeta.push({ path: p, seconds, download: opts?.download });
        return { data: { signedUrl: `signed://${p}` }, error: null };
      },
    }),
  },
};

// 카카오 세션 — 테스트마다 바꿉니다.
let cookieJar: Record<string, string> = {};
const { signPayload } = await import(url("lib/signedCookie.ts"));
function loginAs(kakaoId: string | null) {
  cookieJar = kakaoId ? { kakao_id: signPayload({ kakaoId }) } : {};
}

mock.module("next/headers", {
  namedExports: {
    cookies: async () => ({
      get: (k: string) => (k in cookieJar ? { value: cookieJar[k] } : undefined),
      delete: (k: string) => {
        delete cookieJar[k];
      },
      set: () => {},
    }),
  },
});
mock.module("next/cache", { namedExports: { revalidatePath: () => {} } });
mock.module(url("lib/supabaseAdmin.ts"), { namedExports: { supabaseAdmin: fakeClient } });
mock.module(url("lib/supabase.ts"), {
  namedExports: {
    supabase: fakeClient,
    HR_DOCUMENTS_BUCKET: "hr-documents",
    signHrDocument: async (p: string | null) => (p ? (await fakeClient.storage.from().createSignedUrl(p)).data.signedUrl : null),
    removeHrDocuments: async (ps: string[]) => {
      await fakeClient.storage.from().remove(ps);
    },
    parseEducationInput: () => [],
    parseLicenseInput: () => [],
    parseCareerInput: () => [],
    parseAwardInput: () => [],
    parseTrainingInput: () => [],
  },
});
mock.module(url("lib/slack.ts"), {
  namedExports: { sendSlack: async () => {}, siteBaseUrl: () => "", slackLink: () => "" },
});
// 채용 문자 — 실제 발송 없이 기록만(운영 문자 금지).
const smsSent: { to: string; text: string; template: string; applicationId: string | null }[] = [];
mock.module(url("lib/recruitmentSmsServer.ts"), {
  namedExports: {
    RECRUITMENT_SMS_LOG_TABLE: "recruitment_sms_logs",
    sendRecruitmentSms: async (i: { to: string; text: string; template: string; applicationId: string | null }) => {
      smsSent.push({ to: i.to, text: i.text, template: i.template, applicationId: i.applicationId });
      return { ok: true };
    },
  },
});
// 채용 알림(관장 DM) — 실제 슬랙 없이 문구만 기록.
const directorDms: string[] = [];
mock.module(url("lib/recruitmentNotify.ts"), {
  namedExports: {
    notifyRecruitment: async (text: string) => {
      directorDms.push(text);
      return true;
    },
    postingApplicationCounts: async () => ({ drafts: 1, submitted: 2 }),
    recruitmentAdminUrl: (slug: string) => `https://x/hr/recruitment/${slug}`,
  },
});
mock.module(url("lib/mailer.ts"), {
  namedExports: { sendPlainMail: async () => {}, isMailerConfigured: () => false },
});

const actions = await import(url("app/recruitment/[slug]/apply/actions.ts"));

const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const HTML = new TextEncoder().encode("<html><script>alert(1)</script></html>");

function form(fields: Record<string, string>, file?: { field: string; bytes: Uint8Array; type: string; name: string }) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  if (file) fd.set(file.field, new File([file.bytes as unknown as BlobPart], file.name, { type: file.type }));
  return fd;
}
const appRow = (id: string) => db.recruitment_applications.find((r) => r.id === id)!;

const aPhoto = `recruitment/${POSTING.id}/${A}/photo.jpg`;
const aResume = `recruitment/${POSTING.id}/${A}/resume.pdf`;
const inFolder = (p: string, who: string, postingId = POSTING.id) =>
  p.startsWith(`recruitment/${postingId}/${who}/`);

// ---------------------------------------------------------------------
// 1. B 로그인 + A 의 applicant_id → 거부, A 폴더에 아무것도 안 써짐
// ---------------------------------------------------------------------
loginAs(KAKAO_B);
{
  const r = await actions.uploadApplicantPhoto(
    form({ slug: POSTING.slug, applicant_id: A }, { field: "photo", bytes: JPG, type: "image/jpeg", name: "x.jpg" })
  );
  assert(!r.ok, "B 가 A 의 id 로 사진 업로드 → 거부");
  const r2 = await actions.uploadApplicantDocument(
    form({ slug: POSTING.slug, applicant_id: A, doc_key: "resume" }, { field: "file", bytes: PDF, type: "application/pdf", name: "x.pdf" })
  );
  assert(!r2.ok, "B 가 A 의 id 로 서류 업로드 → 거부");
  assert(uploads.every((p) => !inFolder(p, A)), "A 폴더에 업로드 0건");
  assert(storage.get(aPhoto) === 10 && storage.get(aResume) === 10, "A 의 기존 파일 그대로(덮어쓰기 없음)");

  // B 가 A 의 파일을 지우려는 시도.
  const d1 = await actions.deleteApplicantPhoto(POSTING.slug, A);
  const d2 = await actions.deleteApplicantDocument(POSTING.slug, A, "resume");
  assert(!d1.ok && !d2.ok, "B 가 A 의 사진·서류 삭제 → 거부");
  assert(!removed.some((p) => inFolder(p, A)), "A 파일 삭제 0건");
  const aRow = appRow("app-a");
  assert(aRow.photo_url === aPhoto && (aRow.documents as Row).resume === aResume, "A 의 DB 기록 그대로");

  // B 가 A 의 파일·직원 서류·직인 서명 URL 요청.
  for (const p of [aPhoto, aResume, aOldPhoto, "org/center_seal.png", "stamps/employee/x.png", `recruitment/${POSTING.id}/${B}/../${A}/photo.jpg`]) {
    const u = await actions.signApplicantStoragePath(p);
    assert(u === null, `B 가 서명 URL 요청 → null: ${p}`);
  }
  assert(signed.length === 0, "서명 URL 발급 0건");
}

// ---------------------------------------------------------------------
// 2. B 본인 업로드 — 경로는 B 폴더, 폼 값으로 바꿀 수 없음
// ---------------------------------------------------------------------
{
  const r = await actions.uploadApplicantPhoto(
    form({ slug: POSTING.slug, applicant_id: B }, { field: "photo", bytes: JPG, type: "image/jpeg", name: "../../a.jpg" })
  );
  assert(r.ok, "B 본인 사진 업로드 성공");
  assert(uploads.at(-1) === `recruitment/${POSTING.id}/${B}/photo.jpg`, "경로 = B 폴더/photo.jpg (파일명 무시)");
  assert(appRow("app-b").photo_url === `recruitment/${POSTING.id}/${B}/photo.jpg`, "사진 경로는 이 공고 지원서 행에 기록");

  // applicant_id 를 비워도 세션 기준으로 B 폴더.
  const r2 = await actions.uploadApplicantDocument(
    form({ slug: POSTING.slug, doc_key: "resume" }, { field: "file", bytes: PDF, type: "application/pdf", name: "r.pdf" })
  );
  assert(r2.ok && uploads.at(-1) === `recruitment/${POSTING.id}/${B}/resume.pdf`, "applicant_id 없이도 B 폴더");

  // 서류 key 경로 조작·공고에 없는 key.
  for (const key of [`../${A}/resume`, "../../org/center_seal", "cert/../../x", "not_in_posting"]) {
    const bad = await actions.uploadApplicantDocument(
      form({ slug: POSTING.slug, applicant_id: B, doc_key: key }, { field: "file", bytes: PDF, type: "application/pdf", name: "r.pdf" })
    );
    assert(!bad.ok, `서류 key 거부: ${key}`);
  }
  assert(uploads.every((p) => !inFolder(p, A) && p !== "org/center_seal.png"), "A 폴더·직인 경로에 업로드 0건");

  // 위장 파일.
  const fake = await actions.uploadApplicantPhoto(
    form({ slug: POSTING.slug, applicant_id: B }, { field: "photo", bytes: HTML, type: "image/jpeg", name: "x.jpg" })
  );
  assert(!fake.ok, "JPG 로 위장한 HTML 거부");

  // B 는 자기 파일 서명 가능.
  const u = await actions.signApplicantStoragePath(`recruitment/${POSTING.id}/${B}/photo.jpg`);
  assert(u === `signed://recruitment/${POSTING.id}/${B}/photo.jpg`, "B 본인 사진 서명 URL 발급");
}

// ---------------------------------------------------------------------
// 3. 로그인 없음 / 제출 완료(수정하기 전) / 기간 밖 / 임시저장 전
// ---------------------------------------------------------------------
{
  const before = uploads.length;
  loginAs(null);
  const r1 = await actions.uploadApplicantPhoto(
    form({ slug: POSTING.slug, applicant_id: A }, { field: "photo", bytes: JPG, type: "image/jpeg", name: "x.jpg" })
  );
  assert(!r1.ok, "로그인 없이 업로드 거부");
  assert((await actions.signApplicantStoragePath(aPhoto)) === null, "로그인 없이 서명 URL 거부");

  loginAs(KAKAO_C); // 제출 완료, 아직 [수정하기] 안 누름
  const r2 = await actions.uploadApplicantPhoto(
    form({ slug: POSTING.slug }, { field: "photo", bytes: JPG, type: "image/jpeg", name: "x.jpg" })
  );
  assert(!r2.ok, "제출 완료된 지원서(수정하기 전) 업로드 거부");

  loginAs(KAKAO_A); // 마감 공고
  const r3 = await actions.uploadApplicantPhoto(
    form({ slug: CLOSED.slug }, { field: "photo", bytes: JPG, type: "image/jpeg", name: "x.jpg" })
  );
  assert(!r3.ok, "접수 기간 밖 업로드 거부");

  loginAs("kakao-new"); // 지원자 행 없음(임시저장 전)
  const r4 = await actions.uploadApplicantPhoto(
    form({ slug: POSTING.slug, applicant_id: A }, { field: "photo", bytes: JPG, type: "image/jpeg", name: "x.jpg" })
  );
  assert(!r4.ok, "임시저장 전(지원자 행 없음) + 남의 id → 거부");
  assert(uploads.length === before, "위 4건 모두 업로드 0건");
}

// ---------------------------------------------------------------------
// 4. A 본인 교체 — 옛 파일은 이 공고·A 폴더 것만 정리
// ---------------------------------------------------------------------
{
  loginAs(KAKAO_A);
  const r = await actions.uploadApplicantDocument(
    form({ slug: POSTING.slug, applicant_id: A, doc_key: "resume" }, { field: "file", bytes: JPG, type: "image/jpeg", name: "r.jpg" })
  );
  assert(r.ok, "A 본인 서류 교체(pdf→jpg) 성공");
  assert(removed.includes(aResume), "A 의 옛 resume.pdf 정리");
  assert(removed.every((p) => inFolder(p, A) || inFolder(p, B)), "정리된 파일은 모두 이 공고 본인 폴더");
  assert(storage.has(aOldResume) && storage.has(aOldPhoto), "예전 공고 파일은 그대로");
}

// ---------------------------------------------------------------------
// 5. 공고별 분리 — 이 공고 임시저장이 예전 공고 지원서를 바꾸지 않음
// ---------------------------------------------------------------------
{
  loginAs(KAKAO_A);
  const before = structuredClone(appRow("app-a-old"));
  const r = await actions.saveApplicationDraft(
    POSTING.slug,
    form({ name: "A 새이름", motivation: "새 동기", email: "a@example.com" })
  );
  assert(r.ok, "A 이 공고 임시저장 성공");
  assert(!directorDms.some((t) => t.startsWith("✏️")), "이미 있던 지원서 저장 → 작성 시작 알림 없음");
  assert(appRow("app-a").name === "A 새이름" && appRow("app-a").motivation === "새 동기", "이 공고 지원서에 저장");
  assert(JSON.stringify(appRow("app-a-old")) === JSON.stringify(before), "예전 공고 지원서는 그대로");
  assert(
    Object.keys(db.recruitment_applicants.find((p) => p.id === A)!).sort().join() === "applicant_number,id,kakao_id",
    "카카오 계정 행에는 지원서 내용을 쓰지 않음"
  );
}

// ---------------------------------------------------------------------
// 6. 이전 지원서 불러오기 — 2026-12 긴급 수정: 빈 칸만 채우기 · 파일 삭제 없음 · 되돌리기
// ---------------------------------------------------------------------
{
  loginAs(KAKAO_A);
  const removedBefore = removed.length;
  const snapCount = (kind: string, appId = "app-a") =>
    (db.recruitment_application_snapshots ?? []).filter((r) => r.application_id === appId && r.kind === kind).length;

  // 6-1) 지금 내용이 있는 상태 — 이전 지원서에만 있는 칸이 없으면 값·파일이 하나도 안 바뀜.
  {
    const cur0 = structuredClone(appRow("app-a"));
    assert(cur0.name === "A 새이름" && !!cur0.photo_url && !!(cur0.documents as Row).resume, "전제: A 작성 중 지원서에 이름·사진·이력서");
    const copiesBefore = copies.length;
    const r = await actions.loadPreviousApplication(POSTING.slug);
    assert(r.ok && r.filled === 0, `채울 빈 칸 없음 → 0개: ${JSON.stringify(r)}`);
    assert(JSON.stringify(appRow("app-a")) === JSON.stringify(cur0), "지금 지원서 값 하나도 안 바뀜");
    assert(removed.length === removedBefore, "파일 삭제 0건");
    assert(copies.length === copiesBefore, "파일 복사 0건(사진·이력서 칸이 이미 있음)");
    assert(snapCount("before_load_previous") === 0, "바꾼 게 없으면 스냅샷도 안 남김");
  }

  // 6-2) 일부 칸이 빈 상태 — 빈 칸만 채움, 값 있는 칸·목록·동의는 그대로, 파일은 새 이름으로 복사.
  const prevRow = appRow("app-a-old");
  prevRow.phone = "01099998888";
  prevRow.education = [{ school: "예전 대학" }];
  prevRow.career = [{ org: "예전 기관" }];
  const prevSnap = structuredClone(prevRow);
  const cur = appRow("app-a");
  const keptPhotoFile = String(cur.photo_url);
  const keptResume = String((cur.documents as Row).resume);
  cur.motivation = "   "; // 공백만 = 빈 칸
  cur.phone = null;
  cur.education = [{ school: "지금 대학" }]; // 값 있는 목록 → 그대로
  cur.career = [];
  cur.photo_url = null; // 사진 칸만 비움(파일은 저장소에 그대로 있음)
  cur.agreed_privacy = true; // 동의는 손대지 않아야 함
  cur.consent_signature = "지금 서명";
  const beforeFill = structuredClone(cur);
  const copiesBefore = copies.length;

  const r = await actions.loadPreviousApplication(POSTING.slug);
  assert(r.ok && r.filled > 0 && !!r.snapshotId, `불러오기 성공: ${JSON.stringify(r)}`);
  const after = appRow("app-a");
  assert(after.name === "A 새이름", "이름(값 있음) 그대로 — 이전 'A 예전'으로 안 바뀜");
  assert(after.motivation === "예전 동기", "빈 지원 동기(공백만) → 이전 값");
  assert(after.phone === "01099998888", "빈 휴대폰 → 이전 값");
  assert(JSON.stringify(after.education) === JSON.stringify([{ school: "지금 대학" }]), "값 있는 학력 목록 그대로");
  assert(JSON.stringify(after.career) === JSON.stringify([{ org: "예전 기관" }]), "빈 경력 목록 → 이전 목록");
  assert(after.agreed_privacy === true && after.consent_signature === "지금 서명", "동의·서명 손대지 않음");
  assert((after.documents as Row).resume === keptResume, "이력서(값 있음) 그대로");
  assert(!("other_key" in (after.documents as Row)), "이 공고에 없는 서류 항목은 복사 안 함");
  const newPhoto = String(after.photo_url);
  assert(
    inFolder(newPhoto, A) && newPhoto !== keptPhotoFile && /\/photo-p[0-9a-z]+\.jpg$/.test(newPhoto),
    `빈 사진 칸 → 이 공고 폴더 새 이름으로 복사: ${newPhoto}`
  );
  assert(copies.length === copiesBefore + 1 && copies.at(-1)![0] === aOldPhoto, "복사 1건(사진)");
  assert(removed.length === removedBefore, "불러오기 중 파일 삭제 0건");
  assert(storage.has(keptPhotoFile) && storage.has(keptResume), "이 공고의 기존 파일 그대로");
  assert(JSON.stringify(appRow("app-a-old")) === JSON.stringify(prevSnap) && storage.has(aOldResume) && storage.has(aOldPhoto), "원본 지원서·파일 그대로");
  assert(
    r.ok && r.filledFields.join() === "phone,motivation,career" && r.filled === 4,
    `채운 칸 = 글 3 + 파일 1: ${r.ok && r.filledFields.join()} / ${r.ok && r.filled}`
  );
  assert(snapCount("before_load_previous") === 1, "불러오기 직전 스냅샷 1건");

  // 6-3) 되돌리기 — 스냅샷으로 복구, 파일은 지우지 않음, 복구 직전 내용도 이력에.
  const u = await actions.undoLoadPreviousApplication(POSTING.slug, r.ok ? r.snapshotId! : "");
  assert(u.ok, "되돌리기 성공");
  const undone = appRow("app-a");
  for (const k of ["name", "motivation", "phone", "education", "career", "photo_url", "documents", "agreed_privacy", "consent_signature"]) {
    assert(JSON.stringify(undone[k] ?? null) === JSON.stringify(beforeFill[k] ?? null), `되돌리기 → ${k} 불러오기 전 값`);
  }
  assert(removed.length === removedBefore && storage.has(newPhoto), "되돌려도 파일 삭제 없음(복사된 사진 남음)");
  assert(snapCount("before_restore") === 1, "되돌리기 직전 내용도 스냅샷");
  // 남의 스냅샷 id · 엉뚱한 id 로는 못 되돌림.
  assert(!(await actions.undoLoadPreviousApplication(POSTING.slug, "nope")).ok, "없는 스냅샷 → 거부");
  loginAs(KAKAO_B);
  assert(!(await actions.undoLoadPreviousApplication(POSTING.slug, r.ok ? r.snapshotId! : "")).ok, "B 가 A 의 스냅샷으로 되돌리기 → 거부");

  // 6-4) 스냅샷을 못 남기면 아무것도 바꾸지 않음.
  loginAs(KAKAO_A);
  appRow("app-a").phone = null;
  const beforeFail = structuredClone(appRow("app-a"));
  failSnapshots = true;
  const rf = await actions.loadPreviousApplication(POSTING.slug);
  failSnapshots = false;
  assert(!rf.ok, "스냅샷 저장 실패 → 불러오기 거부");
  assert(JSON.stringify(appRow("app-a")) === JSON.stringify(beforeFail), "스냅샷 실패 시 지원서 그대로");

  // 6-5) 작성 중(draft)만 있던 이전 공고는 원본이 안 됨 — 버튼도 숨김(hasPrevious false).
  db.recruitment_applications.push({
    id: "app-b-old-draft",
    posting_id: OLD.id,
    applicant_id: B,
    status: "draft",
    name: "B 이름만",
    motivation: "B 예전 작성 중",
    photo_url: null,
    documents: {},
  });
  loginAs(KAKAO_B);
  const bDraftBefore = structuredClone(appRow("app-b"));
  const rb = await actions.loadPreviousApplication(POSTING.slug);
  assert(!rb.ok, "draft 만 있는 이전 공고 → 불러오기 거부");
  assert(JSON.stringify(appRow("app-b")) === JSON.stringify(bDraftBefore), "B 지원서 그대로");
  const bDraft = await actions.getApplicationDraft(POSTING.slug);
  assert(bDraft && bDraft.hasPrevious === false && bDraft.previous === null, "draft 만 있으면 버튼 숨김");
  loginAs(KAKAO_A);
  const aDraft = await actions.getApplicationDraft(POSTING.slug);
  assert(aDraft?.hasPrevious && aDraft.previous?.postingTitle === "이전 공고", "제출한 이전 지원서 → 확인창에 공고 제목");
  // 이미 제출한 공고에는 불러오기 거부.
  loginAs(KAKAO_C);
  assert(!(await actions.loadPreviousApplication(POSTING.slug)).ok, "제출한 지원서에는 불러오기 거부");
}

// ---------------------------------------------------------------------
// 6b. 자동 저장 작성 이력 — 같은 내용이면 건너뜀, 최근 10개만
// ---------------------------------------------------------------------
{
  loginAs(KAKAO_A);
  const autos = () =>
    (db.recruitment_application_snapshots ?? []).filter((r) => r.application_id === "app-a" && r.kind === "autosave");
  const base = { name: "A 새이름", email: "a@example.com" };
  const n0 = autos().length;
  await actions.saveApplicationDraft(POSTING.slug, form({ ...base, motivation: "v1" }));
  assert(autos().length === n0 + 1, "자동 저장 → 스냅샷 1건");
  await actions.saveApplicationDraft(POSTING.slug, form({ ...base, motivation: "v1" }));
  assert(autos().length === n0 + 1, "같은 내용 다시 저장 → 건너뜀");
  for (let i = 2; i <= 14; i++) {
    await new Promise((res) => setTimeout(res, 2)); // created_at 순서가 갈리게
    await actions.saveApplicationDraft(POSTING.slug, form({ ...base, motivation: `v${i}` }));
  }
  assert(autos().length === 10, `최근 10개만 보관: ${autos().length}`);
  const kept = autos().map((r) => (r.data as Row).motivation);
  assert(kept.includes("v14") && !kept.includes("v1") && !kept.includes("v4"), `오래된 것부터 정리: ${kept.join(",")}`);
  assert((db.recruitment_application_snapshots ?? []).some((r) => r.kind === "before_load_previous"), "불러오기 직전 스냅샷은 정리 대상 아님");
  // 스냅샷 저장이 실패해도 자동 저장은 성공.
  failSnapshots = true;
  const sv = await actions.saveApplicationDraft(POSTING.slug, form({ ...base, motivation: "v15" }));
  failSnapshots = false;
  assert(sv.ok && appRow("app-a").motivation === "v15", "작성 이력 실패해도 저장은 성공");
}

// ---------------------------------------------------------------------
// 7. 2026-12 정책: 제출 후 지원자 스스로 수정 불가 — 수정 시작·업로드·임시저장·재제출 모두 거부
// ---------------------------------------------------------------------
{
  loginAs(KAKAO_C);
  const e0 = await actions.startEditApplication(POSTING.slug);
  assert(!e0.ok && appRow("app-c").edit_draft == null, "[수정하기] 거부 — edit_draft 안 생김");
  assert(appRow("app-c").status === "submitted", "상태 그대로 접수완료");
  const x0 = await actions.cancelEditApplication(POSTING.slug);
  assert(!x0.ok, "수정 취소도 거부(아무것도 안 바꿈)");

  const beforeUp = uploads.length;
  const up = await actions.uploadApplicantDocument(
    form({ slug: POSTING.slug, doc_key: "resume" }, { field: "file", bytes: PDF, type: "application/pdf", name: "r.pdf" })
  );
  assert(!up.ok && uploads.length === beforeUp, "제출 후 업로드 거부 — 업로드 0건");
  const del = await actions.deleteApplicantDocument(POSTING.slug, C, "resume");
  assert(!del.ok && (appRow("app-c").documents as Row).resume === cResume, "제출 후 서류 삭제 거부");
  assert(storage.has(cResume) && !removed.includes(cResume), "제출본 파일 그대로");

  const sv = await actions.saveApplicationDraft(POSTING.slug, form({ name: "C 수정본", email: "c@example.com" }));
  assert(!sv.ok && appRow("app-c").name === "C 제출본" && appRow("app-c").edit_draft == null, "제출 후 임시저장 거부");

  const sub = await actions.submitApplication(
    POSTING.slug,
    form({
      name: "C 수정본",
      email: "c@example.com",
      birth_date: "2000-01-01",
      phone: "01000000000",
      agreed_privacy: "on",
      agreed_criminal_check: "on",
      agreed_truth: "on",
    })
  );
  assert(!sub.ok && appRow("app-c").name === "C 제출본", "다시 제출 거부 — 본문 그대로");
  assert(db.recruitment_application_versions.length === 0, "이력(versions) 안 생김");
  assert(smsSent.length === 0, "문자 없음");

  // 예전 정책 때 생긴 edit_draft 가 있어도 지원자에게는 마지막 제출본만.
  appRow("app-c").edit_draft = { name: "C 옛 수정중", documents: { resume: `recruitment/${POSTING.id}/${C}/resume-r1.pdf` } };
  const d = await actions.getApplicationDraft(POSTING.slug);
  assert(d && d.applicant.name === "C 제출본" && !("editApplicant" in d), "옛 수정 중 내용은 안 보임");
  const sum = await actions.getMyApplicationSummary(POSTING.slug);
  assert(sum && sum.state === "submitted" && sum.name === "C 제출본", "요약 상태 '제출 완료'(수정 중 없음)");
  const sv2 = await actions.saveApplicationDraft(POSTING.slug, form({ name: "몰래" }));
  assert(!sv2.ok && (appRow("app-c").edit_draft as Row).name === "C 옛 수정중", "옛 edit_draft 도 바뀌지 않음");
  delete appRow("app-c").edit_draft;
}

// ---------------------------------------------------------------------
// 7b. 관리자 [작성 중으로 되돌리기] 뒤 — 지원자가 다시 고쳐 제출
//     (되돌리기 자체는 관리자 액션 reopenApplicationForAdmin. 여기서는 그 결과 상태를 만들어
//      지원자 쪽 흐름만 확인: 보관본 파일은 지우지 않고 새 파일은 -r2, 처음 제출 시각 유지, 접수 문자 재발송 없음)
// ---------------------------------------------------------------------
{
  const c = appRow("app-c");
  const firstAt = String(c.submitted_at);
  db.recruitment_application_versions.push({
    id: "ver-c-1",
    application_id: "app-c",
    version: 1,
    data: { name: "C 제출본", photo_url: null, documents: { resume: cResume } },
    submitted_at: firstAt,
  });
  Object.assign(c, { status: "draft", revision_count: 1 });

  loginAs(KAKAO_C);
  const up = await actions.uploadApplicantDocument(
    form({ slug: POSTING.slug, doc_key: "resume" }, { field: "file", bytes: PDF, type: "application/pdf", name: "r.pdf" })
  );
  assert(up.ok && uploads.at(-1) === `recruitment/${POSTING.id}/${C}/resume-r2.pdf`, "되돌린 뒤 업로드는 -r2 파일(보관본 파일을 덮지 않음)");
  assert(storage.has(cResume) && !removed.includes(cResume), "보관된 제출본 파일은 지우지 않음");

  const sv = await actions.saveApplicationDraft(POSTING.slug, form({ name: "C 다시", email: "c@example.com" }));
  assert(sv.ok && appRow("app-c").name === "C 다시", "되돌린 뒤 임시저장은 본문에");

  const smsBefore = smsSent.length;
  const sub = await actions.submitApplication(
    POSTING.slug,
    form({
      name: "C 다시",
      email: "c@example.com",
      birth_date: "2000-01-01",
      phone: "01000000000",
      agreed_privacy: "on",
      agreed_criminal_check: "on",
      agreed_truth: "on",
    })
  );
  assert(sub.ok, "되돌린 지원서 다시 제출 성공");
  const c2 = appRow("app-c");
  assert(c2.status === "submitted" && c2.submitted_at === firstAt && c2.last_submitted_at !== firstAt, "처음 제출 시각 유지·마지막 제출 시각 갱신");
  assert((c2.documents as Row).resume === `recruitment/${POSTING.id}/${C}/resume-r2.pdf`, "새 첨부 반영");
  assert(smsSent.length === smsBefore, "다시 제출 때 접수 문자 재발송 없음");
  assert(directorDms.some((t) => t.startsWith("📥") && t.includes("C 다시님 되돌린 지원서 다시 제출")), "다시 제출 → 채용 알림");
  assert(db.recruitment_status_logs.some((l) => l.application_id === "app-c" && String(l.note).includes("되돌린 지원서 다시 제출")) || c2.status_note === "되돌린 지원서 다시 제출", "상태 기록 메모");
}

// ---------------------------------------------------------------------
// 8. 마감 후 제출 거부
// ---------------------------------------------------------------------
{
  db.recruitment_applications.push({
    id: "app-c-closed",
    posting_id: CLOSED.id,
    applicant_id: C,
    status: "submitted",
    name: "마감 제출본",
    documents: {},
  });
  loginAs(KAKAO_C);
  const e = await actions.startEditApplication(CLOSED.slug);
  assert(!e.ok, "마감 공고 수정 시작 거부");
  const s = await actions.submitApplication(
    CLOSED.slug,
    form({ name: "x", email: "x@x.x", birth_date: "2000-01-01", phone: "010", agreed_privacy: "on", agreed_criminal_check: "on", agreed_truth: "on" })
  );
  assert(!s.ok && appRow("app-c-closed").name === "마감 제출본", "마감 공고 재제출 거부");
}

// ---------------------------------------------------------------------
// 9. 지원 불가(결격사유)가 적힌 공고 — '해당하지 않음' 확인 필수, consent_snapshot 에 기록
// ---------------------------------------------------------------------
{
  const postingRow = db.recruitment_postings.find((p) => p.id === POSTING.id)!;
  postingRow.disqualifications = "타 기관 재직 중인 자";
  loginAs(KAKAO_B);
  const base = {
    name: "B",
    email: "b@example.com",
    birth_date: "2000-01-01",
    phone: "01011112222",
    agreed_privacy: "on",
    agreed_criminal_check: "on",
    agreed_truth: "on",
    consent_snapshot: JSON.stringify({ agreed: { privacy: true } }),
  };
  const no = await actions.submitApplication(POSTING.slug, form(base));
  assert(!no.ok && appRow("app-b").status === "draft", "지원 불가 확인 없이 제출 거부");
  const yes = await actions.submitApplication(
    POSTING.slug,
    form({ ...base, agreed_no_disqualification: "on" })
  );
  assert(yes.ok && appRow("app-b").status === "submitted", "확인하면 제출");
  const snap = appRow("app-b").consent_snapshot as { agreed: Row; consent_texts: Row };
  assert(snap.agreed.no_disqualification === true && snap.agreed.privacy === true, "스냅샷 agreed 에 확인 기록(기존 값 유지)");
  assert(String(snap.consent_texts.no_disqualification).includes("타 기관 재직 중인 자"), "스냅샷에 당시 지원 불가 문구");
  assert(directorDms.some((t) => t.startsWith("📥") && t.includes("B님 지원 완료") && t.includes("지원자 목록 보기")), "처음 제출 → 관장 DM(지원자 목록 링크)");
  // 처음 제출 → 접수 안내 문자 1건(번호·접수번호 전체·마감·내 지원서 주소).
  assert(smsSent.length === 1 && smsSent[0].template === "receipt" && smsSent[0].applicationId === "app-b", "처음 제출 때 접수 문자 1건");
  assert(smsSent[0].to === "01011112222", "지원서에 적은 번호로");
  assert(
    smsSent[0].text.includes("B님 지원서가 접수되었습니다. 접수번호 A-2.") &&
      smsSent[0].text.includes("내 지원서 확인: ") &&
      !smsSent[0].text.includes("수정") &&
      smsSent[0].text.includes(`/recruitment/${POSTING.slug}/my`),
    "접수 문자 문구"
  );
  delete postingRow.disqualifications;
}

// ---------------------------------------------------------------------
// 10. 새 사람이 처음 들어와 지원서 행이 생길 때만 ✏️ 작성 시작 알림(관장 DM) 1번
// ---------------------------------------------------------------------
{
  cookieJar = { kakao_id: signPayload({ kakaoId: "kakao-new-d" }), kakao_nickname: "디닉" };
  const before = directorDms.filter((t) => t.startsWith("✏️")).length;
  const r1 = await actions.saveApplicationDraft(POSTING.slug, form({}));
  assert(r1.ok, "새 사람 첫 저장(빈 지원서) 성공");
  const starts = directorDms.filter((t) => t.startsWith("✏️"));
  assert(starts.length === before + 1, "처음 행 생성 → 작성 시작 알림 1번");
  assert(starts.at(-1)!.includes("디닉님 지원서 작성 시작 (작성 중 1명 · 제출 2명)"), "이름 없으면 카카오 닉네임");
  const r2 = await actions.saveApplicationDraft(POSTING.slug, form({ name: "디" }));
  assert(r2.ok && directorDms.filter((t) => t.startsWith("✏️")).length === before + 1, "두 번째 저장 → 다시 안 보냄");
}

// ---------------------------------------------------------------------
// 11. 내가 올린 파일 다시 받기 — 카카오 본인 + 이 공고 본인 지원서에 기록된 파일만, 10분 링크
//     예전 수정 중 내용(edit_draft)의 파일은 지원자에게 안 보임. 다른 사람·다른 공고 파일은 거부.
// ---------------------------------------------------------------------
{
  const E = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
  const KAKAO_E = "kakao-e";
  const ePhoto = `recruitment/${POSTING.id}/${E}/photo.jpg`;
  const eResume = `recruitment/${POSTING.id}/${E}/resume.pdf`;
  const eResumeR1 = `recruitment/${POSTING.id}/${E}/resume-r1.pdf`;
  const eCertR1 = `recruitment/${POSTING.id}/${E}/cert-r1.png`;
  const eClosed = `recruitment/${CLOSED.id}/${E}/extra.pdf`;
  db.recruitment_applicants.push({ id: E, kakao_id: KAKAO_E, applicant_number: "A-9" });
  db.recruitment_applications.push(
    {
      id: "app-e",
      posting_id: POSTING.id,
      applicant_id: E,
      status: "submitted",
      name: "E 제출본",
      photo_url: ePhoto,
      documents: { resume: eResume },
      edit_draft: { name: "E 수정중", photo_url: ePhoto, documents: { resume: eResumeR1, cert: eCertR1 } },
    },
    {
      id: "app-e-closed",
      posting_id: CLOSED.id,
      applicant_id: E,
      status: "submitted",
      photo_url: null,
      documents: { resume: eClosed, extra: eClosed },
    }
  );

  loginAs(KAKAO_E);
  const list = await actions.listMyApplicationFiles(POSTING.slug);
  const bySlot = Object.fromEntries(list.map((f: Row) => [f.slot, f]));
  assert(list.map((f: Row) => f.slot).join(",") === "photo,resume", `목록 순서 사진→공고 서류(옛 수정 중에만 있는 칸 없음): ${list.map((f: Row) => f.slot)}`);
  assert(bySlot.photo.hasSubmitted && bySlot.photo.same, "사진: 제출본");
  assert(bySlot.resume.hasSubmitted && bySlot.resume.same, "이력서: 제출본만(옛 수정 중 파일 안 보임)");
  assert(!JSON.stringify(list).includes("recruitment/"), "목록에 저장 경로를 내보내지 않음");

  const before = signedMeta.length;
  const s1 = await actions.signMyApplicationFile(POSTING.slug, "resume", "submitted", "download");
  assert(s1.ok && s1.url === `signed://${eResume}`, "제출본 이력서 서명");
  const m1 = signedMeta.at(-1)!;
  assert(m1.seconds === 600 && m1.download === "이력서.pdf", `10분 링크 + 내려받기 이름: ${JSON.stringify(m1)}`);
  const s2 = await actions.signMyApplicationFile(POSTING.slug, "resume", "current", "view");
  assert(s2.ok && s2.url === `signed://${eResume}` && signedMeta.at(-1)!.download === undefined, "current 를 요청해도 제출본 이력서(보기 — 내려받기 이름 없음)");
  const s3 = await actions.signMyApplicationFile(POSTING.slug, "cert", "current", "view");
  assert(!s3.ok, "옛 수정 중에만 있는 칸 → 거부");
  assert(!signedMeta.slice(before).some((m) => m.path === eResumeR1 || m.path === eCertR1), "옛 수정 중 파일 서명 0건");
  assert((await actions.signApplicantStoragePath(eResumeR1)) === null, "옛 수정 중 파일 미리보기 서명도 거부");
  // 다른 공고(마감 공고) 지원서에만 있는 칸은 이 공고 화면에서 못 받음.
  const s4 = await actions.signMyApplicationFile(POSTING.slug, "extra", "current", "download");
  assert(!s4.ok, "다른 공고 지원서에만 있는 파일 → 거부");
  // 보관된 예전 공고(비공개) 주소로는 아무것도 못 받음.
  loginAs(KAKAO_A);
  const s5 = await actions.signMyApplicationFile(OLD.slug, "photo", "submitted", "view");
  assert(!s5.ok, "공개되지 않은 공고 → 거부");
  // 다른 사람 — 같은 칸을 요청해도 자기 파일만(E 폴더 서명 없음).
  loginAs(KAKAO_B);
  const s6 = await actions.signMyApplicationFile(POSTING.slug, "resume", "submitted", "view");
  assert(!s6.ok || !String(s6.url).includes(E), "B 가 요청 → E 파일 서명 없음");
  // 로그인 없음 · 경로 조작 slot.
  loginAs(null);
  assert(!(await actions.signMyApplicationFile(POSTING.slug, "resume", "submitted", "view")).ok, "로그인 없이 거부");
  assert((await actions.listMyApplicationFiles(POSTING.slug)).length === 0, "로그인 없이 목록 빈 배열");
  loginAs(KAKAO_E);
  for (const bad of ["../resume", `../${A}/resume`, ""]) {
    assert(!(await actions.signMyApplicationFile(POSTING.slug, bad, "submitted", "view")).ok, `slot 조작 거부: ${bad}`);
  }
  assert(!(await actions.signMyApplicationFile(POSTING.slug, "resume", "old" as never, "view")).ok, "version 조작 거부");
  // 기록값이 남의 폴더를 가리키도록 오염돼도 서명하지 않음.
  const eRow = appRow("app-e");
  (eRow.documents as Row).resume = `recruitment/${POSTING.id}/${A}/resume.pdf`;
  assert(!(await actions.signMyApplicationFile(POSTING.slug, "resume", "submitted", "download")).ok, "남의 폴더 경로 기록 → 거부");
  assert(signedMeta.slice(before).every((m) => m.path.includes(`/${E}/`) || !m.path.includes(`/${A}/`)), "A 폴더 서명 0건");
  (eRow.documents as Row).resume = eResume;

  // 로그아웃 — 카카오 세션 쿠키 삭제, 공고 상세로.
  cookieJar.kakao_nickname = "이닉";
  const lo = await actions.logoutApplicant(POSTING.slug);
  assert(lo.href === `/recruitment/${POSTING.slug}`, "로그아웃 후 공고 상세로");
  assert(!("kakao_id" in cookieJar) && !("kakao_nickname" in cookieJar), "카카오 세션 쿠키 삭제");
  assert((await actions.getKakaoSession()) === null, "로그아웃 뒤 미로그인");
  assert((await actions.logoutApplicant("../x")).href === "/recruitment", "이상한 slug → 공고 목록");
}

console.log(`✓ applicant-upload-actions: ${passed}개 확인 통과`);
