// =====================================================================
// 메뉴 노출 조건 검증 — lib/menu.ts 는 순수 모듈이라 DB 없이 확인합니다.
//
//   왜 필요한가:
//     메뉴 조건과 라우트 가드가 어긋나면 두 가지로 터집니다.
//       · 메뉴가 넓으면  → 눌렀는데 홈으로 튕긴다
//       · 메뉴가 좁으면  → 들어갈 수 있는데 진입점이 없다(주소를 직접 쳐야 함)
//
//   2026-12 "문" 구조 개편 — 아래를 추가로 확인합니다.
//     · 모든 주소가 정확히 한 문에만 있음(바로가기 shortcutOf 제외)
//     · 같은 주소 항목을 합친 뒤에도, 예전에 보이던 사람은 여전히 봄(채용 제외)
//     · 채용은 M0 만
// =====================================================================

import {
  MENU_DOORS,
  MENU_ITEMS,
  canSeeMenuItem,
  meetsVisibility,
  menuItemsForDoor,
  type MenuContext,
  type MenuVisibility,
} from "../lib/menu";
import { buildMenuTree, favoriteItems } from "../lib/menuTree";
import { EMPLOYEE_ROLES, isEmployeeRoleKey } from "../lib/employeeRoles";
import { findActive, matchScore } from "../lib/menuActive";
import { PENDING_TASK_DOOR, doorTaskCounts } from "../lib/pendingTaskDoors";
import { SEARCH_SHORTCUTS, buildSearchIndex, searchEntries } from "../lib/menuSearch";

function assert(cond: boolean, message: string) {
  if (!cond) throw new Error(message);
}

const ctx = (isM0: boolean, roles: string[], isPersonnel = false): MenuContext => ({
  isM0,
  roles: new Set(roles),
  isPersonnel,
});

function item(key: string) {
  const it = MENU_ITEMS.find((i) => i.key === key);
  if (!it) throw new Error(`메뉴 항목이 없습니다: ${key}`);
  return it;
}
const sees = (c: MenuContext, key: string) => canSeeMenuItem(item(key), c);
const hrefOf = (k: string) => item(k).href;

// --- 0) 기본 — key 중복·경로·문 ------------------------------------------
const keys = MENU_ITEMS.map((i) => i.key);
assert(new Set(keys).size === keys.length, "MENU_ITEMS 의 key 가 중복됩니다(화면 React key 로도 쓰입니다).");
for (const i of MENU_ITEMS) {
  assert(i.pending === true || i.href.length > 0, `${i.key}: 경로가 비어 있는데 pending 이 아닙니다.`);
  assert((MENU_DOORS as readonly string[]).includes(i.door), `${i.key}: 모르는 문(${i.door}).`);
  if (i.shortcutOf) {
    const orig = MENU_ITEMS.find((o) => o.key === i.shortcutOf);
    assert(!!orig, `${i.key}: shortcutOf 대상(${i.shortcutOf})이 없습니다.`);
    assert(!orig!.shortcutOf, `${i.key}: 바로가기의 바로가기는 안 됩니다.`);
    assert(orig!.href.split("?")[0] === i.href.split("?")[0], `${i.key}: 바로가기 주소가 원래 화면과 다릅니다.`);
  }
}
// 배열이 문 순서대로 — 같은 문 항목은 붙어 있어야 화면 순서가 예측됩니다.
{
  const order = MENU_ITEMS.map((i) => MENU_DOORS.indexOf(i.door));
  assert(order.every((v, i) => i === 0 || v >= order[i - 1]), "MENU_ITEMS 가 문 순서(MENU_DOORS)대로가 아닙니다.");
  // 소제목도 붙어 있어야 합니다.
  for (const d of MENU_DOORS) {
    const secs = MENU_ITEMS.filter((i) => i.door === d).map((i) => i.section ?? "");
    const seen = new Set<string>();
    secs.forEach((s, i) => {
      if (i > 0 && s !== secs[i - 1]) {
        assert(!seen.has(s), `${d}: 소제목 '${s}' 항목이 떨어져 있습니다.`);
      }
      seen.add(secs[i - 1] ?? "");
    });
  }
}

// --- 1) 모든 주소가 정확히 한 문에만(바로가기 제외) -----------------------
{
  const byHref = new Map<string, string[]>();
  for (const i of MENU_ITEMS) {
    if (i.pending || i.shortcutOf) continue;
    byHref.set(i.href, [...(byHref.get(i.href) ?? []), `${i.key}(${i.door})`]);
  }
  for (const [h, ks] of byHref) assert(ks.length === 1, `주소 ${h} 가 여러 곳에 있습니다: ${ks.join(", ")}`);
}

