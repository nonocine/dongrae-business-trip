// =====================================================================
// 홈페이지 대관 → 사업실적 자동 반입 (김혜지 팀장 요청 2026-10)
//
//   같은 대관 정보를 홈페이지·사업실적에 두 번 입력하던 것을 없앱니다.
//   rental_reservations(매일 새벽 대관 동기화 Cron 이 복제) 를 사업 연결
//   (business_program_rental_links) 에 따라 월 1행으로 집계해
//   business_results 에 채웁니다. 담당자가 고친 값은 덮지 않습니다.
//
//   ★ 행 처리 규칙 (가장 중요) — 어떤 경우에도 같은 사업·연·월에 행을 2개 만들지 않는다.
//     a. 자동 행 없음 + 같은 사업·연·월에 수기 행(source_type 없음) 1개
//        → 새로 만들지 않고 그 행을 자동 행으로 채택(adopted) — 관장 결정 2026-10
//          (9월부터 적용). source_type·source_key 를 달고 대관 값으로 숫자·세부행을
//          갱신한다. status·author_name·manager_name 은 그대로.
//          · 수기 행이 manual_override 이거나 이미 제출(submitted)됐으면 숫자·세부행은
//            덮지 않고 연결·snapshot 만(adoptedSnapshotOnly) — 제출 숫자 보호(2026-11).
//            화면은 snapshot 과 다르면 "대관 기준 N명(제출된 숫자 유지)" 을 보여 준다.
//          · 그 달 예약이 0건이면 채택하지 않음(skippedExistingManual) — 수기 값을 0 으로
//            지우지 않는다.
//        a'. 수기 행이 2개 이상 → 어느 것도 고르지 않고 건너뜀(skippedMultipleManual).
//        채택 뒤에는 자동 행이므로 이후 동기화는 d·e·f 를 따른다(제출된 행은 숫자 고정).
//     b. 자동 행 없음 + 그 달 예약 0건 → 만들지 않음(skippedEmpty).
//     c. 자동 행 없음 → 새로 생성(status='draft').
//     d. 자동 행 + 제출(submitted) → 숫자 그대로, snapshot 만 갱신.
//     e. 자동 행 + 수기 수정(manual_override) → 숫자 그대로, snapshot 만 갱신.
//     f. 자동 행 + 둘 다 아님 → 숫자·세부행 전체 갱신. 예약이 0건이 됐으면
//        (전부 취소) 행 삭제.
//
//   ★ 연결 방식 (2026-11)
//     · exact(기본) — program_name 이 rental_program_name 과 정확히 같은 예약.
//     · contains — program_name 에 rental_program_name 이 들어 있는 예약 모두
//       (예: '밥 해달레' → "10월 청소년 쿠킹 클래스 '밥 해달레' - …").
//     · 공간 기준 — rental_program_name 이 '*' 또는 빈 값이고 rental_space_name 이
//       있으면, 프로그램명이 비어 있는 청소년 공간 예약(reservation_type='room') 을
//       공간명으로 매칭. rental_space_name 은 쉼표로 여러 공간을 적을 수 있다.
//     · 한 예약이 여러 연결에 걸리면 먼저 만든 연결(created_at, 같으면 id 순) 하나에만
//       반영하고 경고를 남긴다(중복 집계 방지).
//
//   ★ 운영내용·청소년/기타 나눔 (한지형 요청 2026-12) — lib/rentalResultContent 참고.
//     · 세부행 운영내용 = "대상/내용/장소/일정" 4줄(단체명·이용 목적·시설·날짜).
//       사람이 세부행을 고치면 manual_override 라 덮지 않습니다(숫자와 같은 규칙).
//     · 직원이 청소년/기타만 나눈 경우(합계 그대로) source_snapshot.audience_split 에
//       남기고, 규칙 f 갱신 때 그 나눔을 유지하며 총인원만 맞춥니다. 총인원이 바뀌면
//       비율대로 맞추고 '나눈 값 확인 필요'(경고·화면 배지).
//     · 제출된 자동 행(규칙 d, 수기 수정 아님)의 세부행 운영내용이 비어 있거나 예전
//       자동 문구(프로그램명 · 공간)뿐이면 운영내용 칸만 새 규칙으로 채웁니다(숫자 그대로).
//
//   * 쓰기는 lib/businessResultsWrite 를 씁니다(화면 저장과 같은 경로).
//   * 실패는 throw 하지 않고 errors[] 에 사유를 담아 돌려줍니다.
//   * "use server" 아님 — Cron 라우트/서버 액션이 각자 인증 후 호출.
// =====================================================================

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { RENTAL_TABLE } from "@/lib/rental";
import { kstTodayYmd } from "@/lib/trainings";
import {
  deleteBusinessResultRow,
  replaceResultDetailRows,
  updateResultDetailContents,
  writeBusinessResultRow,
  type ResultDetailInput,
} from "@/lib/businessResultsWrite";
import {
  applyAudienceSplit,
  buildRentalContent,
  distributeYouth,
  splitNeedsCheck,
  type RentalAudienceSplit,
} from "@/lib/rentalResultContent";

