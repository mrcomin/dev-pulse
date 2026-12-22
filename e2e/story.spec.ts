import AxeBuilder from "@axe-core/playwright";
import { expect, expectNoHorizontalScroll, openHome, test } from "./fixtures";

const firstId = async (request: { get(u: string): Promise<{ json(): Promise<unknown> }> }) =>
  ((await (await request.get("/api/items")).json()) as { items: { id: string; title: Record<string, string> }[] }).items[0]!;

test.describe("a story's own address", () => {
  test("a shared link opens the story, in its language, and the app takes over", async ({ page, request }) => {
    const { id, title } = await firstId(request);
    await page.goto(`/en/n/${id}`);
    await expect(page.locator(".detail h1")).toHaveText(title.en!);
    await expect(page.locator(".back-btn")).toBeVisible(); // drawn by the app, not by the server
    await expect(page).toHaveTitle(`${title.en} — DevPulse`);
    await expectNoHorizontalScroll(page);
    const r = await new AxeBuilder({ page }).disableRules(["color-contrast"]).analyze();
    expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);

    await page.locator('.lang-switch button[data-lang="pt-BR"]').click();
    await expect(page).toHaveURL(new RegExp(`/pt/n/${id}$`));
    await expect(page.locator(".detail h1")).toHaveText(title["pt-BR"]!);

    await page.locator(".back-btn").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator(".card").first()).toBeVisible();
  });

  test("never shows 'loading' over the text that came from the server", async ({ page, request }) => {
    const { id, title } = await firstId(request);
    await page.route("**/api/items**", async (route) => { await new Promise((r) => setTimeout(r, 700)); await route.continue(); });
    await page.goto(`/pt/n/${id}`, { waitUntil: "domcontentloaded" });
    for (let i = 0; i < 12; i++) {
      await expect(page.locator(".detail h1")).toHaveText(title["pt-BR"]!, { timeout: 1 });
      await page.waitForTimeout(150);
    }
    await expect(page.locator(".back-btn")).toBeVisible();
  });

  test("old #/item/ links still work", async ({ page, request }) => {
    const { id } = await firstId(request);
    await page.goto(`/#/item/${id}`);
    await expect(page.locator(".detail h1")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/(pt|en)/n/${id}$`));
  });

  test("tabs and browser back work from a story", async ({ page }) => {
    await openHome(page);
    await page.locator(".card h3 a").first().click();
    await expect(page.locator(".detail h1")).toBeVisible();
    await page.locator('.tabs button[data-page="quality"]').click();
    await expect(page.locator(".q-tile").first()).toBeVisible();
    await page.goBack();
    await expect(page.locator(".detail h1")).toBeVisible();
    await page.locator('.tabs button[data-mode="home"]').click();
    await expect(page.locator(".card").first()).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe("without JavaScript", () => {
  test("the story can be read", async ({ browser, request, baseURL }) => {
    const { id, title } = await firstId(request);
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(`${baseURL}/pt/n/${id}`);
    await expect(page.locator(".detail h1")).toHaveText(title["pt-BR"]!);
    await expect(page.locator(".source-box a")).toBeVisible();
    await context.close();
  });
});

test("feed, sitemap and robots are served", async ({ request }) => {
  for (const [path, type] of [["/feed.xml", "rss+xml"], ["/en/feed.xml", "rss+xml"], ["/sitemap.xml", "application/xml"], ["/robots.txt", "text/plain"]] as const) {
    const r = await request.get(path);
    expect(r.status(), path).toBe(200);
    expect(r.headers()["content-type"], path).toContain(type);
  }
});
