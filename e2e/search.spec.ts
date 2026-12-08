import { expect, expectNoHorizontalScroll, openHome, test } from "./fixtures";

test.describe("text search", () => {
  test("finds news ignoring accents, highlights the match, and clears", async ({ page }) => {
    await openHome(page);
    const input = page.locator(".search-input");
    // The demo feed has a security item: search without the accent.
    await input.fill("seguranca");
    await expect(page.locator(".section-head h2", { hasText: "para “seguranca”" })).toBeVisible();
    const cards = page.locator(".card");
    await expect(cards.first()).toBeVisible();
    await expect(input).toBeFocused(); // typing is not interrupted by the re-render
    await expectNoHorizontalScroll(page);

    await page.locator(".search-clear").click();
    await expect(page.locator(".chips")).toBeVisible();
  });

  test("technology names work, every word must match", async ({ page }) => {
    await openHome(page);
    await page.locator(".search-input").fill(".net");
    await expect(page.locator(".card").first()).toBeVisible();
    await expect(page.locator(".card h3 mark, .card .techs li").first()).toBeVisible();
    await page.locator(".search-input").fill(".net zzzzz");
    await expect(page.locator(".message")).toBeVisible();
  });

  test("Escape clears the search", async ({ page }) => {
    await openHome(page);
    await page.locator(".search-input").fill("release");
    await expect(page.locator(".section-head h2", { hasText: "“release”" })).toBeVisible();
    await page.locator(".search-input").press("Escape");
    await expect(page.locator(".search-input")).toHaveValue("");
    await expect(page.locator(".chips")).toBeVisible();
  });
});
