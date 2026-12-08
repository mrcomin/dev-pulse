import { expect, openHome, test } from "./fixtures";

test.describe("visit counter", () => {
  test("one beacon per page, the referrer only on the first one", async ({ page, hits }) => {
    await openHome(page);
    await page.locator('.tabs button[data-page="quality"]').click();
    await expect(page.locator(".q-tile").first()).toBeVisible();
    await page.locator('.tabs button[data-mode="home"]').click();
    await expect.poll(() => hits.map((h) => h.page)).toEqual(["home", "quality", "home"]);
    expect(hits.slice(1).every((h) => h.ref === undefined)).toBe(true);
  });

  test("?notrack stops counting this browser", async ({ page, hits }) => {
    await page.goto("/?notrack");
    await expect(page.locator(".card").first()).toBeVisible();
    await page.goto("/");
    await expect(page.locator(".card").first()).toBeVisible();
    await page.waitForTimeout(500);
    expect(hits).toEqual([]);
  });
});
