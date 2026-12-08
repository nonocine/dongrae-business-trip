// =====================================================================
// 상단 돋보기 검색 — 메뉴 + '관리 동작' 바로가기 (2026-12 관장 지시: 기능 찾기 쉽게).
//
//   * 검색 대상 = ① lib/menu.ts 의 메뉴 항목(이름·설명·그룹 + 아래 MENU_KEYWORDS 동의어)
//                 ② 아래 SEARCH_SHORTCUTS — 메뉴에는 없는 '화면 안의 관리 동작'
//                    (예: 기관방문 과거 자료 가져오기, 급여대장 출력 순서, ERP 지금 동기화).
//   * 권한: 바로가기마다 메뉴와 같은 MenuVisibility 를 붙이고 meetsVisibility 로 거릅니다.
//     ★ 거르는 일은 서버(Header)가 합니다 — 권한 없는 항목은 브라우저로 내려가지도 않습니다.
//     ★ 조건은 그 화면(또는 그 버튼)의 실제 서버 가드와 맞춥니다(lib/menu.ts 머리 주석과 같은 원칙).
//       메뉴가 가드보다 넓으면 눌렀다 튕기고, 좁으면 찾을 수 없습니다.
//   * 한글 초성 검색: 'ㄱㄱㅂㅁ' → 기관방문, 'ㅇㅊ ㅊㅈ' → 연차 사용촉진. 초성과 글자를 섞어도 됩니다.
//   * 여러 낱말은 모두 들어 있어야 맞습니다(순서 무관). 띄어쓰기는 무시합니다.
//   * 순수 함수 — DB·React 없음(scripts/test-menu.ts 가 검증).
// =====================================================================

import { MENU_GROUP_LABEL, MENU_ITEMS, canSeeMenuItem, meetsVisibility, type MenuContext, type MenuVisibility } from "@/lib/menu";

export type SearchShortcut = {
  key: string;
  label: string;
  href: string;
  icon: string;
  desc: string;
  // 검색에만 쓰는 다른 이름·관련 낱말.
  keywords: string[];
  show: MenuVisibility;
};

const MANAGER: MenuVisibility = { kind: "managerAdmin" };
const FACILITY: MenuVisibility = { kind: "m0OrRole", role: "facility" };

