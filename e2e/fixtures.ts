import { test as base, expect, type Page } from "@playwright/test";

/** Every test fails on uncaught page errors or console errors, and records the visit beacons. */
export const test = base.extend<{ hits: { page: string; ref?: string }[] }>({
  hits: async ({ page }, use) => {
    const hits: { page: string; ref?: string }[] = [];
    await page.route("**/api/hit", async (route) => {
      hits.push(JSON.parse(route.request().postData() ?? "{}"));
      await route.fulfill({ status: 204 });
    });
    await use(hits);
  },
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    // 404 (unknown article) and 429 (rate limit) are expected states some tests create on purpose.
    page.on("console", (m) => m.type() === "error" && !/status of (404|429)/.test(m.text()) && errors.push(m.text()));
    // Behave like a real browser for the visit counter (automated browsers are not counted).
    await page.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
    await use(page);
    expect(errors, "no errors in the browser console").toEqual([]);
  },
});
export { expect };

/**
 * The page must never be wider than the screen (a bug that came back twice). Checks the content
 * width itself: hiding the scrollbar with CSS is not enough, phones can still be dragged sideways.
 */
export async function expectNoHorizontalScroll(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll, "page wider than the screen").toBeLessThanOrEqual(client);
}

export async function openHome(page: Page, lang: "pt-BR" | "en" = "pt-BR") {
  await page.addInitScript((l) => localStorage.setItem("devpulse:lang", JSON.stringify(l)), lang);
  await page.goto("/");
  await expect(page.locator(".card").first()).toBeVisible();
}
