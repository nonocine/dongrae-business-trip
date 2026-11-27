// =====================================================================
// 공용 비밀번호 관리 — 공용 상수·타입 (클라이언트도 import 하는 순수 모듈).
//   * 암복호화(lib/credentialCrypto)와 접근 판정(lib/credentialAccess)은 서버
//     전용입니다. 화면이 쓰는 라벨·카테고리·행 타입만 여기 둡니다.
//   * ⚠️ CredentialRow 에는 password_encrypted 가 **없습니다**. 목록 응답에
//     암호문을 실어 보내지 않는 것이 이 기능의 핵심 규칙입니다. 평문은 개별
//     열람 액션(revealCredential)만 반환합니다.
// =====================================================================

// 분류 — 등록 폼 드롭다운·목록 탭이 모두 이 배열에서 파생됩니다(순서 그대로).
//   2026-11 개편: 옛 7개(메일·앱·SNS·프로그램·구매·은행·기타) → 아래 9개.
//   * 저장 방식: shared_credentials.category 는 **자유 text 컬럼**(check 제약·별도
//     표 없음, 기본값 '기타')입니다. 목록은 이 코드 상수로만 관리합니다.
//   * 옛 값이 남은 행은 normalize 에서 "기타"로 표시됩니다(이동 전 과도기).
//     단 옛 "은행" 행은 권한 판정에서 금융·결제와 같이 취급합니다(아래 RESTRICTED_RAW).
export const CREDENTIAL_CATEGORIES = [
  "공공·행정 시스템",
  "인증서",
  "메일·계정",
  "문자 발송",
  "홍보·SNS",
  "업무 도구·구독",
  "금융·결제",
  "시스템·전산",
  "기타",
] as const;
export type CredentialCategory = (typeof CREDENTIAL_CATEGORIES)[number];

// 주소(?cat=)에 쓰는 탭 키 — 한글 대신 짧은 영문.
export const CREDENTIAL_CATEGORY_KEYS: Record<CredentialCategory, string> = {
  "공공·행정 시스템": "public",
  인증서: "cert",
  "메일·계정": "mail",
  "문자 발송": "sms",
  "홍보·SNS": "sns",
  "업무 도구·구독": "tools",
  "금융·결제": "finance",
  "시스템·전산": "system",
  기타: "etc",
};

// 열람 제한 분류 — 관장·부장(M0)·master·회계 직무(accounting)만 볼 수 있습니다.
//   (항목별 열람자 지정과 **둘 다** 통과해야 보입니다. M0 는 원래 전 항목.)
export const RESTRICTED_CREDENTIAL_CATEGORIES: readonly CredentialCategory[] = [
  "금융·결제",
  "시스템·전산",
];
// DB 원값 기준 제한 목록 — 과도기의 옛 "은행" 행도 막습니다(서버 쿼리 필터용).
export const RESTRICTED_CATEGORY_RAW: readonly string[] = [
  ...RESTRICTED_CREDENTIAL_CATEGORIES,
  "은행",
];
export function isRestrictedCategoryRaw(v: unknown): boolean {
  const s = typeof v === "string" ? v.trim() : "";
  return RESTRICTED_CATEGORY_RAW.includes(s);
}

// 자유 text 컬럼 값 → 알려진 카테고리(모르면·옛 값이면 "기타").
export function normalizeCredentialCategory(v: unknown): CredentialCategory {
  const s = typeof v === "string" ? v.trim() : "";
  return (CREDENTIAL_CATEGORIES as readonly string[]).includes(s)
    ? (s as CredentialCategory)
    : "기타";
}

export const CREDENTIAL_CATEGORY_BADGE: Record<CredentialCategory, string> = {
  "공공·행정 시스템": "bg-navy-soft text-navy",
  인증서: "bg-brand-yellow/25 text-amber-800",
  "메일·계정": "bg-brand-blue-soft text-brand-blue",
  "문자 발송": "bg-success-soft text-success",
  "홍보·SNS": "bg-violet-100 text-violet-700",
  "업무 도구·구독": "bg-surface text-ink-body",
  "금융·결제": "bg-warning-soft text-warning",
  "시스템·전산": "bg-stamp-soft text-stamp",
  기타: "bg-surface text-ink-muted",
};

// 목록 행 — 비밀번호는 담기지 않습니다(화면에서는 항상 ●●●●●●).
export type CredentialRow = {
  id: string;
  name: string;
  category: CredentialCategory;
  account: string;
  url: string;
  memo: string;
  createdBy: string;
  updatedOn: string; // KST "YYYY.MM.DD" (없으면 "")
  // 열람자 — M0 에게만 채워 보냅니다(누가 볼 수 있는지 관리 화면 표시용).
  viewerIds: string[];
  viewerNames: string[];
  // 이 항목을 수정할 수 있는지 — M0 이거나 내가 등록한 항목. 서버에서 판정한
  //   값이며(등록자 driver_id 는 내려보내지 않습니다), 실제 차단은 액션이 다시
  //   확인합니다.
  canEdit: boolean;
};

// 열람자 지정 체크박스 목록에 쓰는 직원 한 명.
export type CredentialStaff = {
  driverId: string;
  name: string;
  rank: string | null;
};

// 화면의 비밀번호 자리 — 실제 값과 무관한 고정 표시.
export const CREDENTIAL_MASK = "••••••••";
