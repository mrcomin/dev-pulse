import { expect, openHome, test } from "./fixtures";

test.describe("keyboard and screen reader", () => {
  test("choosing an area keeps the focus and says only the result", async ({ page }) => {
    await openHome(page);
    const chip = page.locator(".chips button").nth(1);
    await chip.focus();
    await page.keyboard.press("Enter");
    await expect(chip).toBeFocused();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#announce")).toHaveText(/^.{3,60}$/);
    await expect(page.locator("#view")).not.toHaveAttribute("aria-live", /.*/);
  });

  test("search says how many results there are, without moving the focus", async ({ page }) => {
    await openHome(page);
    await page.locator(".search-input").fill("seguranca");
    await expect(page.locator("#announce")).toContainText("para “seguranca”");
    await expect(page.locator(".search-input")).toBeFocused();
  });

  test("a story starts at its title, and Back returns to its card", async ({ page }) => {
    await openHome(page);
    const link = page.locator(".card h3 a").first();
    const href = await link.getAttribute("href");
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".brief, .detail .note").first()).toBeVisible(); // after the second render
    await expect(page.locator(".detail h1")).toBeFocused();
    await page.goBack();
    await expect(page.locator(`.card h3 a[href="${href}"]`).first()).toBeFocused();
  });

  test("the preferences keep the focus on the technology just chosen", async ({ page }) => {
    await openHome(page);
    await page.locator("#open-prefs").click();
    await page.locator(".pref-area input").first().focus();
    await page.keyboard.press("Space");
    await expect(page.locator(".pref-area input").first()).toBeFocused();
    const tech = page.locator(".pref-area .tech-chip").first();
    await tech.focus();
    await page.keyboard.press("Enter");
    await expect(tech).toBeFocused();
    await expect(tech).toHaveAttribute("aria-pressed", "true");
  });

  test("the maintenance notice is shown in both languages", async ({ page }) => {
    await openHome(page);
    await expect(page.locator(".paused")).toContainText("Site em manutenção");
    await page.locator('.lang-switch button[data-lang="en"]').click();
    await expect(page.locator(".paused")).toContainText("Under maintenance");
  });

  test("the footer credits the author", async ({ page }) => {
    await openHome(page);
    await expect(page.locator(".foot")).toContainText("Feito por Matheus Comin");
    await expect(page.locator('.foot a[rel="author"]')).toHaveAttribute("href", "https://matheuscomin.pages.dev/");
  });
});
