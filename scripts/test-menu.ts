// =====================================================================
// 메뉴 노출 조건 검증 — lib/menu.ts 는 순수 모듈이라 DB 없이 확인합니다.
//
//   왜 필요한가:
//     메뉴 조건과 라우트 가드가 어긋나면 두 가지로 터집니다.
//       · 메뉴가 넓으면  → 눌렀는데 홈으로 튕긴다
//       · 메뉴가 좁으면  → 들어갈 수 있는데 진입점이 없다(주소를 직접 쳐야 함)
//     후자가 실제로 있었습니다. /hr/facility/* · /hr/salary 는 가드가
//     `isM0 || 직무` 인데 메뉴는 직무만 봐서, facility 직무가 없는 관장에게
//     비품관리·안전점검·운행기록·대관예약이 아예 안 보였습니다.
//     지금 운영 인원은 관장·부장이 그 직무를 갖고 있어 화면으로는 드러나지
//     않으므로(직무를 떼는 순간 드러남) 여기서 조건 자체를 확인합니다.
// =====================================================================

import {
  COMMON_SECTIONS,
  MENU_GROUPS,
  MENU_ITEMS,
  canSeeMenuItem,
  menuItemsFor,
  roleMenuGroupsFor,
  type MenuContext,
} from "../lib/menu";
import { buildMenuTree } from "../lib/menuTree";
import { findActive } from "../lib/menuActive";
import { SEARCH_SHORTCUTS, buildSearchIndex, searchEntries } from "../lib/menuSearch";

function assert(cond: boolean, message: string) {
  if (!cond) throw new Error(message);
}

const ctx = (isM0: boolean, roles: string[], isPersonnel = false): MenuContext => ({
  isM0,
  roles: new Set(roles),
  isPersonnel,
});

function sees(c: MenuContext, key: string): boolean {
  const item = MENU_ITEMS.find((i) => i.key === key);
  if (!item) throw new Error(`메뉴 항목이 없습니다: ${key}`);
  return canSeeMenuItem(item, c);
}

// --- 1) c) 수정 — 가드가 `isM0 || 직무` 인 항목 -------------------------
const M0_OR_ROLE = [
  ["facility-assets", "facility"],
  ["facility-safety", "facility"],
  ["facility-driving", "facility"],
  ["facility-rentals", "facility"],
  ["facility-institution-visits", "facility"],
  ["accounting-salary", "accounting"],
  ["bangka-members", "bangka"],
  ["bangka-posts", "bangka"],
  ["bangka-meals", "bangka"],
  ["bangka-events", "bangka"],
] as const;

for (const [key, role] of M0_OR_ROLE) {
  // ★ 직무가 없는 M0(=관장) 도 보여야 합니다. 이게 고친 버그입니다.
  assert(
    sees(ctx(true, []), key),
    `${key}: 직무 없는 M0 에게 보여야 합니다(가드가 isM0 || ${role}).`,
  );
  // 직무만 있는 일반 직원도 보여야 합니다.
  assert(
    sees(ctx(false, [role]), key),
    `${key}: ${role} 직무 보유자에게 보여야 합니다.`,
  );
  // 둘 다 아니면 안 보입니다.
  assert(
    !sees(ctx(false, ["saem"]), key),
    `${key}: M0 도 ${role} 직무도 아니면 보이면 안 됩니다.`,
  );
}

