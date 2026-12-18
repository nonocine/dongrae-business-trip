// =====================================================================
// 업무 메뉴 단일 출처 — 라벨·경로·아이콘·문(door)·권한조건.
//
//   ★ 2026-12 "문" 구조 개편(설계_메뉴_문배정.md)
//     예전 그룹(내 정보·공통·담당 업무·관리자 영역)을 '문' 10개로 다시 묶었습니다.
//       mine      — 내 것(이름 칩 아래)
//       tools     — 모두의 도구(첫 화면 맨 아래 줄)
//       docs      — 📁 결재·문서        business — 🎯 사업
//       accounting— 💰 회계             people   — 👥 사람
//       facility  — 🏛️ 시설·안전       comms    — 📣 소통·홍보
//       audit     — 📋 감사·평가        admin    — 🛠 관리
//     · 주소(href)는 하나도 바꾸지 않았습니다. 문은 '어디에 보이는가' 만 정합니다.
//     · 한 주소는 정확히 한 문에만 둡니다(scripts/test-menu.ts 가 확인).
//       예전에 공통·관리자 양쪽에 있던 같은 주소(/mail 등)는 항목 하나로 합치고
//       보이는 조건을 OR({ kind: "any" })로 묶었습니다 — 예전에 보이던 사람은 그대로 봅니다.
//     · 다른 문에 '바로가기'로 한 번 더 보여야 하는 항목(감사·평가 문 등)은
//       shortcutOf 에 원래 항목 key 를 적습니다. 바로가기는 '한 문에만' 검사에서 빠지고,
//       현재 위치(어느 문인가) 판정에서도 원래 항목이 우선합니다(lib/menuActive).
//
//   ★ 권한 조건은 각 라우트의 실제 서버 가드와 맞춰 둡니다. 메뉴가 가드보다
//     넓으면 눌렀다 튕기고, 좁으면 진입점이 사라집니다. 둘 다 버그입니다.
//     이 배열은 '무엇을 보여줄까' 만 정하고, 실제 차단은 언제나 서버 가드가 합니다.
//
//   ★ 여기에 넣지 않는 것 — 데이터. 배지 숫자는 Record<경로, 숫자> 로 주입받고
//     (badges), 그보다 복잡한 문구는 화면이 직접 그립니다.
//
//   ★ 여기에 없는 카드 — "있을 때만 보이는 알림"(내 심사 배정·연차 사용계획서 등)과
//     공개 페이지(로그인 없이 보는 채용 공고)는 메뉴가 아니라 화면이 직접 그립니다.
//
//   ★ 화면별 표시
//     사이드바(PC)·폰 드로어·첫 화면 문 카드·이름 칩·상단 검색이 모두 이 배열만 읽습니다.
//       · 활동일지·활동 작성(legacy) — 관리 문 안 '이전 기능'(접힘 기본, 관장만).
//       · 메인(MENU_HOME) — 사이드바·드로어 맨 위에만(배열 밖 상수).
// =====================================================================

// 문 — 순서대로 그립니다(첫 화면 카드·사이드바 문 목록).
export const MENU_DOORS = [
  "mine",
  "tools",
  "docs",
  "business",
  "bangka",
  "accounting",
  "people",
  "facility",
  "comms",
  "audit",
  "admin",
] as const;
export type MenuDoor = (typeof MENU_DOORS)[number];

export const MENU_DOOR_INFO: Record<MenuDoor, { label: string; icon: string; desc: string }> = {
  mine: { label: "내 것", icon: "👤", desc: "내 인사기록카드·계약서·증명서·비밀번호" },
  tools: { label: "모두의 도구", icon: "🧰", desc: "복무 현황판·공지사항·공용 비밀번호·명함·거래처·상조회" },
  docs: { label: "결재·문서", icon: "📁", desc: "직인·기관 대장·직인 등록, 결재 문서" },
  business: { label: "사업", icon: "🎯", desc: "연도별 사업·사업실적·동아리·강사" },
  bangka: { label: "방과후아카데미", icon: "🎒", desc: "학생·보호자·신규 접수·공지·급식·연간일정·공결" },
  accounting: { label: "회계", icon: "💰", desc: "급여·강사비·예산·과목 맞춤 검사·연차수당" },
  people: { label: "사람", icon: "👥", desc: "인사기록·증명서·계약서·연차·의무교육·채용" },
  facility: { label: "시설·안전", icon: "🏛️", desc: "비품·안전점검·운행·대관·기관방문" },
  comms: { label: "소통·홍보", icon: "📣", desc: "공용 메일함·문자·언론보도·보도자료" },
  audit: { label: "감사·평가", icon: "📋", desc: "행정사무감사·지도점검·종합평가 자료" },
  admin: { label: "관리", icon: "🛠", desc: "관리자 대시보드·권한·ERP·백업·민감정보 기록" },
};

// 이 사람에게 보일 문 순서 — 기본은 MENU_DOORS(방과후아카데미는 사업 바로 뒤).
//   bangka 직무가 있으면 방과후아카데미 문을 업무 문 맨 앞(내 것·모두의 도구 바로 뒤)으로 당깁니다.
export function doorOrderFor(ctx: { roles: ReadonlySet<string> | string[] }): MenuDoor[] {
  const hasBangka = Array.isArray(ctx.roles) ? ctx.roles.includes("bangka") : ctx.roles.has("bangka");
  if (!hasBangka) return [...MENU_DOORS];
  const rest = MENU_DOORS.filter((d) => d !== "bangka");
  const at = rest.findIndex((d) => d !== "mine" && d !== "tools");
  return [...rest.slice(0, at), "bangka", ...rest.slice(at)];
}

// 사이드바 문 목록·첫 화면 큰 카드에 '업무 문' 으로 그리는 것(내 것·모두의 도구는 자리가 따로 있습니다).
export const WORK_DOORS: readonly MenuDoor[] = MENU_DOORS.filter((d) => d !== "mine" && d !== "tools");

