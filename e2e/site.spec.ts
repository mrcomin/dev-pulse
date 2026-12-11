import AxeBuilder from "@axe-core/playwright";
import { expect, expectNoHorizontalScroll, openHome, test } from "./fixtures";

test.describe("home", () => {
  test("shows the latest news, unfiltered, without sideways scroll", async ({ page }) => {
    await openHome(page);
    await expect(page.locator(".hero h1")).toContainText("novidades");
    expect(await page.locator(".card").count()).toBeGreaterThan(5);
    await expect(page.locator(".chips .chip").first()).toHaveAttribute("aria-pressed", "true");
    await expectNoHorizontalScroll(page);
  });

  test("area chips filter the list and the page does not shift", async ({ page }) => {
    await openHome(page);
    const all = await page.locator(".card").count();
    await page.locator(".chips .chip").nth(1).click();
    await expect.poll(() => page.locator(".card").count()).toBeLessThan(all);
    await expectNoHorizontalScroll(page);
  });

  test("the shortest period is named for what it shows: the last 24 hours", async ({ page }) => {
    await openHome(page);
    await expect(page.locator("#days option").first()).toHaveText("Últimas 24h");
    await page.locator("#days").selectOption("1");
    await expect(page.locator(".hero p").first()).toContainText("Últimas 24 horas");
  });

  test("switches language and theme", async ({ page }) => {
    await openHome(page);
    await page.locator('.lang-switch button[data-lang="en"]').click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator(".hero h1")).toContainText("updates");
    await expect(page.locator('.lang-switch button[data-lang="en"]')).toHaveAttribute("aria-checked", "true");
    await page.locator("#theme-btn").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", /light|dark/);
  });
});

test.describe("navigation", () => {
  test("tabs: the sliding highlight follows the active tab", async ({ page }) => {
    await openHome(page);
    for (const sel of ['[data-mode="foryou"]', '[data-page="quality"]', '[data-mode="home"]']) {
      const btn = page.locator(`.tabs button${sel}`);
      await btn.click();
      await expect(btn).toHaveAttribute("aria-selected", "true");
      await expect
        .poll(async () => {
          const [b, pill] = await Promise.all([btn.boundingBox(), page.locator(".tabs .seg-pill").boundingBox()]);
          return Math.abs((b?.x ?? 0) - (pill?.x ?? 99)) + Math.abs((b?.width ?? 0) - (pill?.width ?? 99));
        })
        .toBeLessThan(2);
    }
  });

  test("opens an article brief and comes back to the list", async ({ page }) => {
    await openHome(page);
    const first = page.locator(".card h3 a").first();
    const title = (await first.textContent())!.trim();
    await first.click();
    await expect(page).toHaveURL(/#\/item\/[0-9a-f]{32}$/);
    await expect(page.locator(".detail h1")).toHaveText(title);
    await expect(page.locator(".detail a[href^='https://']").first()).toBeVisible();
    await page.locator(".back-btn").click();
    await expect(page.locator(".card").first()).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  test("an unknown article shows 'not found' instead of looping", async ({ page }) => {
    let calls = 0;
    page.on("request", (r) => r.url().includes("/api/items/ffffffffffffffffffffffffffffffff") && calls++);
    await page.goto("/#/item/ffffffffffffffffffffffffffffffff");
    await expect(page.locator(".message")).toBeVisible();
    await page.waitForTimeout(1500);
    expect(calls).toBeLessThanOrEqual(1);
  });
});

test.describe("quality page", () => {
  test("shows the scorecard and the agent health", async ({ page }) => {
    await page.goto("/#/quality");
    await expect(page.locator(".q-tile").first()).toBeVisible();
    await expect(page.locator(".q-tile-value").first()).toHaveText("21/23");
    await expect(page.locator(".q-stats .q-stat")).not.toHaveCount(0);
    await expect(page.locator("svg.q-chart").first()).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  test("shows real AI usage measured by Cloudflare, with the free limit", async ({ page }) => {
    await page.goto("/#/quality");
    await expect(page.locator(".q-budget-head strong")).toContainText(/3[.,]300/);
    await expect(page.locator(".q-budget .q-small")).toContainText("Cloudflare");
    await expect(page.locator("line.q-limit")).toHaveCount(1);
    await expectNoHorizontalScroll(page);
  });

  test("the note under the scorecard does not overlap the cards", async ({ page }) => {
    await page.goto("/#/quality");
    const tiles = page.locator(".q-tiles");
    await expect(tiles).toBeVisible();
    const note = page.locator(".q-tiles ~ .q-small").first();
    const [t, n] = await Promise.all([tiles.boundingBox(), note.boundingBox()]);
    expect(n!.y).toBeGreaterThanOrEqual(t!.y + t!.height);
  });
});

test.describe("accessibility", () => {
  for (const [name, url] of [["home", "/"], ["quality", "/#/quality"]] as const) {
    test(`${name}: no serious axe violations`, async ({ page }) => {
      await page.goto(url);
      await page.waitForLoadState("networkidle");
      const r = await new AxeBuilder({ page }).disableRules(["color-contrast"]).analyze();
      const serious = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    });
  }
});
