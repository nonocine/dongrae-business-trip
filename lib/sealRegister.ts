// =====================================================================
// 직인사용대장 — 화면·서버·PDF 가 함께 쓰는 타입·종류별 틀·순수 헬퍼
//   설계: docs/설계_직인사용대장.md · DB: supabase/migrations/seal_register.sql(운영 적용됨)
//   * 재직·경력증명서(lib/certificates)와 완전히 별개 — 번호 형식도 다릅니다
//     (증명서 "제2026년-10호" / 직인대장 "제2026-01호").
//   * 서버 전용 아님 — 신청 화면(클라이언트)도 틀·자리표시 채우기를 씁니다.
// =====================================================================

export type SealDocType =
  | "award_confirm"
  | "completion"
  | "commendation"
  | "prize"
  | "appointment"
  | "absence_confirm"
  | "participation"
  | "volunteer"
  | "appreciation"
  | "agreement"
  | "custom";
export type SealStatus = "draft" | "pending" | "rejected" | "withdrawn" | "issued";

// 순서 = 센터에서 자주 발급하는 순(2026-12 구글 드라이브 분석, 설계_서류발급_통합.md).
export const SEAL_DOC_TYPES: { key: SealDocType; label: string }[] = [
  { key: "completion", label: "수료증" },
  { key: "absence_confirm", label: "공결확인서" },
  { key: "participation", label: "참여확인서" },
  { key: "volunteer", label: "봉사활동확인서" },
  { key: "prize", label: "상장" },
  { key: "commendation", label: "표창장" },
  { key: "appreciation", label: "감사장" },
  { key: "award_confirm", label: "수상확인증" },
  { key: "appointment", label: "위촉장" },
  { key: "agreement", label: "협약서" },
  { key: "custom", label: "기타(직접 입력)" },
];
// 종류별 위임전결 기본값(DB approval_delegation_rules 와 같게 — 화면 안내용). 공결확인서는 방과후아카데미(G3).
export const SEAL_FINAL_RANK: Record<SealDocType, "부장" | "관장"> = {
  completion: "부장",
  absence_confirm: "부장",
  participation: "부장",
  volunteer: "부장",
  award_confirm: "부장",
  prize: "관장",
  commendation: "관장",
  appreciation: "관장",
  appointment: "관장",
  agreement: "관장",
  custom: "관장",
};
export const sealOrgUnit = (t: SealDocType): "G1" | "G3" => (t === "absence_confirm" ? "G3" : "G1");
// 기록 전용 종류 — 신청·결재 없이 다른 기능이 '날인 완료' 로 바로 남기는 대장 줄(DB 함수
//   seal_record_instructor_contract). 신청 화면에는 나오지 않고, 증서 PDF 로 출력하지 않습니다
//   (실제 문서는 그 기능의 PDF — 강사 계약서는 강사 계약서 화면).
//   근로·연봉계약서는 센터장 서명을 '기관 직인'으로 했을 때만 남습니다(DB 함수 seal_record_contract).
export type SealRecordOnlyType = "instructor_contract" | "employment_contract" | "salary_contract";
export const SEAL_RECORD_ONLY_TYPES: { key: SealRecordOnlyType; label: string; href: string }[] = [
  { key: "instructor_contract", label: "강사 채용 계약서", href: "/hr/saems/contracts" },
  { key: "employment_contract", label: "근로계약서", href: "/hr/contracts" },
  { key: "salary_contract", label: "연봉계약서", href: "/hr/contracts?tab=salary" },
];
export type SealAnyDocType = SealDocType | SealRecordOnlyType;
export function isRecordOnlyDocType(t: string): t is SealRecordOnlyType {
  return SEAL_RECORD_ONLY_TYPES.some((d) => d.key === t);
}
// 대장·상세 표시용 — 신청 종류 + 기록 전용 종류.
export function normalizeAnyDocType(v: unknown): SealAnyDocType | null {
  return normalizeDocType(v) ?? (typeof v === "string" && isRecordOnlyDocType(v) ? v : null);
}

export function sealDocTypeLabel(t: string): string {
  return SEAL_DOC_TYPES.find((d) => d.key === t)?.label ?? SEAL_RECORD_ONLY_TYPES.find((d) => d.key === t)?.label ?? t;
}
export function normalizeDocType(v: unknown): SealDocType | null {
  return SEAL_DOC_TYPES.some((d) => d.key === v) ? (v as SealDocType) : null;
}