// --- 2) 문 배정 -------------------------------------------------------
const EXPECT_DOORS: Record<string, string[]> = {
  mine: ["my-profile", "my-contracts", "my-certificates", "my-trainings", "my-password", "my-pin", "my-mail-settings"],
  tools: ["common-duty-board", "common-announcements", "common-credentials", "common-cards", "common-partners", "common-mutual"],
  docs: ["docs-approvals", "docs-draft", "docs-doc-templates", "docs-approval-admin", "common-seal-register", "common-org-records", "admin-seal", "docs-expense", "docs-revenue", "docs-inbound", "docs-outbound"],
  business: [
    "common-business-years", "business-survey-templates", "common-business-results", "common-clubs", "saem-instructors",
  ],
  bangka: ["bangka-members", "bangka-enroll", "bangka-posts", "bangka-meals", "bangka-events", "bangka-absences"],
  accounting: ["accounting-salary", "accounting-payouts", "accounting-budget-match", "accounting-budget", "accounting-budget-plan", "accounting-budget-changes", "accounting-funding-sources", "accounting-finance-settings", "hr-leave-payout"],
  people: [
    "admin-records", "hr-certificates", "hr-discipline", "hr-evaluations", "hr-contracts", "hr-leave-promotion",
    "hr-duty-dashboard", "hr-trainings", "admin-external-judges", "mutual-manage", "recruitment-manage",
  ],
  facility: ["facility-assets", "facility-safety", "facility-driving", "facility-rentals", "facility-institution-visits"],
  comms: ["common-mail", "comms-my-mail", "common-sms", "common-press-news", "admin-press", "comms-press-releases", "comms-press-homepage"],
  audit: [
    "audit-business-years", "audit-business-results", "audit-org-records", "audit-visit-stats", "audit-budget-match",
    "audit-inspection", "audit-supervision", "audit-evaluation",
  ],
  admin: ["admin-console", "admin-roles", "admin-erp", "admin-backup", "admin-sensitive", "admin-mail-accounts", "admin-approval-settings", "legacy-activities", "legacy-new"],
};
for (const d of MENU_DOORS) {
  const got = MENU_ITEMS.filter((i) => i.door === d).map((i) => i.key);
  assert(JSON.stringify(got) === JSON.stringify(EXPECT_DOORS[d]), `${d} 문 항목이 예상과 다릅니다:\n  ${got.join(",")}`);
}
// 방과후아카데미 — 별도 문. 사업 문에는 방카 항목·'방과후아카데미' 소제목이 남지 않음.
assert(!MENU_ITEMS.some((i) => i.door === "business" && (i.key.startsWith("bangka-") || i.section === "방과후아카데미")), "사업 문에 방과후아카데미 항목·소제목이 남아 있습니다.");
assert(MENU_ITEMS.filter((i) => i.href.startsWith("/bangka")).every((i) => i.door === "bangka"), "방카 주소는 모두 방과후아카데미 문에 있어야 합니다.");
assert(MENU_ITEMS.filter((i) => i.door === "bangka").every((i) => !i.section && i.show.kind === "m0OrRole" && i.show.role === "bangka"), "방과후아카데미 문 항목은 모두 M0 또는 bangka 직무, 소제목 없음이어야 합니다.");
// 만족도 양식 — 가드 canManageBusinessPrograms(M0·business_admin), 일반 직원에게는 안 보임.
assert(hrefOf("business-survey-templates") === "/business-years/surveys", "만족도 양식 주소가 다릅니다.");
assert(sees(ctx(true, []), "business-survey-templates") && sees(ctx(false, ["business_admin"]), "business-survey-templates"), "만족도 양식은 M0·business_admin 에게 보여야 합니다.");
assert(!sees(ctx(false, []), "business-survey-templates") && !sees(ctx(false, ["hr"]), "business-survey-templates"), "만족도 양식은 일반 직원에게 안 보여야 합니다(화면 가드와 같게).");
assert(MENU_ITEMS.filter((i) => i.door === "audit" && !i.pending).every((i) => !!i.shortcutOf), "감사·평가 문의 링크는 모두 바로가기여야 합니다.");
assert(hrefOf("audit-visit-stats") === "/hr/facility/institution-visits?tab=stats", "기관방문 통계 바로가기 주소가 다릅니다.");
assert(
  MENU_ITEMS.filter((i) => i.legacy).every((i) => i.door === "admin" && i.show.kind === "managerAdmin"),
  "이전 기능은 관리 문 안, 관장에게만이어야 합니다.",
);
// 새 항목 주소 — 이미 있던 화면 주소 그대로.
assert(hrefOf("my-password") === "/profile/password" && hrefOf("my-pin") === "/profile/pin", "내 것 새 항목 주소가 다릅니다.");
assert(hrefOf("common-announcements") === "/announcements", "공지사항 주소가 다릅니다.");
assert(hrefOf("comms-press-homepage") === "/press-news/homepage" && item("comms-press-homepage").show.kind === "m0", "보도자료 홈페이지 게시는 /press-news/homepage, M0 여야 합니다.");
assert(hrefOf("admin-backup") === "/hr/backup" && item("admin-backup").show.kind === "m0", "데이터 백업은 /hr/backup, M0 여야 합니다.");
assert(hrefOf("admin-sensitive") === "/admin/sensitive" && item("admin-sensitive").show.kind === "m0", "민감정보 열람 기록은 /admin/sensitive, M0 여야 합니다.");
// 구글 메일 연결 — 공용 계정 연결은 M0, 내 메일 설정은 전원(본인 것만).
assert(hrefOf("admin-mail-accounts") === "/admin/mail-accounts" && item("admin-mail-accounts").show.kind === "m0", "메일 계정 연결은 /admin/mail-accounts, M0 여야 합니다.");
assert(hrefOf("comms-my-mail") === "/mail/me" && item("comms-my-mail").show.kind === "everyone", "내 메일은 /mail/me, 전원이어야 합니다.");
assert(hrefOf("my-mail-settings") === "/profile/mail" && item("my-mail-settings").show.kind === "everyone", "내 메일 설정은 /profile/mail, 전원이어야 합니다.");
assert(sees(ctx(true, []), "admin-mail-accounts") && !sees(ctx(false, []), "admin-mail-accounts"), "메일 계정 연결은 M0 에게만 보여야 합니다.");