// --- 2) 인사 파일 메뉴 — 2026-10 관장 결정: 인사 파일 열람(personnel) 기준 ---------
//   M0 의 진입점은 '관리자 영역' 카드가 따로 맡습니다(중복 노출 방지).
for (const key of ["hr-records", "hr-certificates"]) {
  assert(
    !sees(ctx(true, [], true), key),
    `${key}: M0 의 '담당 업무' 에는 나오면 안 됩니다(관리자 영역이 맡음).`,
  );
  assert(sees(ctx(false, [], true), key), `${key}: 인사 파일 열람 보유자에게 보여야 합니다.`);
  assert(!sees(ctx(false, ["hr", "accounting"]), key), `${key}: hr·회계 직무만으로는 보이면 안 됩니다.`);
}
// 서식·일정 담당(hr 직무)은 계약서·의무교육 화면에 들어옵니다(직원별 내용은 가드가 막음).
for (const key of ["hr-contracts", "hr-trainings"]) {
  assert(!sees(ctx(true, []), key), `${key}: 직무 없는 M0 의 '담당 업무' 에는 나오면 안 됩니다.`);
  assert(sees(ctx(false, ["hr"]), key), `${key}: hr 직무에게 보여야 합니다(서식·일정).`);
  assert(sees(ctx(false, [], true), key), `${key}: 인사 파일 열람 보유자에게 보여야 합니다.`);
  assert(!sees(ctx(false, ["accounting"]), key), `${key}: 회계 직무만으로는 보이면 안 됩니다.`);
}
// 연차 사용촉진 — 직원별 연차는 인사 파일. 회계 직무만으로는 안 보입니다.
assert(sees(ctx(true, [], true), "accounting-leave-plans"), "관장·부장은 연차 사용촉진을 봅니다.");
assert(sees(ctx(false, [], true), "accounting-leave-plans"), "인사 파일 열람 보유자는 연차 사용촉진을 봅니다.");
assert(!sees(ctx(false, ["accounting"]), "accounting-leave-plans"), "회계 직무만으로는 연차 사용촉진이 안 보입니다.");
assert(!sees(ctx(true, []), "accounting-leave-plans"), "인사 파일 열람이 없는 M0 권한등급에는 안 보입니다.");
// 급여 — 회계 직무(호봉표·기준값)·인사 파일 열람 둘 다 들어옵니다.
assert(sees(ctx(false, [], true), "accounting-salary"), "인사 파일 열람 보유자는 급여 화면에 들어옵니다.");
// 관리자 영역의 인사 파일 항목 — M0 이면서 인사 파일 열람.
for (const key of ["admin-records", "admin-roles", "admin-certificates"]) {
  assert(sees(ctx(true, [], true), key), `${key}: 관장·부장에게 보여야 합니다.`);
  assert(!sees(ctx(true, []), key), `${key}: 인사 파일 열람 없는 M0 권한등급에는 안 보입니다.`);
  assert(!sees(ctx(false, [], true), key), `${key}: M0 아닌 보유자는 담당 업무 쪽으로 들어옵니다.`);
}
assert(
  sees(ctx(false, ["recruitment"]), "recruitment-manage"),
  "recruitment 직무는 채용 관리를 봐야 합니다.",
);
assert(
  !sees(ctx(false, ["hr"]), "recruitment-manage"),
  "hr 직무에게 채용 관리가 보이면 안 됩니다(영역이 다릅니다).",
);

// --- 3) 공통·관리자 --------------------------------------------------
assert(sees(ctx(false, []), "common-mail"), "공통은 전 직원에게 보입니다.");
assert(
  !sees(ctx(false, ["hr"]), "admin-records"),
  "관리자 영역은 M0 만 봅니다.",
);
assert(sees(ctx(true, []), "admin-contracts"), "M0 는 관리자 영역을 봅니다.");

// --- 4) 직무가 하나도 없는 일반 직원 ----------------------------------
//   공통만 보이고 '담당 업무'·'관리자 영역' 은 비어 있어야 합니다.
const plain = ctx(false, []);
assert(
  roleMenuGroupsFor(plain, "card").length === 0,
  "직무가 없으면 '담당 업무' 그룹이 하나도 없어야 합니다.",
);
assert(
  menuItemsFor("admin", plain, "card").length === 0,
  "직무가 없으면 관리자 영역이 비어야 합니다.",
);
assert(
  menuItemsFor("common", plain, "card").length > 0,
  "공통은 누구에게나 있어야 합니다.",
);