export const RENTAL_SOURCE_TYPE = "rental";
export const RENTAL_AUTHOR_NAME = "자동(홈페이지 대관)";
export const RENTAL_LINK_TABLE = "business_program_rental_links";

export type RentalLink = {
  id: string;
  program_id: string;
  rental_program_name: string;
  rental_space_name: string | null;
  // 'exact'(기본) | 'contains'. 컬럼이 아직 없거나 비어 있으면 exact.
  match_mode?: "exact" | "contains" | null;
  count_mode: "date" | "session";
  default_audience: "youth" | "other";
  start_month: string; // "YYYY-MM-01"
  is_active: boolean;
  created_by: string | null;
  created_at?: string | null;
};

export type RentalSnapshot = {
  sessions: number;
  operating_days: number;
  participants: number;
  dates: string[];
  synced_at: string;
  // 직원이 청소년/기타를 직접 나눈 값(합계는 대관 기준). 동기화가 이어서 보존합니다.
  audience_split?: RentalAudienceSplit | null;
};

export type RentalSyncAction =
  | "created"
  | "updated"
  | "snapshotOnly"
  | "deleted"
  | "adopted"
  | "adoptedSnapshotOnly"
  | "skippedExistingManual"
  | "skippedMultipleManual"
  | "skippedEmpty"
  | "skippedBeforeStart"
  | "error";

export type RentalSyncItem = {
  linkId: string;
  programName: string;
  month: string; // "YYYY-MM"
  action: RentalSyncAction;
  // 손댄(또는 손댈 — dryRun) business_results 행 id. 새로 만드는 경우 dryRun 이면 없음.
  resultId?: string;
  reason?: string;
  sessions: number;
  operating_days: number;
  participants: number;
  youth_uses: number;
  other_uses: number;
  // 세부행 실별인원 합계 — 본 행 실인원과 같아야 합니다(검증용).
  room_youth: number;
  room_other: number;
};

export type RentalResultSyncSummary = {
  year: number;
  month: number;
  dryRun: boolean;
  created: number;
  updated: number;
  snapshotOnly: number;
  deleted: number;
  adopted: number;
  adoptedSnapshotOnly: number;
  skippedExistingManual: number;
  skippedMultipleManual: number;
  skippedEmpty: number;
  // 제출된 자동 행의 빈 운영내용을 채운 수(숫자는 그대로).
  contentFilled: number;
  errors: string[];
  // 한 예약이 두 연결에 걸린 경우 등 — 실패는 아니지만 확인이 필요한 것.
  warnings: string[];
  items: RentalSyncItem[];
};

export function emptyRentalSyncSummary(
  year: number,
  month: number,
  dryRun: boolean,
): RentalResultSyncSummary {
  return {
    year,
    month,
    dryRun,
    created: 0,
    updated: 0,
    snapshotOnly: 0,
    deleted: 0,
    adopted: 0,
    adoptedSnapshotOnly: 0,
    skippedExistingManual: 0,
    skippedMultipleManual: 0,
    skippedEmpty: 0,
    contentFilled: 0,
    errors: [],
    warnings: [],
    items: [],
  };
}

const p2 = (n: number) => String(n).padStart(2, "0");

// 한국시간 기준 월 → 대관일(date) 범위 [start, end).
//   reservation_date 는 시각 없는 날짜라 문자열 비교로 충분합니다.
function monthRange(year: number, month: number) {
  const start = `${year}-${p2(month)}-01`;
  const next = month === 12 ? { y: year + 1, m: 1 } : { y: year, m: month + 1 };
  return { start, end: `${next.y}-${p2(next.m)}-01` };
}