// --- 3) 합친 뒤에도 예전에 보이던 사람은 여전히 봄(채용 제외) -------------------
//   예전(2026-12 개편 직전) lib/menu.ts 의 60개 항목 — [주소, 조건]. 주소가 같은 항목이 여럿이면
//   그중 하나라도 보이던 사람은 지금도 그 주소를 어딘가(바로가기 포함)에서 봐야 합니다.
//   'my-trainings' 의 데이터 조건(when)은 그대로라 hasMyTrainings 를 켠 상태로 비교합니다.
const OLD: [string, MenuVisibility][] = [
  ["/profile/hr", { kind: "everyone" }],
  ["/profile/hr#contracts", { kind: "everyone" }],
  ["/profile/hr#my-certificates", { kind: "everyone" }],
  ["/profile/hr#my-trainings", { kind: "everyone" }],
  ["/mail", { kind: "everyone" }],
  ["/sms", { kind: "smsSender" }],
  ["/press-news", { kind: "everyone" }],
  ["/business-results", { kind: "everyone" }],
  ["/business-years", { kind: "everyone" }],
  ["/hr/clubs", { kind: "everyone" }],
  ["/hr/saems/instructors", { kind: "everyone" }],
  ["/hr/org-records", { kind: "everyone" }],
  ["/seal-register", { kind: "everyone" }],
  ["/hr/partners", { kind: "everyone" }],
  ["/hr/cards", { kind: "everyone" }],
  ["/duties", { kind: "everyone" }],
  ["/hr/mutual/ledger", { kind: "everyone" }],
  ["/hr/credentials", { kind: "everyone" }],
  ["/hr/facility/assets", { kind: "m0OrRole", role: "facility" }],
  ["/hr/facility/safety", { kind: "m0OrRole", role: "facility" }],
  ["/hr/facility/driving", { kind: "m0OrRole", role: "facility" }],
  ["/hr/facility/rentals", { kind: "m0OrRole", role: "facility" }],
  ["/hr/facility/institution-visits", { kind: "m0OrRole", role: "facility" }],
  ["/hr/salary", { kind: "m0OrRoleOrPersonnel", role: "accounting" }],
  ["/hr/payouts", { kind: "m0OrRole", role: "accounting" }],
  ["/hr/leave-plans", { kind: "personnel" }],
  ["/hr?tab=records", { kind: "personnelStaff" }],
  ["/hr/certificates", { kind: "personnelStaff" }],
  ["/hr/discipline", { kind: "m0" }],
  ["/hr/evaluations", { kind: "m0" }],
  ["/hr/contracts", { kind: "roleOrPersonnel", role: "hr" }],
  ["/hr/leave-plans", { kind: "m0OrRole", role: "hr" }],
  ["/hr/leave-payout", { kind: "m0OrAnyRole", roles: ["hr", "erp_finance"] }],
  ["/hr/duty-dashboard", { kind: "m0OrRole", role: "hr" }],
  ["/hr/trainings", { kind: "roleOrPersonnel", role: "hr" }],
  ["/hr/mutual/ledger", { kind: "role", role: "mutual" }],
  ["/bangka/members", { kind: "m0OrRole", role: "bangka" }],
  ["/bangka/enroll", { kind: "m0OrRole", role: "bangka" }],
  ["/bangka/posts", { kind: "m0OrRole", role: "bangka" }],
  ["/bangka/meals", { kind: "m0OrRole", role: "bangka" }],
  ["/bangka/events", { kind: "m0OrRole", role: "bangka" }],
  ["/mail", { kind: "m0" }],
  ["/hr?tab=recruitment", { kind: "m0" }],
  ["/hr?tab=records", { kind: "m0Personnel" }],
  ["/hr/trainings", { kind: "m0" }],
  ["/hr/external-judges", { kind: "m0" }],
  ["/hr/mutual/ledger", { kind: "m0" }],
  ["/hr/certificates", { kind: "m0Personnel" }],
  ["/hr/contracts", { kind: "m0" }],
  ["/hr/seal", { kind: "m0" }],
  ["/hr/saems/instructors", { kind: "m0" }],
  ["/business-results", { kind: "m0" }],
  ["/press", { kind: "managerAdmin" }],
  ["/admin/erp", { kind: "managerAdmin" }],
  ["/admin", { kind: "managerAdmin" }],
  ["/activities", { kind: "managerAdmin" }],
  ["/new", { kind: "managerAdmin" }],
];
assert(OLD.length === 57, `예전 목록 수가 다릅니다(57 — 폐지된 채용 직무 행 1개 제외): ${OLD.length}`);
{
  // 사람 유형 전부 — M0 여부 × 열람 권한 × 관장 × 문자 × 직무 묶음.
  const ROLE_SETS = [[], ["hr"], ["facility"], ["accounting"], ["mutual"], ["bangka"], ["erp_finance"], ["saem"], ["business_admin"], ["hr", "mutual", "facility"]];
  const people: MenuContext[] = [];
  for (const isM0 of [false, true])
    for (const isPersonnel of [false, true])
      for (const isManagerAdmin of [false, true])
        for (const canSendSms of [false, true])
          for (const roles of ROLE_SETS)
            people.push({ isM0, roles: new Set(roles), isPersonnel, isManagerAdmin, canSendSms, hasMyTrainings: true });
  let checked = 0;
  for (const c of people) {
    const nowHrefs = new Set(MENU_ITEMS.filter((i) => !i.pending && canSeeMenuItem(i, c)).map((i) => i.href));
    for (const [h, show] of OLD) {
      if (!meetsVisibility(show, c)) continue;
      checked++;
      assert(
        nowHrefs.has(h),
        `예전에 보이던 ${h} 가 안 보입니다 — isM0=${c.isM0} personnel=${c.isPersonnel} 관장=${c.isManagerAdmin} 직무=${[...(c.roles as Set<string>)].join("+") || "-"}`,
      );
    }
  }
  assert(checked > 1000, "비교한 경우가 너무 적습니다.");
}

// --- 4) 채용은 M0 만 --------------------------------------------------
{
  const recruitHrefs = MENU_ITEMS.filter((i) => i.href.includes("tab=recruitment"));
  assert(recruitHrefs.length === 1 && recruitHrefs[0].key === "recruitment-manage", "채용 관리 항목은 하나여야 합니다.");
  assert(sees(ctx(true, []), "recruitment-manage"), "M0 는 채용 관리를 봅니다.");
  // 채용 직무는 폐지 — 직무 목록에 없어야 하고, 어떤 직무를 다 가져도 M0 가 아니면 안 보입니다.
  assert(!EMPLOYEE_ROLES.some((r) => r.key === "recruitment") && !isEmployeeRoleKey("recruitment"), "채용(recruitment) 직무가 직무 목록에 남아 있습니다.");
  const allRoles = EMPLOYEE_ROLES.map((r) => r.key);
  assert(!sees(ctx(false, allRoles, true), "recruitment-manage"), "직무를 모두 가져도 M0 가 아니면 채용 관리가 안 보여야 합니다.");
  assert(!sees(ctx(false, ["hr"], true), "recruitment-manage"), "인사 담당·열람 권한자도 M0 가 아니면 채용 관리가 안 보여야 합니다.");
  assert(sees(ctx(true, []), "admin-external-judges") && !sees(ctx(false, allRoles, true), "admin-external-judges"), "외부 심사위원도 M0 만.");
  // 검색에도 안 나옵니다.
  const recr = buildSearchIndex(ctx(false, allRoles, true));
  assert(!recr.some((e) => e.href.includes("tab=recruitment") || e.href === "/hr/external-judges"), "M0 아닌 사람 검색에 채용이 나오면 안 됩니다.");
  assert(buildSearchIndex(ctx(true, [])).some((e) => e.href === "/hr?tab=recruitment"), "M0 검색에는 채용 관리가 나와야 합니다.");
}