// --- 5) 직무 없는 M0 가 보는 '담당 업무' -------------------------------
//   시설·회계가 나오고(가드가 isM0 를 받아주므로), 채용은 관리자 영역이 맡아
//   나오지 않습니다. 인사 그룹은 상벌·인사위원회·인사평가(M0 전용, 관장 지시)
//   때문에 나옵니다 — 그 두 항목이 생기며 이 기대값이 낡아 있었습니다.
//   방과후아카데미도 가드가 isM0 || bangka 라 나옵니다.
const m0NoRole = roleMenuGroupsFor(ctx(true, []), "card").map((g) => g.group);
assert(
  JSON.stringify(m0NoRole) === JSON.stringify(["facility", "accounting", "hr", "bangka"]),
  `직무 없는 M0 의 담당 업무 그룹이 예상과 다릅니다: ${m0NoRole.join(",")}`,
);

// --- 6) 키 중복 방지 ---------------------------------------------------
const keys = MENU_ITEMS.map((i) => i.key);
assert(
  new Set(keys).size === keys.length,
  "MENU_ITEMS 의 key 가 중복됩니다(화면 React key 로도 쓰입니다).",
);
// pending 이 아닌 항목은 경로가 있어야 합니다.
for (const i of MENU_ITEMS) {
  assert(
    i.pending === true || i.href.length > 0,
    `${i.key}: 경로가 비어 있는데 pending 이 아닙니다.`,
  );
}

// --- 7) 사이드바·메인 카드 표시 여부 (2026-10 단일화) --------------------
//   두 화면이 같은 배열을 읽으므로, 차이는 항목의 sidebar / card 값뿐이어야 합니다.
const sideOnly = MENU_ITEMS.filter((i) => i.sidebar !== false && i.card === false).map((i) => i.key);
const cardOnly = MENU_ITEMS.filter((i) => i.card !== false && i.sidebar === false).map((i) => i.key);
assert(
  JSON.stringify(sideOnly) === JSON.stringify(["legacy-activities", "legacy-new"]),
  `사이드바 전용 항목이 예상과 다릅니다: ${sideOnly.join(",")}`,
);
assert(cardOnly.length === 0, `메인 카드 전용 항목이 생겼습니다: ${cardOnly.join(",")}`);
for (const [isM0, roles] of [[true, []], [false, ["hr"]], [false, []]] as const) {
  const c = { ...ctx(isM0, [...roles]), hasMyTrainings: true };
  for (const g of ["my", "common", "admin"] as const) {
    const a = menuItemsFor(g, c, "sidebar").map((i) => i.key).join(",");
    const b = menuItemsFor(g, c, "card").map((i) => i.key).join(",");
    assert(a === b, `${g}: 사이드바와 메인 카드의 항목·순서가 다릅니다.
  ${a}
  ${b}`);
  }
}

