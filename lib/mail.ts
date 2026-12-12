// =====================================================================
// 공용 메일함 — 공용 타입·상수 (클라이언트 안전).
//   * 서버 액션("use server")은 async 함수만 export 할 수 있으므로 타입·상수는
//     이 모듈에 모읍니다. 화면(클라이언트 컴포넌트)도 여기서 가져다 씁니다.
//   * DB 접근 코드는 두지 않습니다(순수 타입·상수·표시 헬퍼만).
// =====================================================================

export const MAIL_BUCKET = "shared-mail"; // 비공개 Storage 버킷
export const MAIL_STATUSES = ["unread", "processing", "done"] as const;
export type MailStatus = (typeof MAIL_STATUSES)[number];

export const MAIL_STATUS_LABEL: Record<MailStatus, string> = {
  unread: "미처리",
  processing: "처리중",
  done: "완료",
};

// 목록 행 앞의 상태 점 — 미처리 빨강 / 처리중 주황 / 완료 회색.
export const MAIL_STATUS_DOT: Record<MailStatus, string> = {
  unread: "bg-stamp",
  processing: "bg-brand-yellow",
  done: "bg-ink-hint",
};

// 점 색의 의미 — 툴팁·범례에 그대로 씁니다.
//   ★ 이 점은 '처리 상태' 이지 '읽음 여부' 가 아닙니다(읽음은 opened_at).
export const MAIL_STATUS_DOT_HINT: Record<MailStatus, string> = {
  unread: "빨강 = 미처리",
  processing: "주황 = 처리중",
  done: "회색 = 완료",
};

export const MAIL_STATUS_BADGE: Record<MailStatus, string> = {
  unread: "bg-stamp-soft text-stamp",
  processing: "bg-warning-soft text-warning",
  done: "bg-surface text-ink-muted",
};

// attachments jsonb 한 항목.
//   storage_path 가 null 이면 사본을 두지 못한 경우인데, 이유가 두 가지입니다.
//   skip_reason 으로 구분합니다 — 예전에는 화면이 둘 다 "용량 초과" 로
//   안내해서 508KB PDF 가 "용량이 커서" 로 잘못 표시됐습니다.
//     - "too_large": 10MB 초과라 의도적으로 건너뜀
//     - "failed"   : 업로드 실패(권한·키 제한 등)
//     - null       : 2단계 이전에 저장된 기존 행(이유 미상)
export type AttachmentSkipReason = "too_large" | "failed";

export type MailAttachmentMeta = {
  name: string;
  size: number;
  storage_path: string | null;
  skip_reason?: AttachmentSkipReason | null;
};

// attachments jsonb → 타입이 보장된 배열.
//   순수 함수라 서버 액션·라우트·화면이 모두 같은 해석을 쓰도록 여기에 둡니다
//   (예전에는 app/mail/actions.ts 안에만 있어 라우트가 다시 만들어야 했습니다).
function toSkipReason(v: unknown): AttachmentSkipReason | null {
  return v === "too_large" || v === "failed" ? v : null;
}

export function toAttachments(raw: unknown): MailAttachmentMeta[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    const o = (item ?? {}) as Record<string, unknown>;
    return {
      name: String(o.name ?? "첨부파일"),
      size: Number(o.size ?? 0),
      storage_path: (o.storage_path as string | null) ?? null,
      skip_reason: toSkipReason(o.skip_reason),
    };
  });
}

// 첨부 다운로드 주소 — 화면은 이 주소를 <a href> 에 그대로 겁니다.
//   ★ 서명 URL 을 화면에서 미리 받아두지 않는 이유가 둘입니다.
//     1) 서명은 만료됩니다. 목록 20행 × 첨부 여러 개를 미리 서명해 두면
//        화면을 열어둔 사이에 전부 죽습니다.
//     2) 클릭한 뒤에 서명을 받으면 await 동안 사용자 제스처가 끊겨
//        window.open 이 팝업으로 차단됩니다(0단계 이전의 실제 증상).
//     라우트로 넘기면 클릭이 곧 이동이라 둘 다 생기지 않습니다.
//   경로(storage_path)는 일부러 주소에 넣지 않습니다 — 라우트가 메일 id 로
//   DB 를 다시 읽어 그 메일에 실제로 달린 첨부만 내려줍니다.
export function mailAttachmentHref(mailId: string, index: number): string {
  return `/api/mail/attachment/${encodeURIComponent(mailId)}/${index}`;
}

