import { expect, test, type Page } from "@playwright/test";
import { setEmployeeSession } from "./helpers";

// =====================================================================
// 업무 메뉴 — PC 좌측 사이드바 + 폰 드로어 (2026-12 "문" 구조)
//
//   ★ 둘은 같은 트리(lib/menu.ts → lib/menuTree.ts)를 같은 컴포넌트(DoorNav)로 그립니다.
//     첫 화면에서는 '문 목록', 어떤 문의 화면에서는 그 문 메뉴만 + 맨 위 "← 전체 문".
//     지금 어느 문인지는 주소로 자동 판단합니다.
//
//   대상은 운영 DB 의 실제 직원이라 이름을 환경변수로 받습니다(없으면 skip).
//     E2E_HR_M0     : M0(관장·부장)
//     E2E_HR_RECORDS: hr 직무만
//     E2E_HR_NONE   : 직무 없는 일반 직원
//
//   ★ '이전 기능'(활동일지·활동 작성)은 관장(구글 관장·master = isManagerAdmin)에게만.
//     이 스펙은 직원 쿠키(비번 세션)로 들어가므로 관장 판정이 거짓 → 보이지 않아야 합니다.
// =====================================================================

const M0 = process.env.E2E_HR_M0 || process.env.E2E_HR_NAME || "";
const RECORDS_ONLY = process.env.E2E_HR_RECORDS || "";
const NO_ROLE = process.env.E2E_HR_NONE || "";

const SIDEBAR = "aside[aria-label='업무 메뉴']";
const DRAWER = "[data-drawer='menu']";

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1000);
}

// 문 목록(첫 화면)의 문 이름들 — 배지 숫자·▶ 는 뗍니다.
async function doorsIn(page: Page, root: string): Promise<string[]> {
  const raw = await page.locator(`${root} button[title] span.min-w-0`).allTextContents();
  return raw.map((t) => t.replace("▶", "").replace(/\d+\+?$/, "").trim()).filter(Boolean);
}