// --- 5) 조건 — 가드가 `isM0 || 직무` 인 항목 ------------------------------
for (const [key, role] of [
  ["facility-assets", "facility"], ["facility-safety", "facility"], ["facility-driving", "facility"],
  ["facility-rentals", "facility"], ["facility-institution-visits", "facility"], ["accounting-salary", "accounting"],
  ["bangka-members", "bangka"], ["bangka-enroll", "bangka"], ["bangka-posts", "bangka"], ["bangka-meals", "bangka"], ["bangka-events", "bangka"],
  ["bangka-absences", "bangka"],
] as const) {
  assert(sees(ctx(true, []), key), `${key}: 직무 없는 M0 에게 보여야 합니다(가드가 isM0 || ${role}).`);
  assert(sees(ctx(false, [role]), key), `${key}: ${role} 직무 보유자에게 보여야 합니다.`);
  assert(!sees(ctx(false, ["saem"]), key), `${key}: M0 도 ${role} 직무도 아니면 보이면 안 됩니다.`);
}
// 인사 파일 — 열람 권한(personnel) 기준. hr·회계 직무만으로는 안 보임.
for (const key of ["admin-records", "hr-certificates"]) {
  assert(sees(ctx(true, [], true), key) && sees(ctx(false, [], true), key), `${key}: 인사 파일 열람 보유자(M0 포함)에게 보여야 합니다.`);
  assert(!sees(ctx(true, []), key), `${key}: 열람 권한 없는 M0 권한등급에는 안 보입니다.`);
  assert(!sees(ctx(false, ["hr", "accounting"]), key), `${key}: hr·회계 직무만으로는 보이면 안 됩니다.`);
}
assert(!sees(ctx(false, ["accounting"]), "hr-leave-promotion"), "회계 직무만으로는 연차 사용촉진이 안 보입니다.");
// 감사·평가 — M0 또는 business_admin, 기관방문 통계는 시설 가드도 함께.
assert(sees(ctx(true, []), "audit-business-years") && sees(ctx(false, ["business_admin"]), "audit-business-years"), "감사·평가는 M0·business_admin 에게 보여야 합니다.");
assert(!sees(ctx(false, ["hr"]), "audit-business-years"), "감사·평가는 그 밖의 직원에게 안 보입니다.");
assert(!sees(ctx(false, ["business_admin"]), "audit-visit-stats"), "시설 직무 없는 business_admin 에게 기관방문 통계(가드 isM0||facility)가 보이면 튕깁니다.");
assert(sees(ctx(false, ["business_admin", "facility"]), "audit-visit-stats"), "business_admin + facility 는 기관방문 통계를 봅니다.");
// 과목 맞춤 검사 — 가드 canManageBusinessPrograms(M0·business_admin). 회계 문 '예산' 은 그 화면으로 연결.
{
  assert(hrefOf("accounting-budget-match") === "/business-years/budget-match", "과목 맞춤 검사 주소가 다릅니다.");
  assert(!item("accounting-budget").pending && hrefOf("accounting-budget") === "/finance/budget", "회계 문 '예산집행내역' 은 /finance/budget 이어야 합니다.");
  assert(hrefOf("accounting-budget-plan") === "/finance/budget/plan" && hrefOf("accounting-budget-changes") === "/finance/budget/changes" && hrefOf("accounting-funding-sources") === "/finance/budget/sources", "예산 화면 주소가 다릅니다.");
  assert(item("audit-budget-match").shortcutOf === "accounting-budget-match", "감사·평가 문의 과목 맞춤 검사는 바로가기여야 합니다.");
  for (const key of ["accounting-budget-match", "audit-budget-match"]) {
    assert(sees(ctx(true, []), key) && sees(ctx(false, ["business_admin"]), key), `${key}: M0·business_admin 에게 보여야 합니다.`);
    assert(!sees(ctx(false, ["accounting"]), key) && !sees(ctx(false, ["hr"], true), key), `${key}: 그 밖의 직원에게는 안 보입니다(화면 가드).`);
  }
  assert(sees(ctx(true, []), "accounting-budget") && sees(ctx(false, ["accounting"]), "accounting-budget"), "'예산집행내역' 은 M0·회계 직무에게 보여야 합니다.");
  assert(!sees(ctx(false, []), "accounting-budget") && !sees(ctx(false, ["business_admin"]), "accounting-budget-plan"), "회계 직무가 없으면 예산 화면이 안 보여야 합니다.");
  const bossCtx: MenuContext = { ...ctx(true, [], true), isManagerAdmin: true };
  const at = findActive(buildMenuTree(bossCtx, {}), "/business-years/budget-match", new URLSearchParams());
  assert(at.key === "accounting-budget-match" && at.door === "accounting", `과목 맞춤 검사에서는 회계 문이 켜져야 합니다: ${at.key}`);
  assert(buildSearchIndex(bossCtx).filter((e) => e.href === "/business-years/budget-match" && e.label === "과목 맞춤 검사").length === 1, "과목 맞춤 검사가 검색에 두 번 나옵니다.");
}
// 이전 기능·ERP·관리자 대시보드 — 관장(managerAdmin)만.
for (const key of ["legacy-activities", "legacy-new", "admin-erp", "admin-console"]) {
  assert(sees({ ...ctx(true, []), isManagerAdmin: true }, key), `${key}: 관장에게는 보여야 합니다.`);
  assert(!sees(ctx(true, [], true), key), `${key}: 관장이 아닌 M0(부장)에게는 숨깁니다.`);
}
// 내 의무교육 — 교육이 있을 때만.
assert(!sees(ctx(false, []), "my-trainings"), "교육 정보가 없으면 내 의무교육을 숨깁니다.");