// --- 8) 내 정보 그룹(2026-11) — 공통 바로 위, 전 직원, 나 자신에 관한 것 ----------
assert(
  MENU_GROUPS.indexOf("my") === MENU_GROUPS.indexOf("common") - 1,
  "'내 정보' 그룹은 공통 바로 위여야 합니다.",
);
const withT = { ...ctx(false, []), hasMyTrainings: true };
const myKeys = menuItemsFor("my", withT, "sidebar").map((i) => i.key);
assert(
  JSON.stringify(myKeys) === JSON.stringify(["my-profile", "my-contracts", "my-certificates", "my-trainings"]),
  `내 정보 항목이 예상과 다릅니다: ${myKeys.join(",")}`,
);
// 옮긴 항목은 공통에 남지 않습니다 — 공통에는 /profile/hr 링크가 없어야 합니다.
const commonHrefs = menuItemsFor("common", withT, "sidebar").map((i) => i.href);
assert(
  !commonHrefs.some((h) => h.startsWith("/profile/")),
  `공통에 '나 자신' 항목이 남았습니다: ${commonHrefs.filter((h) => h.startsWith("/profile/")).join(",")}`,
);
// 주소는 바꾸지 않았습니다 — 인사기록카드 탭 해시 그대로.
const hrefOf = (k: string) => MENU_ITEMS.find((i) => i.key === k)?.href;
assert(hrefOf("my-profile") === "/profile/hr", "내 인사기록카드 주소가 바뀌었습니다.");
assert(hrefOf("my-contracts") === "/profile/hr#contracts", "내 계약서 주소가 바뀌었습니다.");
assert(hrefOf("my-certificates") === "/profile/hr#my-certificates", "증명서 발급 주소가 바뀌었습니다.");
assert(hrefOf("my-trainings") === "/profile/hr#my-trainings", "내 의무교육 주소가 바뀌었습니다.");
// 내 의무교육 — 교육이 있을 때만.
assert(!sees(ctx(false, []), "my-trainings"), "교육 정보가 없으면(undefined) 내 의무교육을 숨겨야 합니다.");
assert(
  !sees({ ...ctx(false, []), hasMyTrainings: false }, "my-trainings"),
  "올해 교육이 없으면 내 의무교육을 숨겨야 합니다.",
);
// 직무 없는 일반 직원도 내 정보가 보입니다.
assert(menuItemsFor("my", ctx(false, []), "card").length > 0, "내 정보는 누구에게나 있어야 합니다.");

// --- 9) 이전 기능(활동일지·활동 작성) — 관장(managerAdmin)에게만 ------------------
for (const key of ["legacy-activities", "legacy-new"]) {
  assert(sees({ ...ctx(true, []), isManagerAdmin: true }, key), `${key}: 관장에게는 보여야 합니다.`);
  assert(!sees(ctx(true, [], true), key), `${key}: 관장이 아닌 M0(부장)에게는 숨깁니다.`);
  assert(!sees(ctx(false, ["hr", "facility"]), key), `${key}: 직원 메뉴에서는 숨깁니다.`);
}
const staffTree = buildMenuTree(ctx(false, ["facility"]), {});
assert(staffTree.legacy.length === 0, "직원의 메뉴 트리에는 '이전 기능' 이 없어야 합니다.");
const bossTree = buildMenuTree({ ...ctx(true, [], true), isManagerAdmin: true }, {});
assert(bossTree.legacy.length === 2, "관장의 메뉴 트리에는 '이전 기능' 2개가 있어야 합니다.");
assert(
  bossTree.groups[0]?.group === "my" && bossTree.groups[1]?.group === "common",
  `사이드바 그룹 순서가 예상과 다릅니다: ${bossTree.groups.map((g) => g.group).join(",")}`,
);

// --- 9-1) ERP 연동 상태(2026-12) — /admin/erp 가드(isManagerAdmin)와 같게 ---------------
assert(hrefOf("admin-erp") === "/admin/erp", "ERP 연동 상태 주소가 /admin/erp 가 아닙니다.");
assert(sees({ ...ctx(true, []), isManagerAdmin: true }, "admin-erp"), "admin-erp: 관장·master 에게 보여야 합니다.");
assert(!sees(ctx(true, [], true), "admin-erp"), "admin-erp: 관장이 아닌 M0(부장)에게는 숨깁니다(페이지가 튕김).");
assert(!sees(ctx(false, ["hr", "facility"]), "admin-erp"), "admin-erp: 일반 직원에게는 숨깁니다.");
{
  const adminKeys = MENU_ITEMS.filter((i) => i.group === "admin").map((i) => i.key);
  assert(
    adminKeys.indexOf("admin-erp") >= 0 && adminKeys.indexOf("admin-erp") === adminKeys.indexOf("admin-console") - 1,
    `admin-erp 는 관리자 대시보드 바로 위여야 합니다: ${adminKeys.join(",")}`,
  );
}