export type MailListItem = {
  id: string;
  from_name: string;
  from_email: string;
  subject: string;
  received_at: string | null;
  has_attachments: boolean;
  // 첨부 메타(파일명·크기·사본 경로). 본문은 들어 있지 않습니다.
  //   ★ 0단계에서 목록에도 내려주기 시작했습니다 — 목록 행의 📎 에서 바로
  //     이름을 보고 내려받으려면 상세를 열지 않고도 이 값이 있어야 합니다.
  attachments: MailAttachmentMeta[];
  assignee_name: string;
  status: MailStatus;
  ai_summary: string;
  ai_category: string;
  ai_suggested_assignee: string;
  // AI 분석을 이미 거쳤는지(ai_processed_at 유무). 분석 전 메일은 요약 자리를
  // 비워 두고 상세에서 [AI 분석] 버튼을 띄우는 데 씁니다.
  ai_processed: boolean;
  // 상세를 한 번이라도 열었는지(opened_at 유무). status(처리 상태)와 별개 축.
  opened: boolean;
  deleted_at: string | null;
  // 출처 — naver_pop(네이버 POP) · gmail_shared(구글 공용 계정 수집)
  //        · gmail_personal_forward(직원이 개인 메일에서 '공용 업무로 넘기기' 한 메일).
  source: MailSource;
  to_email: string | null;
};

export const MAIL_SOURCES = ["naver_pop", "gmail_shared", "gmail_personal_forward"] as const;
export type MailSource = (typeof MAIL_SOURCES)[number];
export function toMailSource(v: unknown): MailSource {
  return (MAIL_SOURCES as readonly unknown[]).includes(v) ? (v as MailSource) : "naver_pop";
}
// 출처 필터(?source=) — 화면 값 → DB 값.
export const MAIL_SOURCE_FILTERS: Record<string, MailSource> = {
  naver: "naver_pop",
  google: "gmail_shared",
  personal: "gmail_personal_forward",
};
export function mailSourceLabel(item: { source: MailSource }): string {
  if (item.source === "gmail_shared") return "구글";
  if (item.source === "gmail_personal_forward") return "개인→공용";
  return "네이버";
}

// --- 답장 경로 ---
//   naver        : 네이버 SMTP(예전 그대로)
//   gmail_thread : 구글 공용 계정으로 받은 메일 → 그 계정(Gmail API)으로 같은 대화에 이어서
//   gmail_new    : 개인 메일에서 넘긴 메일 → 공용 구글 계정(mail@onnainna.kr)으로 새 메일
//                  (개인 계정으로는 보내지 않음. 원래 대화는 공용 계정에 없으므로 스레드 없이 보냄)
export type MailReplyRoute = "naver" | "gmail_thread" | "gmail_new";
export function mailReplyRoute(source: MailSource, accountKind: string | null): MailReplyRoute {
  if (source === "gmail_personal_forward") return "gmail_new";
  if (source === "gmail_shared" && accountKind === "shared") return "gmail_thread";
  return "naver";
}
// 공용 구글 계정으로 보낼 수 없는 이유(보낼 수 있으면 null) — 답장 폼 안내와 발송 직전 검사에 같이 씁니다.
export function sharedGmailSendProblem(acc: { status: string; scopes: string[]; has_token: boolean } | null): string | null {
  if (!acc) return "공용 구글 계정(mail@onnainna.kr)이 연결돼 있지 않아 보낼 수 없습니다. 관리 > 메일 계정 연결에서 먼저 연결해 주세요.";
  if (acc.status !== "active" || !acc.has_token)
    return "공용 구글 계정(mail@onnainna.kr) 연결이 끊겨 있어 보낼 수 없습니다. 관리 > 메일 계정 연결에서 다시 연결해 주세요.";
  if (!acc.scopes.some((s) => s.endsWith("gmail.send")))
    return "공용 구글 계정에 보내기 권한이 없습니다. 관리 > 메일 계정 연결에서 다시 연결해 주세요.";
  return null;
}