// 한국시간 오늘 기준 이번 달·지난달 — Cron 이 두 달을 돌립니다
//   (확정 후 취소된 예약을 지난달 실적에도 반영 — 업체 권고).
export function kstCurrentAndPreviousMonth(): { year: number; month: number }[] {
  const [y, m] = kstTodayYmd().split("-").map(Number);
  const prev = m === 1 ? { year: y - 1, month: 12 } : { year: y, month: m - 1 };
  return [{ year: y, month: m }, prev];
}

// 사업실적 재계산 대상 월 — 이번 달·지난달 + 대관 동기화에서 '삭제됨' 표시·해제가
//   일어난 달(lib/rentalSync changedMonths). 그 달의 자동 행이 이번 달·지난달이
//   아니어도 바로 다시 계산되게 합니다(제출된 행은 snapshot 만 갱신 — 규칙 d·e).
export function rentalResultSyncMonths(
  changedMonths: string[] = [],
): { year: number; month: number }[] {
  const out = kstCurrentAndPreviousMonth();
  const seen = new Set(out.map((m) => `${m.year}-${p2(m.month)}`));
  for (const ym of [...changedMonths].sort().reverse()) {
    const m = /^(\d{4})-(\d{2})$/.exec(ym);
    if (!m || seen.has(ym)) continue;
    seen.add(ym);
    out.push({ year: Number(m[1]), month: Number(m[2]) });
  }
  return out;
}

export function rentalSourceKey(linkId: string, year: number, month: number) {
  return `${linkId}:${year}-${p2(month)}`;
}

// source_key → 연결 id·연·월. 형식이 다르면 null.
export function parseRentalSourceKey(
  key: string | null | undefined,
): { linkId: string; year: number; month: number } | null {
  const m = /^(.+):(\d{4})-(\d{2})$/.exec(key ?? "");
  if (!m) return null;
  return { linkId: m[1], year: Number(m[2]), month: Number(m[3]) };
}

type Reservation = {
  reservation_no: number;
  reservation_type: string | null;
  reservation_date: string;
  space_name: string | null;
  room_name?: string | null;
  program_name: string | null;
  purpose?: string | null;
  team_name?: string | null;
  person_total: number | null;
};