// --- 6) 트리·문 열림 -----------------------------------------------------
{
  // 직무 없는 일반 직원 — 내 것·모두의 도구·결재·문서·사업·소통 문만.
  const plain = buildMenuTree(ctx(false, []), {}).doors.map((d) => d.door);
  assert(JSON.stringify(plain) === JSON.stringify(["mine", "tools", "docs", "business", "comms"]), `일반 직원의 문이 예상과 다릅니다: ${plain.join(",")}`);
  // 관장 — 모든 문.
  const boss = buildMenuTree({ ...ctx(true, [], true), isManagerAdmin: true, canSendSms: true }, {}).doors.map((d) => d.door);
  assert(JSON.stringify(boss) === JSON.stringify([...MENU_DOORS]), `관장의 문이 예상과 다릅니다: ${boss.join(",")}`);
  // 준비 중만 있는 문은 열지 않습니다 — business_admin 직무만 있는 직원의 감사·평가는 바로가기가 있어 열림.
  assert(buildMenuTree(ctx(false, ["business_admin"]), {}).doors.some((d) => d.door === "audit"), "business_admin 에게 감사·평가 문이 열려야 합니다.");
  // 회계 문 — 예산(준비 중)만 보이는 사람은 없지만, 준비 중만 있으면 닫혀야 합니다.
  assert(menuItemsForDoor("accounting", ctx(false, ["accounting"])).some((i) => !i.pending), "회계 직무는 회계 문에 들어갈 메뉴가 있어야 합니다.");
  // 바로가기 원래 문 표시 — 볼 수 있을 때만.
  const aud = buildMenuTree(ctx(true, []), {}).doors.find((d) => d.door === "audit")!;
  assert(aud.items.find((i) => i.key === "audit-business-years")?.homeDoor === "사업", "감사·평가 바로가기에 원래 문(사업)이 표시돼야 합니다.");
  const toolsPlain = buildMenuTree(ctx(false, []), {}).doors.find((d) => d.door === "tools")!;
  assert(toolsPlain.items.find((i) => i.key === "common-mutual")?.homeDoor === undefined, "상조회 관리를 못 보는 직원에게 '원래 문' 표시가 나오면 안 됩니다.");
  // 방과후아카데미 문 — M0 또는 bangka 직무만, 다른 직원에게는 문 자체가 없음.
  const doorsOf = (c: MenuContext) => buildMenuTree(c, {}).doors.map((d) => d.door);
  for (const roles of [[], ["hr"], ["facility"], ["saem"], ["business_admin", "accounting"]])
    assert(!doorsOf(ctx(false, roles, true)).includes("bangka"), `M0·bangka 아닌 직원(${roles.join("+") || "-"})에게 방과후아카데미 문이 보입니다.`);
  // 순서 — bangka 직무: 업무 문 맨 앞(내 것·모두의 도구 다음). M0(직무 없음): 사업 바로 뒤.
  const staffBangka = doorsOf(ctx(false, ["bangka"]));
  assert(JSON.stringify(staffBangka) === JSON.stringify(["mine", "tools", "bangka", "docs", "business", "comms"]), `bangka 직무 직원의 문 순서가 다릅니다: ${staffBangka.join(",")}`);
  const m0Doors = doorsOf(ctx(true, []));
  assert(m0Doors.indexOf("bangka") === m0Doors.indexOf("business") + 1, `M0 의 방과후아카데미 문은 사업 바로 뒤여야 합니다: ${m0Doors.join(",")}`);
  const m0Bangka = doorsOf(ctx(true, ["bangka"]));
  assert(m0Bangka.indexOf("bangka") === 2, `bangka 직무가 있는 M0 는 방과후아카데미 문이 업무 문 맨 앞이어야 합니다: ${m0Bangka.join(",")}`);
  // 공결 배지 → 방과후아카데미 문 배지(사업 문에는 더하지 않음).
  const bk = buildMenuTree(ctx(false, ["bangka"]), { "/bangka/absences": 4 });
  assert(bk.doors.find((d) => d.door === "bangka")?.badge === 4, "방과후아카데미 문 배지가 처리할 공결 수가 아닙니다.");
  assert(bk.doors.find((d) => d.door === "bangka")?.items.find((i) => i.key === "bangka-absences")?.badge === 4, "공결 메뉴에 배지가 없습니다.");
  assert((bk.doors.find((d) => d.door === "business")?.badge ?? 0) === 0, "공결 배지가 사업 문에 더해지면 안 됩니다.");
  // 배지 — 문 합계, 바로가기는 두 번 세지 않음.
  const b = buildMenuTree(ctx(true, [], true), { "/mail": 3, "/hr/certificates": 2, "/seal-register": 1 });
  assert(b.doors.find((d) => d.door === "comms")?.badge === 3, "소통·홍보 문 배지가 메일 미처리 수가 아닙니다.");
  assert(b.doors.find((d) => d.door === "people")?.badge === 2, "사람 문 배지가 증명서 승인 대기 수가 아닙니다.");
}