// 노출 조건 — 대시보드와 사이드바가 같은 판정을 쓰게 합니다.
//   everyone: 로그인한 직원 전원
//   m0      : 권한등급 M0(관장·부장·master)
//   role    : 해당 직무(employee_roles) 보유자
//   m0OrRole: M0 이거나 해당 직무 — 가드가 `isM0 || 직무` 인 라우트용.
//   인사 파일 열람(personnel — 관장·부장·master 자동 + 관장이 지정한 사람, lib/personnel.ts).
//   personnel        : 보유자 전원(관장·부장 포함).
//   personnelStaff   : 보유자 중 M0 가 아닌 사람.
//   m0Personnel      : M0 이면서 보유자.
//   roleOrPersonnel  : 직무 보유자 또는 personnelStaff.
//   m0OrRoleOrPersonnel: M0 · 직무 · 보유자 중 하나 — 가드가 셋 다 받는 라우트(/hr/salary).
//   managerAdmin: /admin 진입 가능 여부 — isManagerAdmin() 과 같은 기준.
//     ★ m0 보다 좁습니다(구글 세션 + master 또는 rank='관장'). 부장(M0)은 /admin 에서 튕깁니다.
//   smsSender: 문자 발송 — 로그인 직원 + SMS_SEND_EMAILS(lib/smsAccess, 가드와 같은 판정).
//   any : 여럿 중 하나라도(OR) — 같은 주소의 항목을 하나로 합칠 때 예전 조건들을 그대로 묶습니다.
//   all : 모두(AND) — 바로가기가 '이 문의 조건' 과 '원래 화면의 조건' 을 함께 만족해야 할 때.
export type MenuVisibility =
  | { kind: "everyone" }
  | { kind: "m0" }
  | { kind: "role"; role: string }
  | { kind: "m0OrRole"; role: string }
  // M0 이거나 여러 직무 중 하나 — 가드가 `isM0 || 직무A || 직무B` 인 라우트(/hr/leave-payout).
  | { kind: "m0OrAnyRole"; roles: string[] }
  | { kind: "personnel" }
  | { kind: "personnelStaff" }
  | { kind: "m0Personnel" }
  | { kind: "roleOrPersonnel"; role: string }
  | { kind: "m0OrRoleOrPersonnel"; role: string }
  | { kind: "managerAdmin" }
  // 직급 '관장'(drivers.rank) — 로그인 방식(구글·직원 로그인·PIN)과 무관. 전자결재 관리 등.
  | { kind: "director" }
  | { kind: "smsSender" }
  | { kind: "any"; of: MenuVisibility[] }
  | { kind: "all"; of: MenuVisibility[] };

// 데이터 조건 — 권한이 아니라 '보여 줄 내용이 있을 때만' 나타나는 항목.
//   myTrainings: 올해 내게 배정된 법정 의무교육이 1건 이상(getMyTrainingSummary).
//   값은 MenuContext 로 들어오며, 모르면(undefined) 숨깁니다.
export type MenuDataCondition = "myTrainings";

export type MenuItem = {
  // 화면의 React key 로도 씁니다. 바로가기(shortcutOf)는 원래 항목과 key 가 다릅니다.
  key: string;
  door: MenuDoor;
  label: string;
  href: string;
  icon: string;
  // 설명(검색 결과·툴팁).
  desc: string;
  show: MenuVisibility;
  // 데이터 조건 — 위 MenuDataCondition. 없으면 권한(show)만 봅니다.
  when?: MenuDataCondition;
  // 문 안 소제목. 같은 소제목 항목은 배열에서 붙어 있어야 합니다.
  section?: string;
  // 다른 문에 있는 원래 항목의 바로가기 — 원래 항목 key.
  shortcutOf?: string;
  // 관리 문 맨 아래 '이전 기능'(접힘)으로 내려 그릴 항목.
  legacy?: true;
  // 아직 만들지 않은 기능 — 링크 대신 "준비 중" 으로 그립니다.
  pending?: true;
  // 배지를 소비하는 항목만 선언합니다. 인자는 badges[href] 이며, 값이 없으면
  //   undefined 가 들어옵니다("아직 못 셌다" 와 "0건" 은 다른 상태입니다).
  badgeDesc?: (count: number | undefined) => string;
};

const mailDesc = (n: number | undefined): string =>
  n && n > 0
    ? `최근 30일 할 일 ${n}건(내게 배정·미처리 + 담당자 미지정) — 센터 대표 메일 확인·담당 지정`
    : "센터 대표 메일 확인·담당 지정 (할 일 없음)";

// 감사·평가 문 — M0 또는 사업 관리(business_admin) 직무.
const AUDIT: MenuVisibility = { kind: "any", of: [{ kind: "m0" }, { kind: "role", role: "business_admin" }] };
const FACILITY: MenuVisibility = { kind: "m0OrRole", role: "facility" };
// 과목 맞춤 검사(/business-years/budget-match) — 가드 canManageBusinessPrograms 와 같은 M0 · business_admin.
const BUDGET_MATCH: MenuVisibility = { kind: "any", of: [{ kind: "m0" }, { kind: "role", role: "business_admin" }] };
const BANGKA: MenuVisibility = { kind: "m0OrRole", role: "bangka" };