// LIKE 패턴 특수문자 이스케이프 — 후보를 좁히는 용도이고 최종 일치는 JS 에서 봅니다.
function likeEscape(s: string) {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export type RentalMatchKind = "exact" | "contains" | "space";

type LinkMatchFields = Pick<
  RentalLink,
  "rental_program_name" | "rental_space_name" | "match_mode"
>;

// 공간명 목록 — 쉼표로 여러 공간. 비어 있으면 [].
export function rentalSpaceList(link: Pick<RentalLink, "rental_space_name">) {
  return (link.rental_space_name ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

// 연결 방식 판정. 공간 기준('*'·빈 값)인데 공간명이 없으면 null(잘못된 연결).
export function rentalMatchKind(link: LinkMatchFields): RentalMatchKind | null {
  const name = (link.rental_program_name ?? "").trim();
  if (name === "" || name === "*") {
    return rentalSpaceList(link).length > 0 ? "space" : null;
  }
  return link.match_mode === "contains" ? "contains" : "exact";
}

// 이 예약이 연결에 해당하는지 — 최종 판정(DB 조건은 후보만 좁힘).
export function reservationMatchesLink(
  link: LinkMatchFields,
  r: Pick<Reservation, "reservation_type" | "space_name" | "program_name">,
): boolean {
  const kind = rentalMatchKind(link);
  if (!kind) return false;
  const spaces = rentalSpaceList(link);
  const spaceOk =
    spaces.length === 0 || spaces.includes((r.space_name ?? "").trim());
  const program = (r.program_name ?? "").trim();
  if (kind === "space") {
    return r.reservation_type === "room" && program === "" && spaceOk;
  }
  const name = link.rental_program_name.trim();
  const nameOk = kind === "exact" ? program === name : program.includes(name);
  return nameOk && spaceOk;
}

const PAGE = 1000;

export async function loadReservations(
  link: RentalLink,
  year: number,
  month: number,
): Promise<Reservation[]> {
  const kind = rentalMatchKind(link);
  if (!kind)
    throw new Error(
      "대관 프로그램명이 '*'(공간 기준)인데 공간명이 비어 있습니다.",
    );
  const { start, end } = monthRange(year, month);
  const rows: Reservation[] = [];
  // 공간 예약은 한 달 1,000건을 넘을 수 있어 나눠 읽습니다.
  for (let from = 0; ; from += PAGE) {
    let q = supabaseAdmin
      .from(RENTAL_TABLE)
      .select(
        "reservation_no,reservation_type,reservation_date,space_name,room_name,program_name,purpose,team_name,person_total",
      )
      .eq("status", "Y")
      // 홈페이지에서 삭제된 예약은 실적에 넣지 않습니다(lib/rentalSync 가 표시).
      .is("removed_at", null)
      .gte("reservation_date", start)
      .lt("reservation_date", end);
    q =
      kind === "space"
        ? q.eq("reservation_type", "room").in("space_name", rentalSpaceList(link))
        : q.ilike(
            "program_name",
            `%${likeEscape(link.rental_program_name.trim())}%`,
          );
    const { data, error } = await q
      .order("reservation_date")
      .order("reservation_no")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`대관 예약 조회 실패: ${error.message}`);
    const page = (data ?? []) as Reservation[];
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows.filter((r) => reservationMatchesLink(link, r));
}

// 먼저 만든 연결이 앞 — created_at, 같으면 id.
function linkOrder(a: RentalLink, b: RentalLink) {
  const ca = a.created_at ?? "";
  const cb = b.created_at ?? "";
  if (ca !== cb) return ca < cb ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// 한 예약은 한 연결에만 — 여러 연결에 걸리면 먼저 만든 연결이 가져가고 경고를 냅니다.
//   loaded 순서와 관계없이 linkOrder 로 정합니다.
export function assignReservations<
  R extends Pick<
    Reservation,
    "reservation_no" | "reservation_date" | "program_name" | "space_name"
  >,
>(
  loaded: { link: RentalLink; rows: R[] }[],
  ym: string,
): { rowsByLink: Map<string, R[]>; warnings: string[] } {
  const ordered = [...loaded].sort((a, b) => linkOrder(a.link, b.link));
  const owner = new Map<number, RentalLink>();
  const rowsByLink = new Map<string, R[]>();
  const warnings: string[] = [];
  for (const { link, rows } of ordered) {
    const mine: R[] = [];
    for (const r of rows) {
      const first = owner.get(r.reservation_no);
      if (!first) {
        owner.set(r.reservation_no, link);
        mine.push(r);
        continue;
      }
      if (first.id === link.id) continue;
      const label = (r.program_name ?? "").trim() || (r.space_name ?? "");
      warnings.push(
        `[${ym}] 예약 ${r.reservation_no}(${r.reservation_date} ${label})이 ` +
          `연결 "${first.rental_program_name}"·"${link.rental_program_name}"에 모두 걸려 ` +
          `먼저 만든 "${first.rental_program_name}"에만 반영합니다.`,
      );
    }
    rowsByLink.set(link.id, mine);
  }
  return { rowsByLink, warnings };
}

type Aggregate = {
  sessions: number;
  operating_days: number;
  participants: number;
  dates: string[];
  details: ResultDetailInput[];
  // 예전 자동 운영내용(프로그램명 · 공간) — 제출된 행의 운영내용 채우기 판정용.
  legacyLabel: string;
};

// 예전(2026-12 이전) 자동 운영내용 — "프로그램명 · 공간". 공간 기준('*') 연결은 공간명만.
export function legacyRentalLabel(link: RentalLink): string {
  return [
    rentalMatchKind(link) === "space" ? "" : link.rental_program_name.trim(),
    link.rental_space_name?.trim(),
  ]
    .filter(Boolean)
    .join(" · ");
}

// 운영내용이 비어 있거나 예전 자동 문구 그대로인지(일자형 "라벨", 회차형 "MM/DD 라벨").
export function isLegacyRentalContent(content: string | null | undefined, label: string) {
  const c = (content ?? "").trim();
  if (c === "") return true;
  if (!label) return false;
  return c === label || (/^\d{2}\/\d{2} /.test(c) && c.slice(6) === label);
}

function aggregate(link: RentalLink, rows: Reservation[]): Aggregate {
  const sorted = [...rows].sort(
    (a, b) =>
      a.reservation_date.localeCompare(b.reservation_date) ||
      a.reservation_no - b.reservation_no,
  );
  const youth = link.default_audience !== "other";
  // 실별인원도 참가인원과 같은 값 — 김혜지 수기 실적과 같은 방식이고, 비워 두면
  //   청소년 이용 비율 집계가 자동 행에서만 어긋납니다(관장 결정 2026-10).
  //   직원이 나눈 값이 있으면 applySplitToDetails 가 나중에 다시 나눕니다.
  const persons = (n: number) => ({
    participants_youth: youth ? n : 0,
    participants_other: youth ? 0 : n,
    room_youth: youth ? n : 0,
    room_other: youth ? 0 : n,
  });

  const byDate = new Map<string, Reservation[]>();
  for (const r of sorted) {
    const list = byDate.get(r.reservation_date) ?? [];
    list.push(r);
    byDate.set(r.reservation_date, list);
  }
  const persons_ = (list: Reservation[]) =>
    list.reduce((sum, r) => sum + (Number(r.person_total) || 0), 0);
  const dates = [...byDate.keys()];
  const participants = persons_(sorted);

  // 운영내용 = 그 세부행에 묶인 예약의 대상·내용·장소·일정(lib/rentalResultContent).
  const details: ResultDetailInput[] =
    link.count_mode === "session"
      ? sorted.map((r, i) => ({
          entry_type: "session",
          entry_date: null,
          session_no: i + 1,
          session_days: 1,
          content: buildRentalContent([r]),
          ...persons(Number(r.person_total) || 0),
        }))
      : dates.map((d) => ({
          entry_type: "date",
          entry_date: d,
          session_no: null,
          session_days: null,
          content: buildRentalContent(byDate.get(d) ?? []),
          ...persons(persons_(byDate.get(d) ?? [])),
        }));

  return {
    sessions: link.count_mode === "session" ? sorted.length : dates.length,
    operating_days: dates.length,
    participants,
    dates,
    details,
    legacyLabel: legacyRentalLabel(link),
  };
}

// 숫자 칸 — participants = attendance = 실인원(youth_uses/other_uses).
//   기본 구분(청소년/기타)에 전부 넣습니다. 직원이 나눈 값(split)이 있으면 그 나눔을
//   유지하고 총인원만 맞춥니다(총인원이 바뀌었으면 비율대로).
function numberFields(
  link: RentalLink,
  agg: Aggregate,
  split?: RentalAudienceSplit | null,
) {
  const youth = link.default_audience !== "other";
  const n = agg.participants;
  const base = {
    sessions: agg.sessions,
    operating_days: agg.operating_days,
    participants: n,
    attendance: n,
  };
  if (split) return { ...base, ...applyAudienceSplit(split, n) };
  return {
    ...base,
    participants_youth: youth ? n : 0,
    participants_other: youth ? 0 : n,
    attendance_youth: youth ? n : 0,
    attendance_other: youth ? 0 : n,
    youth_uses: youth ? n : 0,
    other_uses: youth ? 0 : n,
  };
}

// 나눈 값이 있을 때 세부행 인원도 같은 합계로 다시 나눕니다 — 참가인원은 참가인원 나눔,
//   실별인원은 실인원 나눔을 따릅니다(본 행 실인원 = 실별인원 합계 유지).
function applySplitToDetails(
  details: ResultDetailInput[],
  nums: ReturnType<typeof numberFields>,
): ResultDetailInput[] {
  const totals = details.map((d) => d.participants_youth + d.participants_other);
  const py = distributeYouth(totals, nums.participants_youth);
  const ry = distributeYouth(totals, nums.youth_uses);
  return details.map((d, i) => ({
    ...d,
    participants_youth: py[i],
    participants_other: totals[i] - py[i],
    room_youth: ry[i],
    room_other: totals[i] - ry[i],
  }));
}

type ExistingRow = {
  id: string;
  status: string;
  manual_override: boolean;
  source_snapshot?: RentalSnapshot | null;
};

type ExistingDetail = {
  id: string;
  entry_type: string;
  entry_date: string | null;
  session_no: number | null;
  content: string | null;
};

// 제출된 자동 행 — 비어 있거나 예전 자동 문구인 운영내용만 새 문구로(세부행 순서·숫자 그대로).
//   일자형은 날짜로, 회차형은 회차 번호(없으면 순서)로 새 세부행과 맞춥니다.
function contentFills(
  current: ExistingDetail[],
  agg: Aggregate,
): { id: string; content: string }[] {
  const byDate = new Map<string, string>();
  const bySession = new Map<number, string>();
  for (const d of agg.details) {
    if (d.entry_date) byDate.set(d.entry_date, d.content);
    if (d.session_no != null) bySession.set(d.session_no, d.content);
  }
  const out: { id: string; content: string }[] = [];
  current.forEach((d, i) => {
    if (!isLegacyRentalContent(d.content, agg.legacyLabel)) return;
    const next =
      d.entry_type === "session"
        ? bySession.get(d.session_no ?? i + 1)
        : d.entry_date
          ? byDate.get(d.entry_date)
          : undefined;
    if (next && next !== (d.content ?? "").trim()) out.push({ id: d.id, content: next });
  });
  return out;
}

export async function syncRentalToBusinessResults(opts: {
  year: number;
  month: number;
  dryRun?: boolean;
  ignoreStartMonth?: boolean;
  // 한 연결만(되돌리기 버튼의 그 행 재동기화).
  linkId?: string;
}): Promise<RentalResultSyncSummary> {
  const { year, month } = opts;
  const dryRun = Boolean(opts.dryRun);
  const ym = `${year}-${p2(month)}`;
  const summary = emptyRentalSyncSummary(year, month, dryRun);

  // 한 연결만 돌릴 때도 활성 연결 전체를 읽습니다 — 겹치는 예약을 어느 연결이
  //   가져갈지 정하려면 다른 연결도 봐야 합니다.
  const { data: linkData, error: linkError } = await supabaseAdmin
    .from(RENTAL_LINK_TABLE)
    .select("*")
    .eq("is_active", true);
  if (linkError) {
    summary.errors.push(`대관 연결 조회 실패: ${linkError.message}`);
    return summary;
  }
  const allLinks = ((linkData ?? []) as RentalLink[]).sort(linkOrder);
  const links = opts.linkId
    ? allLinks.filter((l) => l.id === opts.linkId)
    : allLinks;
  if (links.length === 0) return summary;

  // 사업 등록 정보(사업명·분야) — 새 행의 program_name·category 원본.
  const { data: programData, error: programError } = await supabaseAdmin
    .from("business_programs")
    .select("id,name,category_id")
    .in("id", [...new Set(links.map((l) => l.program_id))]);
  if (programError) {
    summary.errors.push(`사업 등록 정보 조회 실패: ${programError.message}`);
    return summary;
  }
  const programs = (programData ?? []) as {
    id: string;
    name: string;
    category_id: string;
  }[];
  const { data: categoryData, error: categoryError } = await supabaseAdmin
    .from("business_categories")
    .select("id,name")
    .in("id", [...new Set(programs.map((p) => p.category_id))]);
  if (categoryError) {
    summary.errors.push(`분야 조회 실패: ${categoryError.message}`);
    return summary;
  }
  const categoryName = new Map(
    ((categoryData ?? []) as { id: string; name: string }[]).map((c) => [
      c.id,
      c.name,
    ]),
  );
  const programById = new Map(programs.map((p) => [p.id, p]));

  // 예약 → 가져갈 연결(먼저 만든 연결). 이 달에 시작 월이 지난 연결만 후보입니다.
  const loaded: { link: RentalLink; rows: Reservation[] }[] = [];
  const loadErrors = new Map<string, string>();
  for (const link of allLinks) {
    if (!opts.ignoreStartMonth && `${ym}-01` < link.start_month.slice(0, 10))
      continue;
    try {
      loaded.push({ link, rows: await loadReservations(link, year, month) });
    } catch (e) {
      loadErrors.set(link.id, e instanceof Error ? e.message : String(e));
    }
  }
  const { rowsByLink: reservationsByLink, warnings } = assignReservations(
    loaded,
    ym,
  );
  for (const w of warnings) {
    summary.warnings.push(w);
    console.warn(`[대관→사업실적] ${w}`);
  }

  for (const link of links) {
    const program = programById.get(link.program_id);
    const item: RentalSyncItem = {
      linkId: link.id,
      programName: program?.name ?? link.rental_program_name,
      month: ym,
      action: "error",
      sessions: 0,
      operating_days: 0,
      participants: 0,
      youth_uses: 0,
      other_uses: 0,
      room_youth: 0,
      room_other: 0,
    };
    summary.items.push(item);
    const fail = (reason: string) => {
      item.action = "error";
      item.reason = reason;
      summary.errors.push(`[${item.programName} ${ym}] ${reason}`);
    };

    try {
      if (!program) {
        fail("연결된 사업이 등록 목록에 없습니다.");
        continue;
      }
      if (!opts.ignoreStartMonth && `${ym}-01` < link.start_month.slice(0, 10)) {
        item.action = "skippedBeforeStart";
        continue;
      }

      const loadError = loadErrors.get(link.id);
      if (loadError) throw new Error(loadError);
      const agg = aggregate(link, reservationsByLink.get(link.id) ?? []);
      item.sessions = agg.sessions;
      item.operating_days = agg.operating_days;
      item.participants = agg.participants;
      const nums = numberFields(link, agg);
      item.youth_uses = nums.youth_uses;
      item.other_uses = nums.other_uses;
      item.room_youth = agg.details.reduce((a, d) => a + d.room_youth, 0);
      item.room_other = agg.details.reduce((a, d) => a + d.room_other, 0);

      const now = new Date().toISOString();
      const snapshot: RentalSnapshot = {
        sessions: agg.sessions,
        operating_days: agg.operating_days,
        participants: agg.participants,
        dates: agg.dates,
        synced_at: now,
      };
      const sourceKey = rentalSourceKey(link.id, year, month);

      const { data: autoData, error: autoError } = await supabaseAdmin
        .from("business_results")
        .select("id,status,manual_override,source_snapshot")
        .eq("source_type", RENTAL_SOURCE_TYPE)
        .eq("source_key", sourceKey)
        .maybeSingle();
      if (autoError) throw new Error(autoError.message);
      const existing = autoData as ExistingRow | null;
      if (existing) item.resultId = existing.id;

      // 직원이 나눈 청소년/기타 — 자동 행에서만 이어 갑니다(snapshot 을 새로 쓸 때도 보존).
      const split = existing?.source_snapshot?.audience_split ?? null;
      if (split) {
        snapshot.audience_split = split;
        if (agg.dates.length > 0 && splitNeedsCheck(split, agg.participants)) {
          item.reason = `나눈 값 확인 필요 — 나눌 때 ${split.total}명 → 지금 ${agg.participants}명`;
          summary.warnings.push(`[${item.programName} ${ym}] ${item.reason}`);
        }
      }

      if (!existing) {
        // 규칙 a — 같은 사업·연·월의 수기 행이 있으면 새로 만들지 않고 그 행을 채택합니다.
        const { data: manualData, error: manualError } = await supabaseAdmin
          .from("business_results")
          .select("id,status,manual_override")
          .eq("program_id", link.program_id)
          .eq("report_year", year)
          .eq("report_month", month)
          .is("source_type", null)
          .limit(2);
        if (manualError) throw new Error(manualError.message);
        const manual = (manualData ?? []) as ExistingRow[];
        if (manual.length > 1) {
          // 규칙 a' — 어느 행을 채택할지 정할 수 없습니다(중복 의심). 사람이 정리해야 합니다.
          item.action = "skippedMultipleManual";
          item.reason = "같은 사업·연·월에 수기 행이 2개 이상입니다.";
          summary.skippedMultipleManual += 1;
          continue;
        }
        if (manual.length === 1) {
          const m = manual[0];
          item.resultId = m.id;
          if (agg.dates.length === 0) {
            item.action = "skippedExistingManual";
            summary.skippedExistingManual += 1;
            continue;
          }
          const link_ = {
            source_type: RENTAL_SOURCE_TYPE,
            source_key: sourceKey,
            source_snapshot: snapshot,
            source_synced_at: now,
          };
          // 수기 수정했거나 이미 제출(submitted)된 수기 행은 숫자를 덮지 않습니다
          //   (안전장치 2026-11). 차이는 화면에서 snapshot 으로 보여 줍니다.
          if (m.manual_override || m.status === "submitted") {
            item.action = "adoptedSnapshotOnly";
            item.reason = m.manual_override
              ? "수기 수정 행 — 숫자 유지"
              : "제출된 행 — 숫자 유지";
            summary.adoptedSnapshotOnly += 1;
            if (dryRun) continue;
            await writeBusinessResultRow(m.id, link_);
            continue;
          }
          item.action = "adopted";
          summary.adopted += 1;
          if (dryRun) continue;
          // status·author_name·manager_name 은 보내지 않습니다(그대로 둠).
          await writeBusinessResultRow(m.id, {
            ...numberFields(link, agg),
            ...link_,
            updated_by: RENTAL_AUTHOR_NAME,
            updated_at: now,
          });
          if (!(await replaceResultDetailRows(m.id, agg.details)))
            throw new Error("세부입력 테이블이 아직 적용되지 않았습니다.");
          continue;
        }
        // 규칙 b — 빈 행 금지.
        if (agg.dates.length === 0) {
          item.action = "skippedEmpty";
          summary.skippedEmpty += 1;
          continue;
        }
        // 규칙 c — 새로 생성.
        item.action = "created";
        summary.created += 1;
        if (dryRun) continue;
        const id = await writeBusinessResultRow(null, {
          report_year: year,
          report_month: month,
          category: categoryName.get(program.category_id) ?? "기타",
          program_id: program.id,
          program_name: program.name,
          manager_name: "",
          ...numberFields(link, agg),
          status: "draft",
          author_name: RENTAL_AUTHOR_NAME,
          updated_by: RENTAL_AUTHOR_NAME,
          source_type: RENTAL_SOURCE_TYPE,
          source_key: sourceKey,
          manual_override: false,
          source_snapshot: snapshot,
          source_synced_at: now,
        });
        if (!id) throw new Error("생성한 실적 행을 찾을 수 없습니다.");
        if (!(await replaceResultDetailRows(id, agg.details)))
          throw new Error("세부입력 테이블이 아직 적용되지 않았습니다.");
        continue;
      }

      // 규칙 d·e — 제출됐거나 사람이 고친 행은 숫자를 건드리지 않습니다.
      if (existing.status === "submitted" || existing.manual_override) {
        item.action = "snapshotOnly";
        summary.snapshotOnly += 1;
        // 제출됐지만 사람이 고치지 않은 행 — 빈(또는 예전 자동 문구) 운영내용만 채웁니다.
        let fills: { id: string; content: string }[] = [];
        if (!existing.manual_override && agg.details.length > 0) {
          const { data: detailData, error: detailError } = await supabaseAdmin
            .from("business_result_details")
            .select("id,entry_type,entry_date,session_no,content")
            .eq("result_id", existing.id)
            .order("sort_order");
          if (detailError) throw new Error(detailError.message);
          fills = contentFills((detailData ?? []) as ExistingDetail[], agg);
        }
        if (dryRun) {
          summary.contentFilled += fills.length > 0 ? 1 : 0;
          continue;
        }
        await writeBusinessResultRow(existing.id, {
          source_snapshot: snapshot,
          source_synced_at: now,
        });
        if (fills.length > 0) {
          await updateResultDetailContents(fills);
          summary.contentFilled += 1;
        }
        continue;
      }

      // 규칙 f — 전부 취소돼 0건이 되면 행을 지웁니다.
      if (agg.dates.length === 0) {
        item.action = "deleted";
        summary.deleted += 1;
        if (dryRun) continue;
        await deleteBusinessResultRow(existing.id);
        continue;
      }

      item.action = "updated";
      summary.updated += 1;
      const splitNums = numberFields(link, agg, split);
      const details = split
        ? applySplitToDetails(agg.details, splitNums)
        : agg.details;
      item.youth_uses = splitNums.youth_uses;
      item.other_uses = splitNums.other_uses;
      item.room_youth = details.reduce((a, d) => a + d.room_youth, 0);
      item.room_other = details.reduce((a, d) => a + d.room_other, 0);
      if (dryRun) continue;
      await writeBusinessResultRow(existing.id, {
        ...splitNums,
        updated_by: RENTAL_AUTHOR_NAME,
        updated_at: now,
        source_snapshot: snapshot,
        source_synced_at: now,
      });
      if (!(await replaceResultDetailRows(existing.id, details)))
        throw new Error("세부입력 테이블이 아직 적용되지 않았습니다.");
    } catch (e) {
      // 이미 올려 둔 카운트는 되돌립니다 — 실패한 건이 성공으로 집계되지 않게.
      if (item.action !== "error" && item.action !== "skippedBeforeStart") {
        const key = item.action as Exclude<
          RentalSyncAction,
          "error" | "skippedBeforeStart"
        >;
        summary[key] -= 1;
      }
      fail(e instanceof Error ? e.message : String(e));
    }
  }

  return summary;
}

// 로그·토스트용 한 줄 요약.
export function formatRentalSyncSummary(s: RentalResultSyncSummary): string {
  return (
    `${s.year}-${p2(s.month)}${s.dryRun ? "(dryRun)" : ""} · ` +
    `생성 ${s.created} · 갱신 ${s.updated} · 값보존 ${s.snapshotOnly} · ` +
    `삭제 ${s.deleted} · 수기채택 ${s.adopted} · 수기채택(값보존) ${s.adoptedSnapshotOnly} · ` +
    `수기있음 ${s.skippedExistingManual} · 수기중복 ${s.skippedMultipleManual} · ` +
    `예약없음 ${s.skippedEmpty}` +
    (s.contentFilled > 0 ? ` · 운영내용 채움 ${s.contentFilled}` : "") +
    (s.warnings.length > 0 ? ` · 경고 ${s.warnings.length}건` : "") +
    (s.errors.length > 0 ? ` · 오류 ${s.errors.join(" / ")}` : "")
  );
}