export const SEARCH_SHORTCUTS: SearchShortcut[] = [
  // --- ERP·기관방문·대관 (관장·master — app/(app)/admin/erp/actions.ts gate = isManagerAdmin) ---
  {
    key: "act-visit-backfill",
    label: "기관방문 과거 자료 전체 가져오기",
    href: "/hr/facility/institution-visits",
    icon: "📥",
    desc: "기관방문 대장 위쪽 버튼 — 홈페이지 신청을 첫 신청부터 전부(알림 없음)",
    keywords: ["과거 자료", "백필", "전체 가져오기", "ERP 기관방문", "옛 신청"],
    show: MANAGER,
  },
  {
    key: "act-erp-backfill",
    label: "기관방문 과거 자료 (ERP 연동 상태)",
    href: "/admin/erp",
    icon: "🔄",
    desc: "ERP 연동 상태 화면의 [기관방문 과거 자료 전체 가져오기]",
    keywords: ["과거 자료", "백필", "전체 가져오기", "ERP"],
    show: MANAGER,
  },
  {
    key: "act-erp-sync",
    label: "ERP 지금 동기화",
    href: "/admin/erp",
    icon: "🔄",
    desc: "직원·휴가·대관·일정·회계·기관방문 신청을 ERP 에서 바로 받기 · 최근 오류",
    keywords: ["ERP 동기화", "동기화", "지금 동기화", "연동", "ERP 연결", "새로고침"],
    show: MANAGER,
  },
  {
    key: "act-erp-link",
    label: "ERP 직원 계정 연결",
    href: "/admin/erp",
    icon: "🔗",
    desc: "동업자씨 직원과 ERP 계정 짝짓기(연결 필요·후보)",
    keywords: ["ERP 계정", "직원 연결", "계정 매칭"],
    show: MANAGER,
  },
  {
    key: "act-rental-sync",
    label: "대관예약 지금 동기화",
    href: "/hr/facility/rentals",
    icon: "🔄",
    desc: "대관예약 화면 위쪽 [지금 동기화] — ERP 에서 바로 받기",
    keywords: ["대관 동기화", "ERP 동기화", "대관 새로고침"],
    show: MANAGER,
  },
  {
    key: "act-visit-check",
    label: "기관방문 결과 확인",
    href: "/hr/facility/institution-visits?tab=list&status=needs_check",
    icon: "✅",
    desc: "방문일이 지났는데 아직 '예정'인 신청 — 방문함·노쇼·취소 정리",
    keywords: ["방문 결과", "확인 필요", "노쇼", "실제 인원"],
    show: FACILITY,
  },
  {
    key: "act-visit-stats",
    label: "기관방문 통계·엑셀",
    href: "/hr/facility/institution-visits?tab=stats",
    icon: "📊",
    desc: "연도별 월별 건수·인원, 목적·기관 유형별, 상위 기관, 엑셀 내려받기",
    keywords: ["기관방문 통계", "방문률", "엑셀", "기관방문 엑셀"],
    show: FACILITY,
  },
  {
    key: "act-visit-ledger-print",
    label: "기관방문 대장 출력",
    href: "/hr/facility/institution-visits",
    icon: "🖨️",
    desc: "연도별 기관방문 대장(방문함만, 2026-001 번호) — [대장 엑셀] [대장 PDF]",
    keywords: ["기관방문 대장", "대장 출력", "대장 PDF", "대장 엑셀", "방문 대장 인쇄", "연간 대장"],
    show: FACILITY,
  },
  {
    key: "act-visit-manual",
    label: "기관방문 직접 등록·엑셀 올리기",
    href: "/hr/facility/institution-visits?tab=list",
    icon: "➕",
    desc: "홈페이지 신청 없이 온 방문·과거 기록 — [직접 등록] [엑셀 올리기](양식 내려받기·미리보기)",
    keywords: ["직접 등록", "기관방문 등록", "과거 기록", "엑셀 올리기", "방문 기록 추가"],
    show: FACILITY,
  },
  {
    // 버튼은 관장·master 에게만 보이고 서버 액션도 isManagerAdmin — 메뉴 조건을 맞춥니다.
    key: "act-visit-ledger-close",
    label: "기관방문 마감",
    href: "/hr/facility/institution-visits",
    icon: "🔒",
    desc: "기관방문 대장 › [대장] 탭의 [○○년 대장 마감] · [마감 해제](사유 기록)",
    keywords: ["기관방문 대장 마감", "연말 마감", "대장 마감", "마감 해제", "대장 번호 고정"],
    show: MANAGER,
  },

  // --- 급여 (월별 급여 탭 = 인사 파일 열람 보유자만 — SalaryManager canViewPersonal) ---
  {
    key: "act-payroll-order",
    label: "급여대장 출력 순서",
    href: "/hr/salary?tab=monthly",
    icon: "↕️",
    desc: "급여 기준 관리 › 월별 급여 — 직급순·소속순·직접 정렬 후 저장",
    keywords: ["출력 순서", "급여대장 순서", "정렬"],
    show: { kind: "personnel" },
  },
  {
    key: "act-payslip-send",
    label: "급여명세서 발송",
    href: "/hr/salary?tab=monthly",
    icon: "✉️",
    desc: "급여 기준 관리 › 월별 급여 — 명세서 미리보기·메일 발송",
    keywords: ["명세서", "급여명세서", "명세서 보내기", "월별 급여", "급여대장"],
    show: { kind: "personnel" },
  },

  // --- 문자 --- (직인은 메뉴 '직인사용대장'·'기관 직인' + MENU_KEYWORDS 동의어로 찾습니다)
  {
    key: "act-sms-send",
    label: "문자 보내기",
    href: "/sms",
    icon: "💬",
    desc: "문자 발송 — 받는 사람 고르기·발송 기록",
    keywords: ["문자", "SMS", "문자 발송", "단체 문자", "메시지"],
    show: { kind: "smsSender" },
  },

  // --- 관리(관장·부장) ---
  {
    key: "act-backup",
    label: "데이터 백업",
    href: "/hr/backup",
    icon: "💾",
    desc: "주간 백업 결과 확인·지금 백업(구글 드라이브 보관)",
    keywords: ["백업", "백업 상태", "구글 드라이브", "내보내기", "복구"],
    show: { kind: "m0" }, // resolveBackupAccess = isM0Grant
  },
  {
    key: "act-sensitive-log",
    label: "민감정보 열람 기록",
    href: "/admin/sensitive",
    icon: "🔒",
    desc: "주민번호 보기·계좌 복사·계좌 엑셀 내보내기 기록",
    keywords: ["민감정보", "열람 기록", "주민번호", "계좌", "개인정보", "로그"],
    show: { kind: "m0" }, // canViewSensitiveAdmin = isM0
  },
  {
    key: "act-accounts",
    label: "직원 계정 관리",
    href: "/admin?tab=accounts",
    icon: "👤",
    desc: "관리자 대시보드 › 직원 계정 — 계정 추가·비활성·비밀번호 초기화",
    keywords: ["계정", "비밀번호 초기화", "퇴사자", "로그인"],
    show: MANAGER,
  },
  {
    key: "act-press-homepage",
    label: "보도자료 홈페이지 게시",
    href: "/press-news/homepage",
    icon: "🌐",
    desc: "언론보도 기사 골라 홈페이지 보도자료에 올리기·갱신",
    keywords: ["홈페이지 게시", "보도자료", "언론보도 게시"],
    show: { kind: "m0" }, // isPressHomepageM0
  },

  // --- 전 직원 ---
  {
    key: "act-business-resync",
    label: "사업실적 대관·기관방문 다시 불러오기",
    href: "/business-results",
    icon: "🔁",
    desc: "사업실적 화면의 [홈페이지 대관·기관방문 다시 불러오기]",
    keywords: ["실적 다시 불러오기", "대관 실적", "기관방문 실적", "자동 행"],
    show: { kind: "everyone" },
  },
  {
    key: "act-password",
    label: "비밀번호 변경",
    href: "/profile/password",
    icon: "🔑",
    desc: "내 로그인 비밀번호 바꾸기",
    keywords: ["비밀번호", "암호", "PIN"],
    show: { kind: "everyone" },
  },
];