export const SEAL_STATUS_LABEL: Record<SealStatus, string> = {
  draft: "작성중",
  pending: "결재대기",
  rejected: "반려",
  withdrawn: "회수",
  issued: "발급",
};

// DB 칸 한도(seal_register.sql 과 같게)
export const SEAL_MAX_RECIPIENTS = 200;
export const SEAL_MAX_ITEMS = 8;
export const SEAL_TITLE_MAX = 20;
export const SEAL_BODY_MAX = 1000;
export const SEAL_NAME_MAX = 100;

// ○ 항목 틀
//   scope common = 모든 대상자 같음(행사명·참가일시) / person = 사람마다(참가팀/명·수상부문)
//   isName = 대상자 이름 칸(seal_recipients.recipient_name). 틀마다 정확히 하나.
//   date = 날짜 칸 — 날짜 고르기로 넣고 "2026. 10. 17. (토)" 로 표시, 본문 자리표시는 "2026년 10월 17일(토)".
export type SealItemDef = {
  label: string;
  scope: "common" | "person";
  isName?: boolean;
  date?: boolean;
  value?: string; // common 값(또는 date 칸의 YYYY-MM-DD)
};

export type SealTemplate = { title: string; items: SealItemDef[]; body: string };

export const SEAL_TEMPLATES: Record<SealDocType, SealTemplate> = {
  award_confirm: {
    title: "수상확인증",
    items: [
      { label: "행 사 명", scope: "common" },
      { label: "참가팀/명", scope: "person", isName: true },
      { label: "참가일시", scope: "common", date: true },
      { label: "수상부문", scope: "person" },
    ],
    body: "위 사람은 {참가일시} 부산광역시 동래구에서 주최하고 동래구청소년센터가 주관하는 {행사명}에서 {수상부문}을 수상하였음을 확인합니다.",
  },
  completion: {
    title: "수료증",
    items: [
      { label: "과 정 명", scope: "common" },
      { label: "성 명", scope: "person", isName: true },
      { label: "교육기간", scope: "common" },
    ],
    body: "위 사람은 동래구청소년센터에서 실시한 {과정명}({교육기간})을 성실히 이수하였기에 이 증서를 드립니다.",
  },
  commendation: {
    title: "표창장",
    items: [
      { label: "성 명", scope: "person", isName: true },
      { label: "소 속", scope: "person" },
    ],
    body: "위 사람은 평소 맡은 바 활동에 성실히 임하여 남다른 모범을 보였으므로 이에 표창합니다.",
  },
  prize: {
    title: "상장",
    items: [
      { label: "성 명", scope: "person", isName: true },
      { label: "소 속", scope: "person" },
    ],
    body: "위 사람은 평소 맡은 바 활동에 성실히 임하여 우수한 성과를 거두었으므로 이 상장을 드립니다.",
  },
  appointment: {
    title: "위촉장",
    items: [
      { label: "성 명", scope: "person", isName: true },
      { label: "위 촉 직", scope: "common" },
      { label: "위촉기간", scope: "common" },
    ],
    body: "위 사람을 동래구청소년센터 {위촉직}(으)로 위촉합니다.\n(위촉기간: {위촉기간})",
  },
  absence_confirm: {
    title: "공결확인서",
    items: [
      { label: "성 명", scope: "person", isName: true },
      { label: "학 교", scope: "person" },
      { label: "활 동 명", scope: "common" },
      { label: "활동일시", scope: "common", date: true },
    ],
    body: "위 학생은 {활동일시} 동래구청소년센터에서 운영하는 {활동명}에 참여하였기에 공결 처리를 요청하며, 이를 확인합니다.",
  },
  participation: {
    title: "참여확인서",
    items: [
      { label: "성 명", scope: "person", isName: true },
      { label: "소 속", scope: "person" },
      { label: "활 동 명", scope: "common" },
      { label: "활동기간", scope: "common" },
    ],
    body: "위 사람은 동래구청소년센터에서 운영한 {활동명}({활동기간})에 성실히 참여하였음을 확인합니다.",
  },
  volunteer: {
    title: "봉사활동확인서",
    items: [
      { label: "성 명", scope: "person", isName: true },
      { label: "소 속", scope: "person" },
      { label: "활 동 명", scope: "common" },
      { label: "활동일시", scope: "common" },
      { label: "봉사시간", scope: "person" },
    ],
    body: "위 사람은 {활동일시} 동래구청소년센터에서 {활동명} 봉사활동을 {봉사시간} 동안 성실히 수행하였음을 확인합니다.",
  },
  appreciation: {
    title: "감사장",
    items: [
      { label: "성 명", scope: "person", isName: true },
      { label: "소 속", scope: "person" },
    ],
    body: "귀하께서는 평소 청소년 활동에 깊은 관심과 애정으로 동래구청소년센터 발전에 크게 기여하였기에 그 고마운 마음을 담아 이 감사장을 드립니다.",
  },
  agreement: {
    title: "협약서",
    items: [
      { label: "협약기관", scope: "person", isName: true },
      { label: "협 약 명", scope: "common" },
      { label: "협약기간", scope: "common" },
    ],
    body: "동래구청소년센터와 {협약기관}은(는) {협약명}을(를) 위하여 상호 협력하기로 하고 이 협약을 체결합니다.\n(협약기간: {협약기간})",
  },
  custom: {
    title: "",
    items: [{ label: "성 명", scope: "person", isName: true }],
    body: "",
  },
};