// 담당자 표시 문구 — 미지정이고 AI 추천이 있으면 "미지정 (추천: 김혜지)".
export function assigneeLabel(item: {
  assignee_name: string;
  ai_suggested_assignee: string;
}): string {
  if (item.assignee_name) return item.assignee_name;
  return item.ai_suggested_assignee
    ? `미지정 (추천: ${item.ai_suggested_assignee})`
    : "미지정";
}

// 추천 적용 버튼을 띄울지 — 담당자가 비어 있고 추천이 있을 때만.
export function hasPendingSuggestion(item: {
  assignee_name: string;
  ai_suggested_assignee: string;
}): boolean {
  return !item.assignee_name && !!item.ai_suggested_assignee;
}

// attachments 는 MailListItem 에 있으므로 여기서 다시 선언하지 않습니다.
export type MailDetail = MailListItem & {
  body_text: string;
  body_html: string | null;
  memo: string;
  fetched_at: string | null;
  // 답장·전달을 보낼 수 없는 이유(예: 개인→공용 메일인데 공용 구글 계정 미연결). 보낼 수 있으면 null.
  reply_notice: string | null;
};

// --- 보낸 메일(mail_replies) ---
//   kind 는 DB CHECK 와 같은 값이어야 합니다(reply|forward|new).
//   'new' 는 원본 없이 새로 쓰는 메일용으로 관장이 미리 열어 둔 자리이며,
//   화면에는 아직 만들지 않았습니다(1단계 범위 밖).
export const MAIL_REPLY_KINDS = ["reply", "forward", "new"] as const;
export type MailReplyKind = (typeof MAIL_REPLY_KINDS)[number];

export const MAIL_REPLY_KIND_LABEL: Record<MailReplyKind, string> = {
  reply: "답장",
  forward: "전달",
  new: "새 메일",
};

export const MAIL_REPLY_KIND_BADGE: Record<MailReplyKind, string> = {
  reply: "bg-navy-soft text-navy",
  forward: "bg-brand-blue-soft text-brand-blue",
  new: "bg-surface text-ink-muted",
};

export function isMailReplyKind(v: unknown): v is MailReplyKind {
  return (MAIL_REPLY_KINDS as readonly unknown[]).includes(v);
}

// 보낼 때 실제로 붙인 첨부의 기록 — 이름·크기만 남깁니다.
//   * 원본 첨부를 다시 붙이는 것이므로 사본을 또 만들지 않습니다. 경로를 남기지
//     않는 이유도 같습니다 — 원본이 영구 삭제되면 그 경로는 죽은 값이 되고,
//     우리가 알고 싶은 것은 "무엇을 붙여 보냈는가" 이지 "지금 받을 수 있는가"
//     가 아닙니다.
export type MailReplyAttachment = { name: string; size: number };

export function toReplyAttachments(raw: unknown): MailReplyAttachment[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    const o = (item ?? {}) as Record<string, unknown>;
    return { name: String(o.name ?? "첨부파일"), size: Number(o.size ?? 0) };
  });
}

// 답장 이력 한 건 — 누가·언제·무엇을 보냈는지 공유가 목적입니다.
export type MailReply = {
  id: string;
  kind: MailReplyKind;
  to_email: string;
  cc_email: string;
  subject: string;
  body: string;
  attachments: MailReplyAttachment[];
  sent_by: string;
  sent_at: string;
  status: "sent" | "failed";
  error_message: string | null;
};

// 보낸메일함 한 줄 — 이력과 같은 행이지만 본문 대신 원본 메일 정보를 답니다.
export type MailSentItem = MailReply & {
  mail_id: string;
  // 원본 메일의 제목·보낸사람. 원본이 사라졌으면 빈 값입니다.
  origin_subject: string;
  origin_from: string;
};

// --- 발송 첨부 합계 상한 ---
//   ★ 네이버 SMTP 가 실제로 몇 MB 까지 받아주는지 문서로 확인하지 못했습니다.
//     그래서 "우리가 먼저 막는" 상한을 둡니다. 서버에 밀어 넣고 거절당하면
//     사용자는 한참 기다린 뒤에야 실패를 보고, 사유도 SMTP 원문이라 읽기
//     어렵습니다. 수집 때 사본을 남기는 기준(10MB)과 같은 값으로 맞췄습니다.
//   ★ 이 값을 올리기 전에 실제 발송으로 상한을 확인하세요.
export const MAIL_SEND_MAX_BYTES = 10 * 1024 * 1024;

