import { expect, openHome, test } from "./fixtures";

// The AI is mocked here: these tests check the UI, not the model (the evals do that).
test.describe("ask the feed", () => {
  test("suggested questions come from the news in the feed", async ({ page }) => {
    await openHome(page);
    const chips = await page.locator(".ask-suggestions button").allTextContents();
    expect(chips).toHaveLength(3);
    // The demo feed has security news, so the security question may appear; areas named must exist.
    const areas = await page.locator(".chips .chip span:nth-child(2)").allTextContents();
    for (const q of chips.filter((c) => c.startsWith("Quais as novidades de "))) {
      const area = q.replace("Quais as novidades de ", "").replace(" esta semana?", "");
      expect(areas).toContain(area);
    }
  });

  test("shows a cited answer with links to the in-site briefs", async ({ page }) => {
    await openHome(page);
    const id = (await page.locator(".card h3 a").first().getAttribute("href"))!.split("/").pop()!;
    await page.route("**/api/ask", (route) =>
      route.fulfill({
        json: {
          answer: "Novidades:\n- Saiu uma nova versão [1]",
          insufficient: false,
          sources: [{ n: 1, id, title: "Fonte", source: ".NET Blog", url: "https://example.com", publishedAt: new Date().toISOString() }],
          related: [],
        },
      }),
    );
    await page.locator(".ask-suggestions button").first().click();
    await expect(page.locator(".ask-answer ul:not(.ask-sources) li")).toContainText("Saiu uma nova versão");
    await page.locator(".ask-answer a.cite").first().click();
    await expect(page).toHaveURL(new RegExp(`#/item/${id}$`));
  });

  test("with no direct answer it lists related news instead of a dead end", async ({ page }) => {
    await openHome(page);
    const id = (await page.locator(".card h3 a").first().getAttribute("href"))!.split("/").pop()!;
    await page.route("**/api/ask", (route) =>
      route.fulfill({ json: { answer: "Não encontrei.", insufficient: true, sources: [], related: [{ id, title: "Notícia parecida", source: "Blog", publishedAt: new Date().toISOString() }] } }),
    );
    await page.locator(".ask-form input").fill("pergunta difícil");
    await page.locator(".ask-form button").click();
    await expect(page.locator(".ask-related a")).toHaveText("Notícia parecida");
  });

  test("rate limit shows a friendly message", async ({ page }) => {
    await openHome(page);
    await page.route("**/api/ask", (route) => route.fulfill({ status: 429, json: { error: "rate_limited" } }));
    await page.locator(".ask-suggestions button").first().click();
    await expect(page.locator(".ask-error")).toBeVisible();
  });
});