test.describe("업무 메뉴(문)", () => {
  test.skip(!M0, "E2E_HR_M0 없음");

  test("1280px: 주소로 문을 자동 판단 + 그 문 안에서 현재 위치 하이라이트", async ({ browser, baseURL }) => {
    test.setTimeout(3 * 60 * 1000);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await setEmployeeSession(ctx, baseURL!, M0);
    const page = await ctx.newPage();

    // 첫 화면 — 문 목록(메인이 켜짐, '전체 문' 버튼 없음).
    await open(page, "/");
    await expect(page.locator(`${SIDEBAR} [aria-current='page']`)).toHaveText(/메인/);
    await expect(page.locator(SIDEBAR).getByRole("button", { name: /전체 문/ })).toHaveCount(0);
    const doors = await doorsIn(page, SIDEBAR);
    expect(doors).toContain("사람");
    expect(doors).toContain("모두의 도구");

    const cases: [string, string, RegExp][] = [
      ["/mail", "소통·홍보", /공용 메일함/],
      ["/hr?tab=records", "사람", /직원 인사관리/],
      ["/hr?tab=recruitment", "사람", /채용 관리/],
      ["/hr", "사람", /직원 인사관리/], // tab 없으면 records 로 열림
      ["/hr/facility/assets", "시설·안전", /비품관리/],
      ["/hr/facility/safety", "시설·안전", /안전점검/],
      ["/hr/salary", "회계", /급여 기준 관리/],
      ["/hr/trainings", "사람", /의무교육 현황/],
      ["/hr/certificates", "사람", /증명서 발급대장/],
      ["/hr/clubs", "사업", /동아리관리/],
      ["/hr/partners", "모두의 도구", /거래처관리/],
      ["/business-results", "사업", /사업실적/],
      ["/business-years", "사업", /연도별 사업/],
      ["/seal-register", "결재·문서", /직인사용대장/],
      ["/profile/hr", "내 것", /내 인사기록카드/],
    ];
    for (const [path, door, want] of cases) {
      await open(page, path);
      const aside = page.locator(SIDEBAR);
      await expect(aside).toBeVisible();
      await expect(aside.getByRole("button", { name: /전체 문/ }), `전체 문 @${path}`).toBeVisible();
      await expect(aside.locator("p", { hasText: door }).first(), `문 이름 @${path}`).toBeVisible();
      const active = aside.locator("[aria-current='page']");
      await expect(active, `하이라이트 @${path}`).toHaveCount(1);
      await expect(active, `하이라이트 @${path}`).toHaveText(want);
    }
    await ctx.close();
  });

  test("'이전 기능' 은 직원 세션 메뉴에 없고, 주소는 그대로 열린다", async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await setEmployeeSession(ctx, baseURL!, M0);
    const page = await ctx.newPage();
    await open(page, "/");
    const aside = page.locator(SIDEBAR);
    // 관리 문을 열어도 이전 기능은 없습니다.
    const adminDoor = aside.getByRole("button", { name: /관리/ }).last();
    if (await adminDoor.count()) await adminDoor.click();
    await expect(aside.getByText("이전 기능")).toHaveCount(0);
    await expect(aside.getByRole("link", { name: /활동일지/ })).toHaveCount(0);
    await open(page, "/activities");
    await expect(page).toHaveURL(/\/activities$/);
    await ctx.close();
  });

  test("전체 문 → 다른 문 → 메뉴 클릭: 본문만 바뀐다(전체 새로고침 없음)", async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await setEmployeeSession(ctx, baseURL!, M0);
    const page = await ctx.newPage();
    await open(page, "/mail");
    await page.evaluate(() => {
      (window as unknown as { __alive: string }).__alive = "yes";
    });
    const aside = page.locator(SIDEBAR);
    await aside.getByRole("button", { name: /전체 문/ }).click();
    await aside.getByRole("button", { name: /시설·안전/ }).click();
    await aside.getByRole("link", { name: /안전점검/ }).click();
    await page.waitForURL("**/hr/facility/safety");
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => (window as unknown as { __alive?: string }).__alive)).toBe("yes");
    await expect(aside.locator("[aria-current='page']")).toHaveText(/안전점검/);
    await ctx.close();
  });

  test("md 경계에서 갈린다 — 767 숨김 / 768 보임, 되돌려도 안 깨진다", async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await setEmployeeSession(ctx, baseURL!, M0);
    const page = await ctx.newPage();
    await open(page, "/hr?tab=records");
    const noOverflow = () =>
      page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    for (const [w, visible] of [
      [767, false],
      [768, true],
      [375, false],
      [1280, true],
    ] as [number, boolean][]) {
      await page.setViewportSize({ width: w, height: 812 });
      await page.waitForTimeout(400);
      if (visible) await expect(page.locator(SIDEBAR)).toBeVisible();
      else await expect(page.locator(SIDEBAR)).toBeHidden();
      expect(await noOverflow(), `가로 넘침 @${w}px`).toBe(true);
    }
    await ctx.close();
  });

  test("폰 드로어: 지금 문 + 하이라이트 → 전체 문 → 다른 문 항목 클릭하면 이동하고 닫힌다", async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
    await setEmployeeSession(ctx, baseURL!, M0);
    const page = await ctx.newPage();
    await open(page, "/mail");
    await expect(page.locator(SIDEBAR)).toBeHidden();
    await page.getByRole("button", { name: "메뉴 열기" }).click();
    const drawer = page.locator(DRAWER);
    await expect(drawer).toBeVisible();
    await expect(drawer.locator("[aria-current='page']")).toHaveText(/공용 메일함/);
    await expect(drawer.getByText("이전 기능")).toHaveCount(0);
    await drawer.getByRole("button", { name: /전체 문/ }).click();
    await drawer.getByRole("button", { name: /사업/ }).first().click();
    await drawer.getByRole("link", { name: /동아리관리/ }).click();
    await page.waitForURL("**/hr/clubs");
    await expect(drawer).toBeHidden();
    await ctx.close();
  });

  test("권한별 — PC 사이드바와 폰 드로어의 문 목록이 같다", async ({ browser, baseURL }) => {
    test.setTimeout(3 * 60 * 1000);
    const read = async (who: string) => {
      const pc = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await setEmployeeSession(pc, baseURL!, who);
      const p1 = await pc.newPage();
      await open(p1, "/");
      const sidebar = await doorsIn(p1, SIDEBAR);
      await pc.close();
      const mo = await browser.newContext({ viewport: { width: 375, height: 812 } });
      await setEmployeeSession(mo, baseURL!, who);
      const p2 = await mo.newPage();
      await open(p2, "/");
      await p2.getByRole("button", { name: "메뉴 열기" }).click();
      await p2.waitForTimeout(300);
      const drawer = await doorsIn(p2, DRAWER);
      await mo.close();
      return { sidebar, drawer };
    };
    const m0 = await read(M0);
    expect(m0.sidebar).toContain("사람");
    expect(m0.sidebar).toContain("관리");
    expect(m0.drawer).toEqual(m0.sidebar);
    if (RECORDS_ONLY) {
      const r = await read(RECORDS_ONLY);
      expect(r.sidebar).toContain("사람");
      expect(r.sidebar).not.toContain("관리");
      expect(r.drawer).toEqual(r.sidebar);
    }
    if (NO_ROLE) {
      const n = await read(NO_ROLE);
      expect(n.sidebar).toEqual(["결재·문서", "사업", "소통·홍보", "모두의 도구"]);
      expect(n.drawer).toEqual(n.sidebar);
    }
  });

  test("비로그인 랜딩에는 사이드바도 헤더도 없다", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    await open(page, "/");
    await expect(page.locator(SIDEBAR)).toHaveCount(0);
    await expect(page.locator("body > header")).toHaveCount(0);
    await ctx.close();
  });
});