export function sendAttachmentTotal(list: { size: number }[]): number {
  return list.reduce((sum, a) => sum + (Number(a.size) || 0), 0);
}

// 붙일 수 있는 첨부인지 — 사본이 없으면(10MB 초과·업로드 실패·2단계 이전)
//   Storage 에서 읽어올 것이 없으므로 다시 붙일 수 없습니다.
export function canAttachToOutgoing(att: MailAttachmentMeta): boolean {
  return !!att.storage_path;
}

export type MailListView = {
  configured: boolean;
  items: MailListItem[];
  // 보낸메일함(status=sent)일 때만 채워집니다. 그 외에는 빈 배열이고,
  //   반대로 sent 뷰에서는 items 가 빈 배열입니다.
  sent: MailSentItem[];
  // 2026-12 서버 페이지 조회 — items/sent 는 지금 페이지 몫. total 은 지금 폴더의 조건에 맞는 전체 건수.
  total: number;
  page: number;
  size: number;
  unreadCount: number; // 미처리(status=unread) 건수 — 안읽음(opened_at)과 다른 축
  // 분류 인덱스 배지용 — "안읽음(opened_at IS NULL)" 건수.
  //   ★ 상태·담당자·검색 필터와 무관하게 항상 같은 값입니다(삭제된 메일만 제외).
  //     담당자를 걸었다고 인덱스 숫자가 흔들리면 "어디에 몇 건 남았나" 를 볼 수
  //     없기 때문입니다.
  categoryUnopened: Record<string, number>; // 키: MAIL_CATEGORY_INDEX 항목
  unopenedCount: number; // 분류 무관 전체 안읽음(=인덱스의 "전체" 배지)
  assignees: string[]; // 재직자 목록(담당자 셀렉트)
  usedAssignees: string[]; // 실제 배정된 담당자(필터용)
  // ★ 두 시각은 뜻이 다릅니다. 섞으면 2026-09 오작동이 재발합니다.
  //   lastFetchedAt: 수집기가 네이버에 마지막으로 정상 접속한 시각
  //     (settings.mail_last_fetch_at). 새 메일이 0건이어도 갱신되므로
  //     밤·주말에도 흐릅니다. → 경고 판정은 반드시 이 값으로 합니다.
  //   lastMailAt: MAX(mail_messages.fetched_at) — 마지막으로 새 메일이
  //     들어온 시각. 표시 전용이며 판정에 쓰지 않습니다.
  lastFetchedAt: string | null;
  lastMailAt: string | null;
  fetchStale: boolean; // lastFetchedAt 이 너무 오래됐는지(서버에서 판정)
};

// --- 수집 지연 경고 ---
//   Cron 이 10분 주기이므로 1시간이면 6번 연속으로 수집이 돌지 않았다는 뜻입니다.
//   ★ 2026-09 이전에는 "마지막으로 메일을 저장한 시각" 으로 판정해 새 메일이
//     없는 밤·주말마다 경고가 떴고, 그래서 임계값을 2시간까지 늘려야 했습니다.
//     이제 접속 시각으로 판정하므로 그 오탐이 없어져 1시간으로 좁혔습니다.
//     인증 실패는 슬랙이 즉시 알리고, 이 배너가 실제로 잡는 것은 Cron 자체가
//     돌지 않는 경우(Vercel Cron 중단·배포 실패·CRON_SECRET 변경)입니다.
export const MAIL_FETCH_STALE_MS = 60 * 60 * 1000;

// ★ 판정은 반드시 서버(getMailList)에서 합니다. 클라이언트 렌더에서 Date.now()
//   를 쓰면 SSR 결과와 어긋나 하이드레이션 불일치가 납니다(lib/datetime.ts 주석).
//   기록이 아예 없으면(신규 배포 직후) 경고하지 않습니다 — 첫 Cron 이 돌면서
//   settings 에 시각을 남길 때까지 최대 10분은 정상 상태입니다.
export function isMailFetchStale(
  lastFetchedAt: string | null,
  now: number,
): boolean {
  if (!lastFetchedAt) return false;
  const at = Date.parse(lastFetchedAt);
  if (Number.isNaN(at)) return false;
  return now - at > MAIL_FETCH_STALE_MS;
}