export const MENU_ITEMS: MenuItem[] = [
  // ========== 👤 내 것 — 이름 칩 아래 ==========
  //   모두 /profile/* — 탭 해시(#contracts·#my-certificates·#my-trainings)는 MyHrTabs 가 받습니다.
  {
    key: "my-profile",
    door: "mine",
    label: "내 인사기록카드",
    href: "/profile/hr",
    icon: "🗂",
    desc: "내 인사정보·증명사진·첨부서류 입력/수정",
    show: { kind: "everyone" },
  },
  {
    key: "my-contracts",
    door: "mine",
    label: "내 계약서",
    href: "/profile/hr#contracts",
    icon: "📝",
    desc: "근로·연봉계약서 열람·서명·내려받기 (본인 것만)",
    show: { kind: "everyone" },
  },
  {
    key: "my-certificates",
    door: "mine",
    label: "증명서 발급",
    href: "/profile/hr#my-certificates",
    icon: "🧾",
    desc: "재직증명서 즉시 발급 · 발급 이력",
    show: { kind: "everyone" },
  },
  {
    key: "my-trainings",
    door: "mine",
    label: "내 의무교육",
    href: "/profile/hr#my-trainings",
    icon: "🎓",
    desc: "올해 법정 의무교육 이수 현황",
    show: { kind: "everyone" },
    when: "myTrainings",
  },
  {
    // 가드: 로그인만(app/(app)/profile/password).
    key: "my-password",
    door: "mine",
    label: "비밀번호 변경",
    href: "/profile/password",
    icon: "🔑",
    desc: "내 로그인 비밀번호 바꾸기",
    show: { kind: "everyone" },
  },
  {
    // 가드: 로그인만 — PIN 대상이 아니면 화면이 안내만 합니다(app/(app)/profile/pin).
    key: "my-pin",
    door: "mine",
    label: "PIN 설정",
    href: "/profile/pin",
    icon: "🔢",
    desc: "이 기기에서 PIN 으로 간편 로그인",
    show: { kind: "everyone" },
  },
  {
    // 가드: 로그인만 — 구글 로그인 세션이 없으면 화면이 안내만 합니다(app/(app)/profile/mail). 본인 것만.
    key: "my-mail-settings",
    door: "mine",
    label: "내 메일 설정",
    href: "/profile/mail",
    icon: "📮",
    desc: "내 구글 메일 연결·해제 · 새 메일 슬랙 알림 · AI 요약",
    show: { kind: "everyone" },
  },

  // ========== 🧰 모두의 도구 — 첫 화면 맨 아래 줄 ==========
  {
    // ERP 복제 데이터 조회 전용. 관장(M0)에게만 원래 휴가 유형(화면이 판정).
    key: "common-duty-board",
    door: "tools",
    label: "복무 현황판",
    href: "/duties",
    icon: "🗓",
    desc: "오늘·이번 주·다음 주 휴가·출장·외근 현황 (ERP)",
    show: { kind: "everyone" },
  },
  {
    // 공지사항 — 예전에는 첫 화면 '전체 보기' 로만 들어갔습니다. 가드: 로그인만.
    key: "common-announcements",
    door: "tools",
    label: "공지사항",
    href: "/announcements",
    icon: "📌",
    desc: "센터 공지 전체 보기",
    show: { kind: "everyone" },
  },
  {
    // 목록은 본인이 열람 가능한 항목만 나옵니다(서버가 거름).
    key: "common-credentials",
    door: "tools",
    label: "비밀번호 관리",
    href: "/hr/credentials",
    icon: "🔐",
    desc: "앱·메일·구매·은행 계정 비밀번호 (암호화 보관)",
    show: { kind: "everyone" },
  },
  {
    key: "common-cards",
    door: "tools",
    label: "명함첩",
    href: "/hr/cards",
    icon: "💳",
    desc: "명함 촬영·AI 판독으로 거래처 연락처 보관",
    show: { kind: "everyone" },
  },
  {
    key: "common-partners",
    door: "tools",
    label: "거래처관리",
    href: "/hr/partners",
    icon: "🤝",
    desc: "분야별 거래처·담당자 주소록 (인수인계용)",
    show: { kind: "everyone" },
  },
  {
    // MU-5. 상조회는 직원 자치 조직 — 장부·회원·규정은 전 직원 열람.
    //   같은 화면의 '관리'(사람 문의 mutual-manage)와 주소가 같아 바로가기로 둡니다 —
    //   담당자·관장이 이 화면에 있으면 사람 문이 켜지고, 그 밖의 직원은 여기(모두의 도구)가 켜집니다.
    key: "common-mutual",
    door: "tools",
    label: "상조회 현황",
    href: "/hr/mutual/ledger",
    icon: "🤲",
    desc: "회비 장부·회원 명단·규정 열람 (기입은 담당자)",
    show: { kind: "everyone" },
    shortcutOf: "mutual-manage",
  },

  // ========== 📁 결재·문서 ==========
  //   ※ '증빙서류 요청' 은 아직 화면이 없습니다(2026-12 확인).
  {
    // 전자결재 결재함 — 첫 칸. 배지 = 결재할·협조·안 읽은 공람·후결 대기·최근 반려(lib/approvalCounts).
    key: "docs-approvals",
    door: "docs",
    label: "결재함",
    href: "/approvals",
    icon: "🗂️",
    desc: "결재할 문서·협조 요청·공람·내가 올린 문서·완료 보관함·후결 대기",
    show: { kind: "everyone" },
    badgeDesc: (n) => (n && n > 0 ? `확인할 결재 ${n}건 — 결재·협조·공람·후결·반려` : "결재할 문서·협조 요청·공람·내가 올린 문서·완료 보관함"),
  },
  {
    key: "docs-draft",
    door: "docs",
    label: "내부기안 작성",
    href: "/approvals/new",
    icon: "📝",
    desc: "내부기안 작성·임시저장·상신(서식 본문·첨부·결재선·협조·공람)",
    show: { kind: "everyone" },
  },
  {
    // 공용 양식(편집은 관장) + 내 양식(본인). 작성 화면 '양식으로' 에서 고름.
    key: "docs-doc-templates",
    door: "docs",
    label: "문서 양식",
    href: "/approvals/templates",
    icon: "📋",
    desc: "물품 구매·강사비 지급·운영 계획·결과 보고 등 기안 양식 — 공용 양식·내 양식 관리",
    show: { kind: "everyone" },
  },
  {
    // 가드·서버 액션 모두 직급 '관장'(lib/approvalServer resolveApprovalMe.isDirector) — 로그인 방식과 무관.
    key: "docs-approval-admin",
    door: "docs",
    label: "위임전결·부재 설정",
    href: "/approvals/admin",
    icon: "⚖️",
    desc: "위임전결 표(전결 직급)·관장 부재(대결) 기간·결재선 틀",
    show: { kind: "director" },
  },
  {
    // 신청은 전 직원, 결재·전체 대장은 관장·부장(화면이 drivers.rank 로 판정). 배지는 결재 대기.
    key: "common-seal-register",
    door: "docs",
    label: "직인사용대장",
    href: "/seal-register",
    icon: "🔖",
    desc: "직인 증서(수상확인증·수료증·표창장·상장·위촉장) 신청·결재·발급",
    show: { kind: "everyone" },
    badgeDesc: (n) =>
      n && n > 0 ? `결재 대기 ${n}건 — 직인 증서 신청·결재·발급` : "직인 증서(수상확인증·수료증·표창장·상장·위촉장) 신청·결재·발급",
  },
  {
    // 업무협약·수상. 조회·등록·수정은 전 직원, 삭제는 등록자·관장·부장·인사 담당자(lib/orgRecordsServer).
    key: "common-org-records",
    door: "docs",
    label: "기관 대장",
    href: "/hr/org-records",
    icon: "🏆",
    desc: "업무협약 체결 현황·수상 현황 기록과 양식 출력",
    show: { kind: "everyone" },
  },
  {
    // 가드(lib/orgSeal resolveSealAccess)도 M0 전용.
    key: "admin-seal",
    door: "docs",
    label: "기관 직인",
    href: "/hr/seal",
    icon: "🔴",
    desc: "증명서·계약서에 찍히는 센터장 직인 등록·교체",
    show: { kind: "m0" },
  },
  { key: "docs-expense", door: "docs", label: "지출결의서", href: "/approvals/expense", icon: "🧾", desc: "지출결의서 작성 · 원인행위·지출 두 번 결재", show: { kind: "everyone" } },
  { key: "docs-revenue", door: "docs", label: "수입결의서", href: "/approvals/revenue", icon: "💵", desc: "수입결의서 작성 · 묶어서 결재 · 예치 확인", show: { kind: "everyone" } },
  { key: "docs-inbound", door: "docs", label: "수신공문", href: "/approvals/inbound", icon: "📥", desc: "메일·문서24 공문 자동 접수 · 공람·결재", show: { kind: "everyone" } },
  { key: "docs-outbound", door: "docs", label: "발신공문", href: "", icon: "📤", desc: "발신공문 작성·발송", show: { kind: "everyone" }, pending: true },

  // ========== 🎯 사업 ==========
  {
    // 조회·등록·수정은 재직 직원 누구나(resolveBusinessProgramEditor),
    //   삭제·사용 중지·연도 복사·재원 수정은 canManageBusinessPrograms.
    key: "common-business-years",
    door: "business",
    label: "연도별 사업",
    href: "/business-years",
    icon: "🗂️",
    desc: "해마다 운영할 사업·분류·재원(보조사업) 정리",
    show: { kind: "everyone" },
  },
  {
    // 회차 만족도 설문 양식 — 가드 canManageBusinessPrograms(M0 · master · business_admin), 과목 맞춤 검사와 같은 조건.
    key: "business-survey-templates",
    door: "business",
    label: "만족도 양식",
    href: "/business-years/surveys",
    icon: "📋",
    desc: "회차 만족도 설문 문항 만들기·고치기·복사(버전 관리)",
    show: BUDGET_MATCH,
  },
  {
    // 공통(전 직원)·관리자(M0) 두 항목을 합쳤습니다 — 전 직원.
    key: "common-business-results",
    door: "business",
    label: "사업실적",
    href: "/business-results",
    icon: "📊",
    desc: "담당 사업의 월별 실적·홍보내용 입력, 취합·결과보고서",
    show: { kind: "any", of: [{ kind: "everyone" }, { kind: "m0" }] },
  },
  {
    key: "common-clubs",
    door: "business",
    label: "동아리관리",
    href: "/hr/clubs",
    icon: "🎸",
    desc: "동아리샘·활동일지·월간 결과보고·실적 연계",
    show: { kind: "everyone" },
  },
  {
    // 공통(전 직원)·관리자(M0) 두 항목을 합쳤습니다. 계좌·주민번호·정산 금액·수강생 연락처는
    //   여전히 관리 권한(M0 또는 saem 직무)에게만 갑니다(lib/saemAccess resolveSaemView).
    key: "saem-instructors",
    door: "business",
    label: "강사·프로그램 관리",
    href: "/hr/saems/instructors",
    icon: "🧑‍🏫",
    desc: "외부 강사·프로그램·근무일지 (편성·정산은 담당자)",
    show: { kind: "any", of: [{ kind: "everyone" }, { kind: "m0" }] },
  },

  // ========== 🎒 방과후아카데미 — 가드(lib/bangkaAccess)가 `isM0 || bangka`. 다른 직원에게는 문 자체가 안 보임 ==========
  {
    key: "bangka-members",
    door: "bangka",
    label: "학생·보호자 관리",
    href: "/bangka/members",
    icon: "🎒",
    desc: "방과후아카데미 학생·보호자 명단, 동래방카 초대 링크",
    show: BANGKA,
  },
  {
    key: "bangka-enroll",
    door: "bangka",
    label: "신규 접수",
    href: "/bangka/enroll",
    icon: "📝",
    desc: "모집 회차·온라인 신청서 확인·보완요청·합격 처리",
    show: BANGKA,
  },
  {
    key: "bangka-posts",
    door: "bangka",
    label: "공지·알림장",
    href: "/bangka/posts",
    icon: "📣",
    desc: "동래방카 공지·알림장·월간 수업안 작성, 읽음 확인",
    show: BANGKA,
  },
  {
    key: "bangka-meals",
    door: "bangka",
    label: "급식",
    href: "/bangka/meals",
    icon: "🍱",
    desc: "월별 급식 메뉴·사진(식단표 붙여넣기 일괄 입력)",
    show: BANGKA,
  },
  {
    key: "bangka-events",
    door: "bangka",
    label: "연간일정",
    href: "/bangka/events",
    icon: "🗓️",
    desc: "방과후아카데미 연간 일정",
    show: BANGKA,
  },
  {
    // 화면 안 '공결' 탭과 같은 곳 — 처리할 공결(신청·담임 확인 대기) 수를 배지로(문 배지에도 더해짐).
    key: "bangka-absences",
    door: "bangka",
    label: "공결",
    href: "/bangka/absences",
    icon: "✅",
    desc: "보호자 공결 신청 확인·승인, 공결 대장",
    show: BANGKA,
    badgeDesc: (n) => (n && n > 0 ? `처리할 공결 ${n}건(신청·담임 확인 대기)` : "보호자 공결 신청 확인·승인, 공결 대장"),
  },

  // ========== 💰 회계 ==========
  {
    // 가드: M0·회계 직무(호봉표·기준값) · 인사 파일 열람(직원별 급여·월별 급여).
    key: "accounting-salary",
    door: "accounting",
    label: "급여 기준 관리",
    href: "/hr/salary",
    icon: "💰",
    desc: "호봉표·기준값·직원별 급여 설정",
    show: { kind: "m0OrRoleOrPersonnel", role: "accounting" },
  },
  {
    // 가드는 /hr/salary 와 같은 resolveSalaryAccess(M0 또는 accounting).
    key: "accounting-payouts",
    door: "accounting",
    label: "강사비 지출표",
    href: "/hr/payouts",
    icon: "🧾",
    desc: "정산 확정분 지급 내역·계좌·합계, 엑셀 내려받기",
    show: { kind: "m0OrRole", role: "accounting" },
  },
  {
    // 과목 맞춤 검사 — 가드: canManageBusinessPrograms(M0 · master · business_admin), 아래 BUDGET_MATCH.
    key: "accounting-budget-match",
    door: "accounting",
    label: "과목 맞춤 검사",
    href: "/business-years/budget-match",
    icon: "🧮",
    desc: "과목별 사업 예산 합계와 연간 예산 맞춰 보기",
    show: BUDGET_MATCH,
  },
  {
    // 예산집행내역 — 가드: lib/financeBudget canViewBudget(관장·부장·회계 직무). 메뉴는 M0·회계 직무.
    key: "accounting-budget",
    door: "accounting",
    label: "예산집행내역",
    href: "/finance/budget",
    icon: "📊",
    desc: "세목·예산출처별 현액·계약·잔액·지출·월별 — 지결·수결 결재가 끝나면 바로 반영",
    show: { kind: "m0OrRole", role: "accounting" },
  },
  {
    key: "accounting-budget-plan",
    door: "accounting",
    label: "본예산·추경",
    href: "/finance/budget/plan",
    icon: "🗂️",
    desc: "본예산 편성·추경(차수) — 결재 → 이사회 승인일 → 확정, 기정액↔추경액 비교",
    show: { kind: "m0OrRole", role: "accounting" },
  },
  {
    key: "accounting-budget-changes",
    door: "accounting",
    label: "예산 변경(수시)",
    href: "/finance/budget/changes",
    icon: "🔁",
    desc: "교부액 변경·전용·예비비·정정 결재와 변경 기록",
    show: { kind: "m0OrRole", role: "accounting" },
  },
  {
    key: "accounting-funding-sources",
    door: "accounting",
    label: "예산출처·통장",
    href: "/finance/budget/sources",
    icon: "🏦",
    desc: "보조금·공모사업·수익금 예산출처와 통장 연결",
    show: { kind: "m0OrRole", role: "accounting" },
  },
  {
    key: "accounting-finance-settings",
    door: "accounting",
    label: "회계 설정",
    href: "/finance/settings",
    icon: "⚙️",
    desc: "회계 단위·지출원·수입원·결제방법·번호 모양·전용 규칙",
    show: { kind: "m0OrRole", role: "accounting" },
  },
  {
    // 연차수당 산정 — 가드(lib/leavePayoutServer)와 같은 M0·hr·erp_finance.
    key: "hr-leave-payout",
    door: "accounting",
    label: "연차수당 산정",
    href: "/hr/leave-payout",
    icon: "💵",
    desc: "첫해 월차 리셋분·촉진 미완료 연차 잔여의 연차수당 산정표",
    show: { kind: "m0OrAnyRole", roles: ["hr", "erp_finance"] },
  },

  // ========== 👥 사람 ==========
  {
    // 담당 업무(personnelStaff)·관리자 영역(m0Personnel) 두 항목을 합쳤습니다 = 인사 파일 열람 보유자.
    //   권한·직무 지정(관리 문 admin-roles)은 같은 화면의 바로가기입니다.
    key: "admin-records",
    door: "people",
    label: "직원 인사관리",
    href: "/hr?tab=records",
    icon: "👥",
    desc: "직원 인사기록카드 열람·입력, 첨부서류",
    show: { kind: "any", of: [{ kind: "personnelStaff" }, { kind: "m0Personnel" }] },
  },
  {
    // 담당 업무(personnelStaff)·관리자 영역(m0Personnel) 합침. 배지(승인 대기)는 M0 에게만 셉니다(shellData).
    key: "hr-certificates",
    door: "people",
    label: "증명서 발급대장",
    href: "/hr/certificates",
    icon: "🧾",
    desc: "재직·경력증명서 발급·발급 기록",
    show: { kind: "any", of: [{ kind: "personnelStaff" }, { kind: "m0Personnel" }] },
    badgeDesc: (n) => (n && n > 0 ? `승인 대기 ${n}건 — 발급·기록` : "재직·경력증명서 발급·발급 기록"),
  },
  {
    // ★ 관장 지시 — M0 만. 가드(lib/hrDisciplineServer)와 같은 기준.
    key: "hr-discipline",
    door: "people",
    label: "상벌·인사위원회",
    href: "/hr/discipline",
    icon: "⚖️",
    desc: "포상·징계·경위서·인사위원회 (관장·부장 전용)",
    show: { kind: "m0" },
  },
  {
    // ★ 관장 지시 — 본인·인사 담당 불가. 가드(lib/hrEvaluationServer)와 같은 M0 기준.
    key: "hr-evaluations",
    door: "people",
    label: "인사평가",
    href: "/hr/evaluations",
    icon: "📈",
    desc: "근무성적평정(운영규정 33조) — 관장·부장 전용",
    show: { kind: "m0" },
  },
  {
    // hr 직무(서식)·인사 파일 열람(직원별 계약) + 관리자 영역(M0) 합침.
    key: "hr-contracts",
    door: "people",
    label: "계약서",
    href: "/hr/contracts",
    icon: "📝",
    desc: "근로·연봉계약서 작성·발송·서명 현황",
    show: { kind: "any", of: [{ kind: "roleOrPersonnel", role: "hr" }, { kind: "m0" }] },
  },
  {
    // 회계(personnel)·인사(M0·hr) 두 항목을 합쳤습니다. 가드(lib/leavePromotionServer)는 M0·hr·인사 파일 열람.
    key: "hr-leave-promotion",
    door: "people",
    label: "연차 사용촉진",
    href: "/hr/leave-plans",
    icon: "🌴",
    desc: "1차 촉구·사용계획·2차 지정 통보 진행 현황과 서식",
    show: { kind: "any", of: [{ kind: "personnel" }, { kind: "m0OrRole", role: "hr" }] },
  },
  {
    // 가드(lib/erp/view resolveDutyDashboardViewer)와 같은 M0 또는 hr 직무.
    key: "hr-duty-dashboard",
    door: "people",
    label: "복무·연차 대시보드",
    href: "/hr/duty-dashboard",
    icon: "📉",
    desc: "부재·출장·초과근무·연차 잔여 현황과 그래프 (ERP)",
    show: { kind: "m0OrRole", role: "hr" },
  },
  {
    // hr 직무(일정)·인사 파일 열람(현황판) + 관리자 영역(M0) 합침.
    key: "hr-trainings",
    door: "people",
    label: "의무교육 현황",
    href: "/hr/trainings",
    icon: "🎓",
    desc: "법정 의무교육 등록·이수 현황",
    show: { kind: "any", of: [{ kind: "roleOrPersonnel", role: "hr" }, { kind: "m0" }] },
    badgeDesc: (n) =>
      n == null ? "법정 의무교육 등록·이수 현황" : n > 0 ? `미이수 총 ${n}건 — 등록·현황판` : "올해 모두 이수 완료 ✓",
  },
  {
    // 가드: requireHrAdmin("recruitment") — 채용과 같이 M0 만.
    key: "admin-external-judges",
    door: "people",
    label: "외부 심사위원",
    href: "/hr/external-judges",
    icon: "🧑‍⚖️",
    desc: "심사위원 명단 관리·채용별 배정",
    show: { kind: "m0" },
  },
  {
    // 상조회 담당(mutual)·관리자 영역(M0) 합침. 전 직원 열람은 모두의 도구 '상조회 현황'.
    key: "mutual-manage",
    door: "people",
    label: "상조회 관리",
    href: "/hr/mutual/ledger",
    icon: "🤲",
    desc: "회비·장부, 경조사 지출, 연도 마감",
    show: { kind: "any", of: [{ kind: "role", role: "mutual" }, { kind: "m0" }] },
  },
  {
    // ★ 2026-12 관장 결정: 채용은 M0 만(채용 직무는 폐지).
    //   가드도 같은 기준(app/(app)/hr/actions.ts resolveHrAccess — 채용 영역은 M0 만).
    key: "recruitment-manage",
    door: "people",
    label: "채용 관리",
    href: "/hr?tab=recruitment",
    icon: "📢",
    desc: "공고 작성·게시, 지원자 전형·합격자 전환",
    show: { kind: "m0" },
  },

  // ========== 🏛️ 시설·안전 — 가드가 `isM0 || facility` ==========
  { key: "facility-assets", door: "facility", label: "비품관리", href: "/hr/facility/assets", icon: "📦", desc: "비품 대장·장소 관리·엑셀", show: FACILITY },
  { key: "facility-safety", door: "facility", label: "안전점검", href: "/hr/facility/safety", icon: "🦺", desc: "월별 안전점검표·PDF 출력", show: FACILITY },
  { key: "facility-driving", door: "facility", label: "운행기록", href: "/hr/facility/driving", icon: "🚗", desc: "차량 운행일지 조회·월별 운행대장", show: FACILITY },
  { key: "facility-rentals", door: "facility", label: "대관예약", href: "/hr/facility/rentals", icon: "🏛️", desc: "홈페이지 대관·청소년 공간 예약 조회 (조회 전용)", show: FACILITY },
  {
    key: "facility-institution-visits",
    door: "facility",
    label: "기관방문 대장",
    href: "/hr/facility/institution-visits",
    icon: "🏢",
    desc: "홈페이지 기관방문 신청 + 방문 결과 정리·통계",
    show: FACILITY,
  },

  // ========== 📣 소통·홍보 ==========
  {
    // 공통(전 직원)·관리자(M0) 두 항목을 합쳤습니다 — 전 직원.
    key: "common-mail",
    door: "comms",
    label: "공용 메일함",
    href: "/mail",
    icon: "📬",
    desc: "센터 대표 메일 확인·담당 지정 (할 일 없음)",
    show: { kind: "any", of: [{ kind: "everyone" }, { kind: "m0" }] },
    badgeDesc: mailDesc,
  },
  {
    // 가드: 로그인만 — 본인 구글 받은편지함(읽기 전용). 연결 전이면 화면이 '메일 연결하기' 안내(app/(app)/mail/me).
    key: "comms-my-mail",
    door: "comms",
    label: "내 메일",
    href: "/mail/me",
    icon: "📧",
    desc: "내 구글 메일 받은편지함 보기·검색 (나만 보기) · 공용 업무로 넘기기",
    show: { kind: "everyone" },
  },
  {
    key: "common-sms",
    door: "comms",
    label: "문자 발송",
    href: "/sms",
    icon: "✉️",
    desc: "방과후 보호자·직접 입력 번호로 문자 보내기 · 발송 이력",
    show: { kind: "smsSender" },
  },
  {
    // 조회 전용. 가드는 로그인만(app/(app)/press-news/data.ts loadPressNews).
    key: "common-press-news",
    door: "comms",
    label: "언론보도",
    href: "/press-news",
    icon: "📰",
    desc: "우리 센터 기사 목록·홍보 실적 연결 현황 (조회)",
    show: { kind: "everyone" },
  },
  {
    // 관장 결정(docs/PRESS_AUTOMATION.md): 기자 명단은 관장 전용 → managerAdmin.
    key: "admin-press",
    door: "comms",
    label: "보도자료 기자",
    href: "/press",
    icon: "🗞️",
    desc: "기자 명단 관리·기사 확인(승인/제외)·지금 수집",
    show: { kind: "managerAdmin" },
  },
  {
    // 보도자료 작성·AI 초안·기자 골라 mail@onnainna.kr 로 발송(2026-12). 가드 isManagerAdmin.
    key: "comms-press-releases",
    door: "comms",
    label: "보도자료 쓰고 보내기",
    href: "/press/releases",
    icon: "✉️",
    desc: "보도자료 작성(메모로 AI 초안)·받는 기자 고르기·시험 발송·한 통씩 발송",
    show: { kind: "managerAdmin" },
  },
  {
    // 가드: isPressHomepageM0(아니면 /press-news 로).
    key: "comms-press-homepage",
    door: "comms",
    label: "보도자료 홈페이지 게시",
    href: "/press-news/homepage",
    icon: "🌐",
    desc: "보도자료를 센터 홈페이지에 게시·내리기",
    show: { kind: "m0" },
  },

  // ========== 📋 감사·평가 — M0 또는 business_admin ==========
  //   바로가기는 원래 화면의 조건도 함께 봅니다(all) — 원래 화면 가드보다 넓으면 눌렀다 튕깁니다.
  {
    key: "audit-business-years",
    door: "audit",
    label: "연도별 사업",
    href: "/business-years",
    icon: "🗂️",
    desc: "해마다 운영할 사업·분류·재원(보조사업) 정리",
    show: { kind: "all", of: [AUDIT, { kind: "everyone" }] },
    shortcutOf: "common-business-years",
  },
  {
    key: "audit-business-results",
    door: "audit",
    label: "사업실적",
    href: "/business-results",
    icon: "📊",
    desc: "월별 실적 취합·검토·결과보고서",
    show: { kind: "all", of: [AUDIT, { kind: "everyone" }] },
    shortcutOf: "common-business-results",
  },
  {
    key: "audit-org-records",
    door: "audit",
    label: "기관 대장",
    href: "/hr/org-records",
    icon: "🏆",
    desc: "업무협약 체결 현황·수상 현황",
    show: { kind: "all", of: [AUDIT, { kind: "everyone" }] },
    shortcutOf: "common-org-records",
  },
  {
    // 기관방문 화면 가드는 `isM0 || facility` — business_admin 이라도 facility 직무가 없으면 숨깁니다.
    key: "audit-visit-stats",
    door: "audit",
    label: "기관방문 통계",
    href: "/hr/facility/institution-visits?tab=stats",
    icon: "📈",
    desc: "기관방문 통계·엑셀",
    show: { kind: "all", of: [AUDIT, FACILITY] },
    shortcutOf: "facility-institution-visits",
  },
  {
    key: "audit-budget-match",
    door: "audit",
    label: "과목 맞춤 검사",
    href: "/business-years/budget-match",
    icon: "🧮",
    desc: "과목별 사업 예산 합계와 연간 예산 맞춰 보기",
    show: { kind: "all", of: [AUDIT, BUDGET_MATCH] },
    shortcutOf: "accounting-budget-match",
  },
  { key: "audit-inspection", door: "audit", label: "행정사무감사 자료", href: "", icon: "🏛", desc: "행정사무감사 요구자료 정리", show: AUDIT, pending: true },
  { key: "audit-supervision", door: "audit", label: "지도점검 자료", href: "", icon: "🔎", desc: "지도점검 대비 자료 정리", show: AUDIT, pending: true },
  { key: "audit-evaluation", door: "audit", label: "종합평가 지표", href: "", icon: "🏅", desc: "청소년시설 종합평가 지표별 자료", show: AUDIT, pending: true },

  // ========== 🛠 관리 ==========
  {
    // /admin 가드(isManagerAdmin)가 m0 보다 좁습니다.
    key: "admin-console",
    door: "admin",
    label: "관리자 대시보드",
    href: "/admin",
    icon: "🛠",
    desc: "직원 계정·활동 통계 등 관리자 전용 화면",
    show: { kind: "managerAdmin" },
  },
  {
    // 화면은 사람 문의 '직원 인사관리'(/hr?tab=records)와 같습니다 — 찾는 이름이 달라 바로가기로 둡니다.
    key: "admin-roles",
    door: "admin",
    label: "권한·직무 지정",
    href: "/hr?tab=records",
    icon: "🔑",
    desc: "권한등급·담당 직무 변경 (인사기록카드 편집)",
    show: { kind: "m0Personnel" },
    shortcutOf: "admin-records",
  },
  {
    // /admin/erp 가드도 isManagerAdmin(관장·master).
    key: "admin-erp",
    door: "admin",
    label: "ERP 연동 상태",
    href: "/admin/erp",
    icon: "🔄",
    desc: "ERP·홈페이지 동기화 현황과 수동 동기화",
    show: { kind: "managerAdmin" },
  },
  {
    // 가드: resolveBackupAccess(M0).
    key: "admin-backup",
    door: "admin",
    label: "데이터 백업",
    href: "/hr/backup",
    icon: "💾",
    desc: "DB·파일 백업 상태 확인, 구글 드라이브 내보내기",
    show: { kind: "m0" },
  },
  {
    // 가드: canViewSensitiveAdmin(M0).
    key: "admin-sensitive",
    door: "admin",
    label: "민감정보 열람 기록",
    href: "/admin/sensitive",
    icon: "🕵️",
    desc: "주민번호·계좌 등 민감정보 열람 로그",
    show: { kind: "m0" },
  },
  {
    // 가드: M0(구글 로그인 세션 기준, lib/mailConnect). 공용 계정(mail@onnainna.kr) 구글 연결·상태·오류.
    key: "admin-mail-accounts",
    door: "admin",
    label: "메일 계정 연결",
    href: "/admin/mail-accounts",
    icon: "🔗",
    desc: "공용 메일(mail@onnainna.kr) 구글 연결 · 수집 상태·오류",
    show: { kind: "m0" },
  },
  {
    // 결재·문서 문의 '위임전결·부재 설정' 바로가기 — 관리 문에서도 찾게(같은 화면·같은 가드).
    key: "admin-approval-settings",
    door: "admin",
    label: "위임전결·부재 설정",
    href: "/approvals/admin",
    icon: "⚖️",
    desc: "전자결재 위임전결 표·관장 부재(대결) 기간·결재선 틀",
    show: { kind: "director" },
    shortcutOf: "docs-approval-admin",
  },
  // 이전 기능 — 활동일지 계열. 관장에게만, 접힌 상태가 기본. 주소·화면·데이터는 그대로입니다.
  {
    key: "legacy-activities",
    door: "admin",
    label: "활동일지",
    href: "/activities",
    icon: "📒",
    desc: "외근·출장·교육 활동 기록 조회",
    show: { kind: "managerAdmin" },
    legacy: true,
  },
  {
    key: "legacy-new",
    door: "admin",
    label: "활동 작성",
    href: "/new",
    icon: "✍️",
    desc: "외근·출장·교육 활동 새로 쓰기",
    show: { kind: "managerAdmin" },
    legacy: true,
  },
];