// 메뉴 항목 동의어 — 메뉴 key 별(메뉴 이름·설명에 없는 말로 찾을 때).
export const MENU_KEYWORDS: Record<string, string[]> = {
  "common-sms": ["문자 보내기", "SMS"],
  "admin-erp": ["ERP 동기화", "지금 동기화", "연동"],
  "admin-roles": ["직무 부여", "권한등급", "권한 지정", "M0"],
  "admin-seal": ["도장", "직인 이미지"],
  "common-seal-register": ["도장", "날인"],
};

export type SearchEntry = {
  key: string;
  label: string;
  href: string;
  icon: string;
  desc: string;
  // 결과 줄 오른쪽 작은 글씨 — 메뉴 그룹 이름 또는 '관리 동작'.
  where: string;
  keywords: string[];
  kind: "menu" | "action";
};

// 이 사람이 볼 수 있는 검색 대상 — 서버에서 만들어 내려줍니다(권한 없는 항목은 아예 없음).
export function buildSearchIndex(ctx: MenuContext): SearchEntry[] {
  const out: SearchEntry[] = [];
  const seen = new Set<string>();
  for (const it of MENU_ITEMS) {
    if (!it.href || it.pending || !canSeeMenuItem(it, ctx)) continue;
    // 같은 경로·이름이 여러 그룹에 있으면(공통·관리자 양쪽 메일함 등) 하나만.
    const dedupe = `${it.href}|${it.label}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    out.push({
      key: it.key,
      label: it.label,
      href: it.href,
      icon: it.icon,
      desc: it.desc,
      where: MENU_GROUP_LABEL[it.group],
      keywords: MENU_KEYWORDS[it.key] ?? [],
      kind: "menu",
    });
  }
  for (const s of SEARCH_SHORTCUTS) {
    if (!meetsVisibility(s.show, ctx)) continue;
    out.push({ key: s.key, label: s.label, href: s.href, icon: s.icon, desc: s.desc, where: "관리 동작", keywords: s.keywords, kind: "action" });
  }
  return out;
}

// --- 초성 -------------------------------------------------------------------
const CHOSUNG = ["ㄱ", "ㄲ", "ㄴ", "ㄷ", "ㄸ", "ㄹ", "ㅁ", "ㅂ", "ㅃ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅉ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ"];
const CHOSUNG_SET = new Set(CHOSUNG);

function chosungOfChar(ch: string): string {
  const c = ch.charCodeAt(0);
  if (c >= 0xac00 && c <= 0xd7a3) return CHOSUNG[Math.floor((c - 0xac00) / 588)];
  return ch;
}

export function chosungOf(s: string): string {
  return [...s].map(chosungOfChar).join("");
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");

// 낱말 하나가 글 안에 있는가 — 낱말의 초성 글자(ㄱ~ㅎ)는 그 자리 글자의 초성과 비교합니다.
export function matchesToken(token: string, text: string): boolean {
  const t = [...norm(token)];
  const h = [...norm(text)];
  if (t.length === 0) return true;
  if (!t.some((c) => CHOSUNG_SET.has(c))) return h.join("").includes(t.join(""));
  outer: for (let i = 0; i + t.length <= h.length; i++) {
    for (let j = 0; j < t.length; j++) {
      const q = t[j];
      const x = h[i + j];
      if (q === x) continue;
      if (CHOSUNG_SET.has(q) && chosungOfChar(x) === q) continue;
      continue outer;
    }
    return true;
  }
  return false;
}

// 검색 — 모든 낱말이 (이름·설명·분류·동의어 중 어딘가에) 있어야 맞습니다. 이름에 맞을수록 위로.
export function searchEntries(entries: SearchEntry[], query: string, limit = 12): SearchEntry[] {
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const whole = query.trim();
  const scored: { e: SearchEntry; score: number; i: number }[] = [];
  entries.forEach((e, i) => {
    // 필드를 따로 보아, 필드 경계를 넘는 우연한 맞음을 막습니다.
    const fields = [e.label, e.desc, e.where, ...e.keywords];
    if (!tokens.every((tk) => fields.some((f) => matchesToken(tk, f)))) return;
    let score = 0;
    if (matchesToken(whole, e.label)) score += 100;
    if (norm(e.label).startsWith(norm(whole)) || chosungOf(norm(e.label)).startsWith(norm(whole))) score += 40;
    score += tokens.filter((tk) => matchesToken(tk, e.label)).length * 20;
    if (e.keywords.some((k) => matchesToken(whole, k))) score += 30;
    score += tokens.filter((tk) => e.keywords.some((k) => matchesToken(tk, k))).length * 5;
    scored.push({ e, score, i });
  });
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  return scored.slice(0, limit).map((x) => x.e);
}