export function templateFor(t: SealDocType): SealTemplate {
  const tpl = SEAL_TEMPLATES[t];
  return { title: tpl.title, body: tpl.body, items: tpl.items.map((i) => ({ ...i })) };
}

// --- 날짜·번호 표기 -----------------------------------------------------
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;
export function isYmd(s: unknown): s is string {
  return typeof s === "string" && YMD.test(s);
}
function parts(ymd: string): { y: number; m: number; d: number; w: string } | null {
  const mm = ymd.match(YMD);
  if (!mm) return null;
  const [y, m, d] = [Number(mm[1]), Number(mm[2]), Number(mm[3])];
  return { y, m, d, w: WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] };
}
// "2026. 10. 17. (토)" — ○ 항목 표기
export function dotDateLabel(ymd: string): string {
  const p = parts(ymd);
  return p ? `${p.y}. ${p.m}. ${p.d}. (${p.w})` : ymd;
}
// "2026년 10월 17일(토)" — 본문 자리표시
export function longDateWithDay(ymd: string): string {
  const p = parts(ymd);
  return p ? `${p.y}년 ${p.m}월 ${p.d}일(${p.w})` : ymd;
}
// "2026년 10월 17일" — 증서 날짜 줄
export function certDateLabel(ymd: string): string {
  const p = parts(ymd);
  return p ? `${p.y}년 ${p.m}월 ${p.d}일` : ymd;
}

// DB(seal_approve_request) 와 같은 규칙: 두 자리, 100부터는 그대로.
export function sealIssueLabel(year: number, seq: number): string {
  return `제${year}-${seq < 10 ? `0${seq}` : seq}호`;
}

// 제목 글자 사이 띄움("수 상 확 인 증")
export function spacedTitle(s: string): string {
  return Array.from(s.replace(/\s+/g, "")).join(" ");
}

// --- 자리표시 ----------------------------------------------------------
//   {행사명} 처럼 ○ 항목 이름(띄어쓰기 뺀 것)을 넣으면 그 대상자의 값으로 바뀝니다.
//   {성명}·{이름} 은 언제나 대상자 이름, {날짜} 는 증서 날짜.
export const placeholderKey = (label: string) => label.replace(/\s+/g, "");

export type SealItemValue = { label: string; value: string };

// 한 대상자의 ○ 항목(표시값) — 틀 + 그 사람 값(person 칸)으로.
export function recipientItems(
  defs: SealItemDef[],
  name: string,
  personValues: Record<string, string>,
): SealItemValue[] {
  return defs.map((d) => {
    if (d.isName) return { label: d.label, value: name };
    if (d.scope === "person") return { label: d.label, value: (personValues[d.label] ?? "").trim() };
    const v = (d.value ?? "").trim();
    return { label: d.label, value: d.date && isYmd(v) ? dotDateLabel(v) : v };
  });
}

export function fillBody(
  template: string,
  defs: SealItemDef[],
  name: string,
  personValues: Record<string, string>,
  certDate: string,
): string {
  const map = new Map<string, string>();
  for (const d of defs) {
    const k = placeholderKey(d.label);
    if (d.isName) map.set(k, name);
    else if (d.scope === "person") map.set(k, (personValues[d.label] ?? "").trim());
    else {
      const v = (d.value ?? "").trim();
      map.set(k, d.date && isYmd(v) ? longDateWithDay(v) : v);
    }
  }
  map.set("성명", name);
  map.set("이름", name);
  if (isYmd(certDate)) map.set("날짜", certDateLabel(certDate));
  return template.replace(/\{([^{}]{1,30})\}/g, (all, key: string) => {
    const v = map.get(placeholderKey(key));
    return v === undefined ? all : v;
  });
}