// --- 7) 현재 위치 → 문 자동 판단 -------------------------------------------
{
  const empty = new URLSearchParams();
  const boss = buildMenuTree({ ...ctx(true, [], true), isManagerAdmin: true, canSendSms: true }, {});
  const at = (t: typeof boss, p: string, q = "", h = "") => findActive(t, p, new URLSearchParams(q), h);
  assert(at(boss, "/").door === "", "메인에서는 어느 문도 켜지지 않아야 합니다(문 목록).");
  // 메인(/)·어느 문에도 없는 주소 = 문 없음 — 사람 유형 전부, 해시·쿼리가 붙어도.
  //   (2026-12 버그: 준비 중 항목의 빈 경로가 "/" 로 읽혀 메인에서 결재·문서 문이 켜짐)
  assert(matchScore("", "/", new URLSearchParams()) === 0, "경로 없는 항목(준비 중)은 어느 주소와도 맞으면 안 됩니다.");
  for (const isM0 of [false, true])
    for (const roles of [[], ["hr"], ["facility"], ["business_admin", "accounting"]])
      for (const isManagerAdmin of [false, true]) {
        const t = buildMenuTree({ isM0, roles: new Set(roles), isPersonnel: isM0, isManagerAdmin, canSendSms: true, hasMyTrainings: true }, {});
        for (const [p, q, h] of [["/", "", ""], ["/", "google_error=x", ""], ["/", "", "#top"], ["/no-such-page", "", ""], ["/recruitment", "", ""]]) {
          const r = at(t, p, q, h);
          assert(r.door === "" && r.key === "", `${p}${q ? `?${q}` : ""}${h} 에서 문이 켜졌습니다(${r.door}/${r.key}) — isM0=${isM0} 직무=${roles.join("+")}`);
        }
      }
  assert(at(boss, "/business-years").door === "business", "연도별 사업은 사업 문(원래 집)이 켜져야 합니다.");
  assert(at(boss, "/hr/facility/institution-visits", "tab=stats").door === "facility", "기관방문 통계 탭은 시설·안전 문(원래 집)이어야 합니다.");
  assert(at(boss, "/hr", "tab=records").key === "admin-records", "/hr?tab=records 는 직원 인사관리(사람 문)여야 합니다.");
  assert(at(boss, "/hr", "").key === "admin-records", "/hr(탭 없음)은 records 로 열리므로 직원 인사관리여야 합니다.");
  assert(at(boss, "/hr", "tab=recruitment").key === "recruitment-manage", "/hr?tab=recruitment 는 채용 관리여야 합니다.");
  assert(at(boss, "/hr/mutual/ledger").door === "people", "상조회 관리를 볼 수 있으면 사람 문이 켜져야 합니다.");
  const plain = buildMenuTree(ctx(false, []), {});
  assert(at(plain, "/hr/mutual/ledger").door === "tools", "일반 직원은 상조회 화면에서 모두의 도구가 켜져야 합니다.");
  assert(at(plain, "/profile/hr").key === "my-profile" && at(plain, "/profile/hr").door === "mine", "/profile/hr 는 내 것 문이어야 합니다.");
  assert(at(plain, "/profile/hr", "", "#contracts").key === "my-contracts", "#contracts 면 내 계약서가 켜져야 합니다.");
  assert(at(plain, "/profile/hr", "", "#certs").key === "my-certificates", "탭이 쓰는 #certs 도 증명서 발급으로 잡혀야 합니다.");
  assert(at(plain, "/profile/hr", "", "#duty-record").key === "my-profile", "#duty-record 은 내 인사기록카드로 잡혀야 합니다.");
  assert(at(plain, "/mail", "", "#contracts").key === "common-mail", "다른 경로에서는 해시가 선택에 끼어들면 안 됩니다.");
  assert(at(boss, "/hr/facility/safety/123").key === "facility-safety", "하위 경로도 그 항목으로 잡혀야 합니다.");
  void empty;
}