// 사이드바·드로어 맨 위 '메인' 링크 — 배열 밖 상수.
export const MENU_HOME = {
  key: "__home__",
  label: "메인",
  href: "/",
  icon: "🏠",
} as const;

// --- 판정·조회 헬퍼 (순수 함수) ---------------------------------------

export type MenuContext = {
  isM0: boolean;
  roles: ReadonlySet<string> | string[];
  // /admin 진입 가능 여부(isManagerAdmin). 모르면 false(좁게).
  isManagerAdmin?: boolean;
  // 인사 파일 열람(personnel) 보유 — lib/personnelAccess. 모르면 false(좁게).
  isPersonnel?: boolean;
  // 데이터 조건(MenuDataCondition)의 값. 모르면 해당 항목을 숨깁니다.
  hasMyTrainings?: boolean;
  // 문자 발송 가능(lib/smsAccess smsSendAllowed). 모르면 false(좁게).
  canSendSms?: boolean;
  // 직급이 '관장'(drivers.rank) — 로그인 방식과 무관. 모르면 false(좁게).
  isDirector?: boolean;
};

function hasRole(ctx: MenuContext, role: string): boolean {
  return Array.isArray(ctx.roles) ? ctx.roles.includes(role) : ctx.roles.has(role);
}

function meetsDataCondition(item: MenuItem, ctx: MenuContext): boolean {
  switch (item.when) {
    case undefined:
      return true;
    case "myTrainings":
      return ctx.hasMyTrainings === true;
  }
}