// --- 10) 공통 소제목 4개(2026-11) — 순서·소속·연속 -----------------------------
const EXPECT_SECTIONS: [string, string[]][] = [
  ["소통", ["common-mail", "common-sms", "common-press-news"]],
  ["사업·프로그램", ["common-business-results", "common-business-years", "common-clubs", "saem-instructors"]],
  ["대장·자료", ["common-org-records", "common-seal-register", "common-partners", "common-cards"]],
  ["함께 보기", ["common-duty-board", "common-mutual", "common-credentials"]],
];
assert(
  JSON.stringify([...COMMON_SECTIONS]) === JSON.stringify(EXPECT_SECTIONS.map(([s]) => s)),
  `공통 소제목 순서가 예상과 다릅니다: ${COMMON_SECTIONS.join(",")}`,
);
const commonAll = MENU_ITEMS.filter((i) => i.group === "common");
assert(commonAll.length === 14, `공통 항목 수가 14개가 아닙니다: ${commonAll.length}`);
assert(
  JSON.stringify(commonAll.map((i) => i.key)) === JSON.stringify(EXPECT_SECTIONS.flatMap(([, ks]) => ks)),
  `공통 항목 순서가 소제목 순서와 다릅니다: ${commonAll.map((i) => i.key).join(",")}`,
);
for (const [sec, ks] of EXPECT_SECTIONS) {
  for (const k of ks) {
    assert(MENU_ITEMS.find((i) => i.key === k)?.section === sec, `${k}: 소제목이 '${sec}' 이 아닙니다.`);
  }
}
assert(
  MENU_ITEMS.filter((i) => i.group !== "common").every((i) => i.section == null),
  "소제목은 공통에만 씁니다.",
);
// 권한 조건은 그대로 — 문자 발송만 smsSender, 나머지는 전 직원.
assert(
  commonAll.every((i) => (i.key === "common-sms" ? i.show.kind === "smsSender" : i.show.kind === "everyone")),
  "공통 항목의 권한 조건이 바뀌었습니다.",
);
// 트리에도 소제목이 실려 내려갑니다(사이드바·드로어가 같은 값을 그림).
const treeCommon = buildMenuTree({ ...ctx(false, []), canSendSms: true }, {}).groups.find((g) => g.group === "common");
assert(
  JSON.stringify([...new Set(treeCommon?.items.map((i) => i.section))]) === JSON.stringify([...COMMON_SECTIONS]),
  "메뉴 트리의 공통 소제목이 예상과 다릅니다.",
);

// --- 11) 해시 선택 표시 — /profile/hr 안 탭 해시에 맞는 '내 정보' 항목 하나만 ----------
{
  const t = buildMenuTree(ctx(false, []), {});
  const empty = new URLSearchParams();
  const at = (hash: string) => findActive(t.groups, t.legacy, "/profile/hr", empty, hash).key;
  assert(at("") === "my-profile", "해시 없으면 내 인사기록카드가 켜져야 합니다.");
  assert(at("#contracts") === "my-contracts", "#contracts 면 내 계약서가 켜져야 합니다.");
  assert(at("#my-certificates") === "my-certificates", "#my-certificates 면 증명서 발급이 켜져야 합니다.");
  assert(at("#certs") === "my-certificates", "탭이 쓰는 #certs 도 증명서 발급으로 잡혀야 합니다.");
  assert(at("#duty-record") === "my-profile", "#duty-record(복무 기록 탭)은 내 인사기록카드로 잡혀야 합니다.");
  const tt = buildMenuTree({ ...ctx(false, []), hasMyTrainings: true }, {});
  assert(
    findActive(tt.groups, tt.legacy, "/profile/hr", empty, "#my-trainings").key === "my-trainings",
    "#my-trainings 면 내 의무교육이 켜져야 합니다.",
  );
  assert(
    findActive(tt.groups, tt.legacy, "/mail", empty, "#contracts").key === "common-mail",
    "다른 경로에서는 해시가 선택에 끼어들면 안 됩니다.",
  );
}