// --- 7-2) 첫 화면 문 타일 — 첫 메뉴로 이동 · 확인할 일 숫자를 문별로 -------------------------
{
  const boss: MenuContext = { ...ctx(true, ["facility"], true), isManagerAdmin: true, canSendSms: true };
  const t = buildMenuTree(boss, {});
  for (const d of t.doors) {
    const first = d.items.find((i) => i.key && d.firstHref === i.href);
    assert(!!d.firstHref && !!first && !first.pending && !first.legacy, `${d.door}: 타일이 갈 첫 메뉴가 준비 중·이전 기능이면 안 됩니다.`);
  }
  assert(t.doors.find((d) => d.door === "docs")?.firstHref === "/approvals", "결재·문서 타일은 첫 메뉴(결재함)로 가야 합니다.");
  // 확인할 일 종류 → 문(사용자 지정 배정).
  const expectDoor: Record<string, string> = {
    seal: "docs", leavePromotionOverdue: "people", leavePromotionSoon: "people", leavePromotionPlanMissing: "people",
    institutionVisitCheck: "facility", instructorSeal: "business", lectureCertificate: "business", certificate: "people",
    employmentContractSign: "people", salaryContractSign: "people", appointment: "people",
    approvalTurn: "docs", approvalCooperate: "docs", approvalViewer: "docs", approvalPostConfirm: "docs", approvalRejected: "docs",
  };
  assert(JSON.stringify(Object.keys(PENDING_TASK_DOOR).sort()) === JSON.stringify(Object.keys(expectDoor).sort()), "확인할 일 종류 목록이 예상과 다릅니다.");
  for (const [k, d] of Object.entries(expectDoor)) assert(PENDING_TASK_DOOR[k as keyof typeof PENDING_TASK_DOOR] === d, `확인할 일 ${k} 은(는) ${d} 문이어야 합니다.`);
  const tasks = [
    { kind: "seal", count: 2 }, { kind: "certificate", count: 3 }, { kind: "appointment", count: 1 },
    { kind: "leavePromotionSoon", count: 4 }, { kind: "institutionVisitCheck", count: 5 }, { kind: "lectureCertificate", count: 6 },
  ] as const;
  assert(JSON.stringify(doorTaskCounts(tasks)) === JSON.stringify({ docs: 2, people: 8, facility: 5, business: 6 }), "확인할 일 문별 합계가 다릅니다.");
  // 같은 일을 메뉴 배지와 확인할 일로 두 번 세지 않음(증명서·직인), 다른 배지(메일)는 그대로.
  const tb = buildMenuTree(boss, { "/hr/certificates": 3, "/seal-register": 2, "/mail": 7 }, tasks);
  const badgeOf = (d: string) => tb.doors.find((x) => x.door === d)?.badge;
  assert(badgeOf("docs") === 2 && badgeOf("people") === 8, `문 배지가 두 번 셉니다: 결재·문서 ${badgeOf("docs")}, 사람 ${badgeOf("people")}`);
  assert(badgeOf("facility") === 5 && badgeOf("business") === 6 && badgeOf("comms") === 7, "시설·사업·소통 문 배지가 다릅니다.");
  // 전자결재 — 결재함 배지(/approvals)와 확인할 일(결재 차례 등)을 두 번 세지 않음.
  const at2 = [{ kind: "approvalTurn", count: 2 }, { kind: "approvalViewer", count: 1 }] as const;
  const ta = buildMenuTree(boss, { "/approvals": 3 }, at2);
  assert(ta.doors.find((x) => x.door === "docs")?.badge === 3, `결재함 배지가 두 번 셉니다: ${ta.doors.find((x) => x.door === "docs")?.badge}`);
  const staffTree = buildMenuTree(ctx(false, []), { "/approvals": 4 });
  const docsItems = staffTree.doors.find((x) => x.door === "docs")?.items ?? [];
  assert(docsItems.some((i) => i.href === "/approvals") && docsItems.some((i) => i.href === "/approvals/new"), "일반 직원도 결재함·내부기안 작성을 봐야 합니다.");
  assert(!docsItems.some((i) => i.href === "/approvals/admin"), "위임전결·부재 설정은 관장만 봐야 합니다.");
  // 직급 관장이면 로그인 방식(구글 관리자 여부)과 무관하게 결재·문서 문과 관리 문 둘 다에 보임.
  for (const isManagerAdmin of [false, true]) {
    const dt = buildMenuTree({ ...ctx(true, []), isManagerAdmin, isDirector: true }, {});
    const hrefsOf = (door: string) => (dt.doors.find((x) => x.door === door)?.items ?? []).map((i) => i.href);
    assert(hrefsOf("docs").includes("/approvals/admin"), `관장(관리자=${isManagerAdmin})은 결재·문서 문에서 위임전결·부재 설정을 봐야 합니다.`);
    assert(hrefsOf("admin").includes("/approvals/admin"), `관장(관리자=${isManagerAdmin})은 관리 문에서도 위임전결·부재 설정을 봐야 합니다.`);
  }
  // 직급이 관장이 아니면 구글 관리자(master)·M0 라도 안 보임(가드와 같은 판정).
  const notDir = buildMenuTree({ ...ctx(true, ["hr"], true), isManagerAdmin: true, isDirector: false }, {});
  assert(!notDir.doors.some((x) => x.items.some((i) => i.href === "/approvals/admin")), "관장 직급이 아니면 위임전결·부재 설정이 안 보여야 합니다.");
  assert(staffTree.doors.find((x) => x.door === "docs")?.badge === 4, "결재함 배지가 결재·문서 문 배지에 더해져야 합니다.");
  assert(!docsItems.some((i) => i.pending && i.label.startsWith("내부기안")), "'내부기안' 준비 중 칸은 실제 메뉴로 바뀌어야 합니다.");
  assert(docsItems.some((i) => i.key === "docs-inbound" && !i.pending && i.href === "/approvals/inbound"), "수신공문은 실제 메뉴(/approvals/inbound)여야 합니다.");
  assert(docsItems.some((i) => i.key === "docs-outbound" && i.pending), "발신공문 준비 중 칸은 유지해야 합니다.");
  assert(docsItems.some((i) => i.key === "docs-expense" && !i.pending && i.href === "/approvals/expense"), "지출결의서는 실제 메뉴(/approvals/expense)여야 합니다.");
  assert(docsItems.some((i) => i.key === "docs-revenue" && !i.pending && i.href === "/approvals/revenue"), "수입결의서는 실제 메뉴(/approvals/revenue)여야 합니다.");
}