export function isMailStatus(v: unknown): v is MailStatus {
  return (MAIL_STATUSES as readonly unknown[]).includes(v);
}

// 목록 필터의 특수값 — 상태가 아니라 폴더를 뜻합니다.
//   trash: 삭제된 메일만 / sent: 우리가 보낸 것(mail_replies)
//   ★ sent 는 보는 테이블 자체가 다릅니다(mail_messages 가 아니라 mail_replies).
//     그래서 getMailList 가 items 대신 sent 를 채웁니다.
export const MAIL_TRASH_FILTER = "trash";
// 상태 특수값 "open" — 아직 처리 완료 전(unread·processing) 메일.
export const MAIL_OPEN_FILTER = "open";

// --- 공용 메일 '할 일' 숫자(소통·홍보 문 배지·사이드바·말풍선·첫 화면 카드가 같은 계산) ---
//   내게 배정·미처리 : assignee_name = 나, 완료 전, 받은 지 최근 30일
//   담당자 미지정    : assignee_name = '', 완료 전, 받은 지 최근 30일
//   (예전엔 공용 메일 전체 '안 읽음' 을 세어 999+ 가 떴습니다. 기간 없이 세면 AI 가 자동 배정한 옛 메일이
//    완료 처리되지 않은 채 쌓여 한 사람에 수백 건이 되므로 두 숫자 모두 최근 30일로 봅니다.)
export const MAIL_TODO_RECENT_DAYS = 30;
export type MailTodoCounts = { mine: number; unassigned: number };
export function mailTodoTotal(c: MailTodoCounts | null | undefined): number {
  return c ? c.mine + c.unassigned : 0;
}
export function mailRecentSinceIso(now: Date, days = MAIL_TODO_RECENT_DAYS): string {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
}
export function mailMineHref(name: string): string {
  return `/mail?${new URLSearchParams({ status: MAIL_OPEN_FILTER, assignee: name, recent: String(MAIL_TODO_RECENT_DAYS) }).toString()}`;
}
export function mailUnassignedHref(): string {
  return `/mail?${new URLSearchParams({ status: MAIL_OPEN_FILTER, assignee: "__none__", recent: String(MAIL_TODO_RECENT_DAYS) }).toString()}`;
}
export const MAIL_SENT_FILTER = "sent";

// --- AI 분류(ML-5) 공용 상수 ---
//   분류 로직은 lib/mailClassifier.ts(서버 전용, supabaseAdmin·SDK 사용)에
//   있지만, 목록 뱃지는 클라이언트 컴포넌트가 그려야 하므로 상수만 여기에
//   둡니다. (클라이언트가 mailClassifier 를 import 하면 service_role 클라이언트가
//   브라우저 번들에 끌려 들어갑니다.)
//   ★ 2026-09 개편(7→9): '방과후' 한 칸에 사업 둘이 섞여 있었습니다.
//     방과후아카데미(권수현)와 토요일 방과후(이민정)는 담당자가 다른 별개
//     사업이라 '방카'·'토요늘봄' 으로 나눴습니다. 또 '기타' 에 몰려 있던
//     외부 광고·판촉 메일을 '광고' 로 뺐습니다.
//   ★ 이 배열이 분류기 프롬프트의 category 선택지로 그대로 들어갑니다
//     (lib/mailClassifier.ts 가 join("|") 로 씁니다). 여기에 없는 값을 AI 가
//     답하면 isMailCategory 를 통과하지 못해 "기타" 로 떨어집니다.
export const MAIL_CATEGORIES = [
  "공문",
  "회계",
  "방카",
  "토요늘봄",
  "청소년활동",
  "시설",
  "홍보",
  "광고",
  "기타",
] as const;
export type MailCategory = (typeof MAIL_CATEGORIES)[number];

export function isMailCategory(v: unknown): v is MailCategory {
  return (MAIL_CATEGORIES as readonly unknown[]).includes(v);
}

// 분류 인덱스(목록 위 한 줄)의 표시 순서 — 팀이 자기 것을 찾는 순서라
//   MAIL_CATEGORIES(분류기 프롬프트용 순서)와 따로 둡니다.
//   ★ "기타" 는 맨 뒤. AI 가 판단하지 못한 메일이므로 숨기지 않고 남깁니다.
export const MAIL_CATEGORY_INDEX: readonly MailCategory[] = [
  "공문",
  "청소년활동",
  "방카",
  "토요늘봄",
  "회계",
  "시설",
  "홍보",
  "광고",
  "기타",
];