// 본문에 아직 남은(채워지지 않은) 자리표시
export function unfilledPlaceholders(body: string): string[] {
  return [...new Set(Array.from(body.matchAll(/\{([^{}]{1,30})\}/g), (m) => m[1]))];
}

// 증서 날짜 기본값 — 수상확인증은 날짜 칸(참가일시), 나머지는 오늘
export function defaultCertDate(type: SealDocType, defs: SealItemDef[], today: string): string {
  if (type === "award_confirm") {
    const d = defs.find((x) => x.date && isYmd(x.value));
    if (d?.value) return d.value;
  }
  return today;
}

// --- 화면 타입 ----------------------------------------------------------
export type SealRecipientView = {
  id: string;
  lineNo: number;
  name: string;
  items: SealItemValue[];
  body: string;
  issueYear: number | null;
  issueSeq: number | null;
  issueLabel: string | null;
  issuedAt: string | null;
  canceledAt: string | null;
  canceledBy: string | null;
  cancelReason: string | null;
  printed: boolean; // 한 번이라도 출력됨
};

export type SealApprovalView = {
  round: number;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  requestedAt: string;
  approverName: string | null;
  approverRank: string | null;
  decidedAt: string | null;
  rejectReason: string | null;
};

export type SealPrintLogView = { printedAt: string; printedBy: string; count: number; isReprint: boolean };

export type SealRequestSummary = {
  id: string;
  docType: SealAnyDocType;
  title: string;
  certDate: string;
  status: SealStatus;
  requesterName: string;
  requesterDriverId: string | null;
  recipientCount: number;
  firstName: string | null;
  issueRange: string | null; // "제2026-15호 ~ 제2026-17호"
  approvalDocumentId: string | null; // 전자결재(결재판) 문서 — 2026-12 부터 새 신청은 결재판으로 결재
  createdAt: string;
  updatedAt: string;
};

export type SealRequestDetail = SealRequestSummary & {
  purpose: string | null;
  itemTemplate: SealItemDef[];
  bodyTemplate: string;
  recipients: SealRecipientView[];
  approvals: SealApprovalView[];
  prints: SealPrintLogView[];
  lastRejectReason: string | null;
  approvalDoc: { id: string; status: string; docNoLabel: string | null; lines: { name: string; rank: string | null; role: string; status: string; actedAs: string; decidedAt: string | null }[] } | null;
};

export type SealLedgerRow = {
  recipientId: string;
  requestId: string;
  issueYear: number;
  issueSeq: number;
  issueLabel: string;
  docType: SealAnyDocType;
  title: string;
  name: string;
  certDate: string;
  requesterName: string;
  approverName: string | null;
  issuedAt: string;
  canceledAt: string | null;
  cancelReason: string | null;
  canceledBy: string | null;
};

// 신청 화면 → 서버 저장 입력
export type SealDraftInput = {
  id?: string | null;
  docType: SealDocType;
  title: string;
  certDate: string;
  purpose: string;
  itemTemplate: SealItemDef[];
  bodyTemplate: string;
  recipients: { name: string; values: Record<string, string>; body: string; participantId?: string | null }[];
};

// 신청 내용을 화면 입력 형태로 되돌림(고치기). person 값은 저장된 ○ 항목에서 읽습니다.
export function recipientValuesFrom(defs: SealItemDef[], items: SealItemValue[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of defs) {
    if (d.scope === "person" && !d.isName) out[d.label] = items.find((x) => x.label === d.label)?.value ?? "";
  }
  return out;
}

export function normalizeItemDefs(raw: unknown): SealItemDef[] {
  if (!Array.isArray(raw)) return [];
  const out: SealItemDef[] = [];
  for (const r of raw.slice(0, SEAL_MAX_ITEMS)) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const label = String(o.label ?? "").trim().slice(0, 20);
    if (!label) continue;
    out.push({
      label,
      scope: o.scope === "common" ? "common" : "person",
      ...(o.isName ? { isName: true } : {}),
      ...(o.date ? { date: true } : {}),
      ...(o.scope === "common" ? { value: String(o.value ?? "").trim().slice(0, 200) } : {}),
    });
  }
  return out;
}

export function normalizeItemValues(raw: unknown): SealItemValue[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r) => ({ label: String(r.label ?? ""), value: String(r.value ?? "") }));
}