// --- 8) 상단 검색 — 관리 동작 찾기·초성·권한 ----------------------------------------
{
  const boss: MenuContext = { ...ctx(true, [], true), isManagerAdmin: true, canSendSms: true };
  const staff = ctx(false, []);
  const bi = buildSearchIndex(boss);
  const si = buildSearchIndex(staff);
  const top = (idx: typeof bi, q: string) => searchEntries(idx, q, 5).map((e) => e.href);
  assert(
    top(bi, "기관방문 과거 자료").some((h) => h === "/admin/erp" || h.startsWith("/hr/facility/institution-visits")),
    "'기관방문 과거 자료' 로 ERP 연동 상태나 기관방문 대장이 나와야 합니다.",
  );
  assert(top(bi, "ㄱㄱㅂㅁ").some((h) => h.startsWith("/hr/facility/institution-visits")), "초성 ㄱㄱㅂㅁ 로 기관방문 대장이 나와야 합니다.");
  assert(top(bi, "ERP 동기화")[0] === "/admin/erp", "'ERP 동기화' 첫 결과는 /admin/erp 여야 합니다.");
  assert(top(bi, "급여대장 출력 순서")[0]?.startsWith("/hr/salary"), "'급여대장 출력 순서' 는 급여 화면이어야 합니다.");
  assert(top(bi, "직인").includes("/hr/seal") && top(bi, "직인").includes("/seal-register"), "'직인' 으로 기관 직인·직인사용대장이 나와야 합니다.");
  assert(top(bi, "문자 보내기")[0] === "/sms", "'문자 보내기' 는 /sms 여야 합니다.");
  assert(top(bi, "연차 사용촉진")[0] === "/hr/leave-plans", "'연차 사용촉진' 은 /hr/leave-plans 여야 합니다.");
  assert(top(bi, "백업")[0] === "/hr/backup", "'백업' 은 /hr/backup 이어야 합니다.");
  assert(top(bi, "ㅇㅊ ㅊㅈ")[0] === "/hr/leave-plans", "초성 'ㅇㅊ ㅊㅈ' 은 연차 사용촉진이어야 합니다.");
  assert(top(si, "비밀번호 변경")[0] === "/profile/password", "'비밀번호 변경' 은 /profile/password 여야 합니다.");
  assert(top(si, "공지")[0] === "/announcements", "'공지' 로 공지사항이 나와야 합니다.");
  // 같은 주소·이름은 한 번만(감사·평가 바로가기가 원래 항목과 겹치지 않게).
  assert(bi.filter((e) => e.href === "/business-years").length === 1, "연도별 사업이 검색에 두 번 나옵니다.");
  assert(bi.find((e) => e.href === "/business-years")?.where === "사업", "연도별 사업의 검색 분류는 원래 문(사업)이어야 합니다.");
  // 준비 중 항목은 검색 결과에 나오지 않습니다(문 안 사이드바에서만 회색으로).
  const pendingKeys = new Set(MENU_ITEMS.filter((i) => i.pending).map((i) => i.key));
  assert(!bi.some((e) => pendingKeys.has(e.key) || !e.href), "준비 중 항목이 검색에 나오면 안 됩니다.");
  // 권한 — 일반 직원에게는 관리 동작이 보이지 않습니다(브라우저로 내려가지도 않음).
  const hrefsOf = (idx: typeof si) => new Set(idx.map((e) => e.href));
  for (const h of ["/admin/erp", "/hr/backup", "/admin/sensitive", "/hr/seal", "/sms", "/admin?tab=accounts", "/press-news/homepage"]) {
    assert(!hrefsOf(si).has(h), `일반 직원 검색 대상에 ${h} 가 있으면 안 됩니다.`);
  }
  assert(top(si, "백업").length === 0 && top(si, "기관방문 과거").length === 0, "일반 직원에게 백업·과거 자료 가져오기가 검색되면 안 됩니다.");
  const fac = buildSearchIndex(ctx(false, ["facility"]));
  assert(fac.some((e) => e.key === "act-visit-check") && !fac.some((e) => e.key === "act-visit-backfill"), "시설관리 직무 검색 권한이 어긋납니다.");
  const keysOf = (idx: typeof bi, q: string) => searchEntries(idx, q, 5).map((e) => e.key);
  assert(keysOf(bi, "기관방문 대장 출력")[0] === "act-visit-ledger-print", "'기관방문 대장 출력' 첫 결과는 대장 출력이어야 합니다.");
  assert(keysOf(bi, "기관방문 마감")[0] === "act-visit-ledger-close", "'기관방문 마감' 첫 결과는 대장 마감이어야 합니다.");
  assert(!fac.some((e) => e.key === "act-visit-ledger-close"), "시설관리 직무(관장 아님)에게 대장 마감이 검색되면 안 됩니다.");
  const bujang = buildSearchIndex(ctx(true, [], true));
  assert(!bujang.some((e) => e.href === "/admin/erp"), "M0(관장 아님)에게 ERP 동기화가 검색되면 안 됩니다.");
  // 바로가기 key 는 메뉴 key 와도 겹치지 않아야 합니다(React key). 메뉴가 된 주소는 바로가기에서 뺐습니다.
  const allKeys = [...MENU_ITEMS.map((i) => i.key), ...SEARCH_SHORTCUTS.map((s) => s.key)];
  assert(new Set(allKeys).size === allKeys.length, "검색 바로가기 key 가 중복됩니다.");
  assert(SEARCH_SHORTCUTS.every((s) => s.href.startsWith("/")), "검색 바로가기 경로가 비었습니다.");
  for (const h of ["/hr/backup", "/admin/sensitive", "/press-news/homepage", "/profile/password"]) {
    assert(!SEARCH_SHORTCUTS.some((s) => s.href === h), `${h} 는 이제 메뉴 항목이라 검색 바로가기에서 빠져야 합니다.`);
  }
}

// ---------------------------------------------------------------------
// 8. 내 즐겨찾기 — 고정한 차례대로, 지금 볼 수 없는 메뉴·준비 중·없는 key 는 빠짐(2026-12 사이드바 2차)
// ---------------------------------------------------------------------
{
  const plain = buildMenuTree(ctx(false, []), {});
  const visible = plain.doors.flatMap((d) => d.items).filter((it) => !it.pending && !it.legacy && it.href);
  assert(visible.length >= 2, "일반 직원에게 고정할 수 있는 메뉴가 2개 이상 있어야 합니다.");
  const [a, b] = [visible[0].key, visible[1].key];
  const hidden = MENU_ITEMS.find((it) => !plain.doors.some((d) => d.items.some((x) => x.key === it.key)));
  const pending = MENU_ITEMS.find((it) => it.pending);
  const keys = [b, "없는-메뉴", a, b, ...(hidden ? [hidden.key] : []), ...(pending ? [pending.key] : [])];
  const got = favoriteItems(plain, keys).map((it) => it.key);
  assert(JSON.stringify(got) === JSON.stringify([b, a]), `즐겨찾기는 고정한 차례·중복 없이·볼 수 있는 것만이어야 합니다: ${got.join(",")}`);
  assert(favoriteItems(plain, []).length === 0, "즐겨찾기가 없으면 빈 줄이어야 합니다.");
}

console.log(`✓ key 중복 없음(${keys.length}개) · 경로 누락 없음 · 문 순서대로`);
console.log("✓ 모든 주소가 정확히 한 문에만(바로가기 제외)");
console.log("✓ 문 10개 배정 — 설계_메뉴_문배정 그대로");
console.log("✓ 같은 주소 합친 뒤에도 예전에 보이던 사람은 여전히 봄(채용 제외)");
console.log("✓ 채용은 M0 만 — 메뉴·검색");
console.log("✓ isM0 || 직무 · 인사 파일 · 감사·평가 · 관장 전용 조건");
console.log("✓ 문 열림(볼 메뉴가 있을 때만)·배지 합계·원래 문 표시");
console.log("✓ 지금 주소 → 문 자동 판단(바로가기보다 원래 집 우선) · 메인(/)·문 밖 주소는 문 없음");
console.log("✓ 첫 화면 문 타일 — 첫 메뉴로 이동 · 확인할 일 숫자를 문별로(두 번 세지 않음)");
console.log("✓ 상단 검색 — 관리 동작·초성 검색, 권한 없는 항목·준비 중 제외");
console.log("✓ 내 즐겨찾기 — 고정한 차례 · 권한 밖·준비 중·없는 메뉴 제외");
console.log("\n메뉴 노출 조건 검증 통과");