// 인덱스에서 "기타" 를 눌렀을 때 포함할 범위.
//   ai_category 가 NULL 인 메일(수집만 되고 아직 분석 전이거나 분석 실패)도
//   여기 넣습니다 — 어느 칸에도 없으면 영영 안 보이기 때문입니다.
export const MAIL_CATEGORY_ETC: MailCategory = "기타";

//   방카·토요늘봄은 같은 방과후 계열이라 같은 파랑 배경을 쓰고 글자 농도로
//   나눕니다(기존 --brand-blue / --brand-blue-strong 토큰 그대로 — 새 색 없음).
//   광고는 기타와 같은 무채색이되 한 단계 옅게 — 급히 볼 메일이 아닙니다.
export const MAIL_CATEGORY_BADGE: Record<string, string> = {
  공문: "bg-navy-soft text-navy",
  회계: "bg-brand-green/15 text-brand-green",
  방카: "bg-brand-blue-soft text-brand-blue",
  토요늘봄: "bg-brand-blue-soft text-brand-blue-strong",
  청소년활동: "bg-brand-yellow/25 text-amber-800",
  시설: "bg-warning-soft text-warning",
  홍보: "bg-stamp-soft text-stamp",
  광고: "bg-surface text-ink-hint",
  기타: "bg-surface text-ink-muted",
};

// 분류 인덱스(공용 메일함 목록 위 한 줄)의 로고색 — 분류 이름 앞 작은 점 하나에만.
//   * globals.css 의 로고 4색 토큰(--logo-*)을 그대로 참조합니다. 새 색·새 토큰 없음.
//   * 9분류를 4색에 배분하다 보니 계열이 같은 칸끼리 색을 공유합니다.
//       공문 파랑(행정) / 청소년활동·방카·토요늘봄 초록(사업) /
//       회계 빨강(돈) / 시설·홍보 노랑(관리·대외)
//     사업 3칸이 나란히 초록이지만, 색은 "어느 계열인가" 를 알리는 신호이고
//     칸을 가르는 것은 이름입니다 — 4색 밖으로 나가지 않는 쪽을 택했습니다.
//   * "광고"·"기타"·"전체" 는 일부러 넣지 않습니다 — 급히 볼 칸이 아니거나
//     AI가 판단하지 못한 칸이라 강조하지 않고 점 없이 둡니다.
//   * 2026-10 탭 통일(app/components/Tabs) 뒤로 선택 표시는 모든 탭이 같은 흰 알약입니다.
//     분류 색이 선택 표시까지 바꾸면 '선택'과 '분류'가 한 신호에 섞여 둘 다 흐려집니다.
//   * CSS 변수 문자열인 이유: Tabs 의 dot 이 인라인 style(backgroundColor)로 받습니다.
export const MAIL_CATEGORY_INDEX_COLOR: Record<string, string> = {
  공문: "var(--logo-blue)",
  청소년활동: "var(--logo-green)",
  방카: "var(--logo-green)",
  토요늘봄: "var(--logo-green)",
  회계: "var(--logo-red)",
  시설: "var(--logo-yellow)",
  홍보: "var(--logo-yellow)",
};

// 첨부 사본이 없는 이유 안내 문구. 이유를 모르면 원인을 단정하지 않습니다.
export function attachmentSkipNotice(
  name: string,
  reason: AttachmentSkipReason | null | undefined,
): string {
  if (reason === "too_large")
    return `${name} 은(는) 10MB를 넘어 사본을 저장하지 않았습니다. 네이버 메일에서 확인하세요.`;
  if (reason === "failed")
    return `${name} 사본 저장에 실패했습니다. 네이버 메일에서 확인하세요.`;
  return `${name} 은(는) 사본이 없습니다. 네이버 메일에서 확인하세요.`;
}

// 바이트 → 사람이 읽는 크기.
export function formatBytes(size: number): string {
  if (!Number.isFinite(size) || size <= 0) return "0B";
  if (size < 1024) return `${size}B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)}KB`;
  return `${(size / (1024 * 1024)).toFixed(1)}MB`;
}