// --- 12) 상단 검색 — 관리 동작 찾기·초성·권한 ----------------------------------------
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
  // 권한 — 일반 직원에게는 관리 동작이 보이지 않습니다(브라우저로 내려가지도 않음).
  const hrefsOf = (idx: typeof si) => new Set(idx.map((e) => e.href));
  for (const h of ["/admin/erp", "/hr/backup", "/admin/sensitive", "/hr/seal", "/sms", "/admin?tab=accounts"]) {
    assert(!hrefsOf(si).has(h), `일반 직원 검색 대상에 ${h} 가 있으면 안 됩니다.`);
  }
  assert(top(si, "백업").length === 0 && top(si, "기관방문 과거").length === 0, "일반 직원에게 백업·과거 자료 가져오기가 검색되면 안 됩니다.");
  // 시설관리 직무만 — 기관방문 결과 확인·통계는 보이고, 과거 자료 가져오기(관장·master)는 안 보임.
  const fac = buildSearchIndex(ctx(false, ["facility"]));
  assert(fac.some((e) => e.key === "act-visit-check") && !fac.some((e) => e.key === "act-visit-backfill"), "시설관리 직무 검색 권한이 어긋납니다.");
  // 기관방문 대장 출력(시설관리)·마감(관장·master).
  const keysOf = (idx: typeof bi, q: string) => searchEntries(idx, q, 5).map((e) => e.key);
  assert(keysOf(bi, "기관방문 대장 출력")[0] === "act-visit-ledger-print", "'기관방문 대장 출력' 첫 결과는 대장 출력이어야 합니다.");
  assert(keysOf(bi, "기관방문 마감")[0] === "act-visit-ledger-close", "'기관방문 마감' 첫 결과는 대장 마감이어야 합니다.");
  assert(keysOf(fac, "기관방문 대장 출력").includes("act-visit-ledger-print"), "시설관리 직무에게 대장 출력이 검색돼야 합니다.");
  assert(!fac.some((e) => e.key === "act-visit-ledger-close"), "시설관리 직무(관장 아님)에게 대장 마감이 검색되면 안 됩니다.");
  // 부장(M0, 관리자 대시보드 아님) — managerAdmin 동작은 안 보임.
  const bujang = buildSearchIndex(ctx(true, [], true));
  assert(!bujang.some((e) => e.href === "/admin/erp"), "M0(관장 아님)에게 ERP 동기화가 검색되면 안 됩니다.");
  // 바로가기 key 는 메뉴 key 와도 겹치지 않아야 합니다(React key).
  const allKeys = [...MENU_ITEMS.map((i) => i.key), ...SEARCH_SHORTCUTS.map((s) => s.key)];
  assert(new Set(allKeys).size === allKeys.length, "검색 바로가기 key 가 중복됩니다.");
  assert(SEARCH_SHORTCUTS.every((s) => s.href.startsWith("/")), "검색 바로가기 경로가 비었습니다.");
}

console.log(`✓ isM0 || 직무 항목 ${M0_OR_ROLE.length}개 — 직무 없는 M0 도 보임`);
console.log("✓ 직무 전용 항목은 M0 의 담당 업무에 끼어들지 않음");
console.log("✓ 직무 없는 일반 직원 — 공통만, 담당 업무·관리자 영역 없음");
console.log(`✓ key 중복 없음(${keys.length}개) · 경로 누락 없음`);
console.log("✓ 사이드바·메인 카드 — 차이는 표시 여부(활동일지 계열 사이드바 전용)뿐");
console.log("✓ 내 정보 — 공통 바로 위, 4개 항목, 주소 그대로, 공통에 /profile 링크 없음");
console.log("✓ 이전 기능 — 관장에게만, 직원 메뉴에서 숨김");
console.log("✓ 공통 소제목 4개 — 순서·소속·권한 그대로, 트리에 실림");
console.log("✓ /profile/hr 해시별 선택 표시 — 탭에 맞는 '내 정보' 항목 하나");
console.log("✓ 상단 검색 — 관리 동작·초성 검색, 권한 없는 항목 제외");
console.log("\n메뉴 노출 조건 검증 통과");