export function canSeeMenuItem(item: MenuItem, ctx: MenuContext): boolean {
  if (!meetsDataCondition(item, ctx)) return false;
  return meetsVisibility(item.show, ctx);
}

// 권한 조건 하나만 판정 — 메뉴 항목과 검색용 바로가기(lib/menuSearch)가 같은 규칙을 씁니다.
export function meetsVisibility(show: MenuVisibility, ctx: MenuContext): boolean {
  switch (show.kind) {
    case "everyone":
      return true;
    case "m0":
      return ctx.isM0;
    case "role":
      return hasRole(ctx, show.role);
    case "m0OrRole":
      return ctx.isM0 || hasRole(ctx, show.role);
    case "m0OrAnyRole":
      return ctx.isM0 || show.roles.some((r) => hasRole(ctx, r));
    case "personnel":
      return ctx.isPersonnel === true;
    case "personnelStaff":
      return ctx.isPersonnel === true && !ctx.isM0;
    case "m0Personnel":
      return ctx.isM0 && ctx.isPersonnel === true;
    case "roleOrPersonnel":
      return hasRole(ctx, show.role) || (ctx.isPersonnel === true && !ctx.isM0);
    case "m0OrRoleOrPersonnel":
      return ctx.isM0 || hasRole(ctx, show.role) || ctx.isPersonnel === true;
    case "managerAdmin":
      return ctx.isManagerAdmin === true;
    case "director":
      return ctx.isDirector === true;
    case "smsSender":
      return ctx.canSendSms === true;
    case "any":
      return show.of.some((s) => meetsVisibility(s, ctx));
    case "all":
      return show.of.every((s) => meetsVisibility(s, ctx));
  }
}

// 한 문에서 이 사람에게 보일 항목들 — 배열 순서를 그대로 지킵니다.
export function menuItemsForDoor(door: MenuDoor, ctx: MenuContext): MenuItem[] {
  return MENU_ITEMS.filter((i) => i.door === door && canSeeMenuItem(i, ctx));
}

// 문이 이 사람에게 열리는가 — 들어가 볼 메뉴(준비 중·이전 기능 제외)가 하나라도 있을 때만.
export function doorHasContent(items: MenuItem[]): boolean {
  return items.some((i) => !i.pending && !i.legacy);
}

export function menuItemByKey(key: string): MenuItem | undefined {
  return MENU_ITEMS.find((i) => i.key === key);
}

// 설명 — 배지 숫자(경로별)를 반영합니다. 우선순위: badgeDesc(badges[href]) > desc
export function menuItemDesc(item: MenuItem, badges?: Record<string, number | undefined>): string {
  if (item.badgeDesc) return item.badgeDesc(badges?.[item.href]);
  return item.desc;
}
