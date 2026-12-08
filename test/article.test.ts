import { describe, expect, it } from "vitest";
import { extractFromHtml, shouldFetchPage } from "../src/article";
import { buildMessages, validate } from "../src/enrich";

const body = "Lorem ipsum dolor sit amet, the release improves startup time and memory usage. ".repeat(8);

describe("article extraction", () => {
  it("prefers <article> and drops navigation, scripts and footers", () => {
    const html = `<html><body>
      <nav>Home Docs Blog Pricing</nav>
      <header><p>Site header</p></header>
      <script>window.track("x")</script>
      <article><h1>Big release</h1><p>${body}</p><aside>Related ads</aside></article>
      <footer><p>Copyright footer</p></footer>
    </body></html>`;
    const text = extractFromHtml(html);
    expect(text.startsWith("Big release")).toBe(true);
    expect(text).toContain("improves startup time");
    for (const junk of ["Pricing", "Site header", "track", "Related ads", "Copyright footer"]) {
      expect(text).not.toContain(junk);
    }
  });

  it("falls back to <main>, then the body", () => {
    expect(extractFromHtml(`<body><main><p>${body}</p></main></body>`)).toContain("memory usage");
    expect(extractFromHtml(`<body><div><p>${body}</p></div></body>`)).toContain("memory usage");
  });

  it("caps the text length", () => {
    expect(extractFromHtml(`<article><p>${"word ".repeat(5000)}</p></article>`, 1000).length).toBeLessThanOrEqual(1000);
  });

  it("only fetches https pages, and skips hosts whose feed already has the full text", () => {
    expect(shouldFetchPage("https://devblogs.microsoft.com/dotnet/x")).toBe(true);
    expect(shouldFetchPage("http://example.com/x")).toBe(false);
    expect(shouldFetchPage("https://github.com/nodejs/node/releases/tag/v25.0.0")).toBe(false);
    expect(shouldFetchPage("javascript:alert(1)")).toBe(false);
    expect(shouldFetchPage("not a url")).toBe(false);
  });
});

describe("brief", () => {
  const base = {
    relevant: true, area: "backend", techs: ["dotnet"], kind: "release", importance: 4,
    title_pt: "Nova versão", title_en: "New version",
    summary_pt: "Resumo em português.", summary_en: "Summary in English.",
    impact_pt: "Quem usa .NET deve atualizar.", impact_en: "Anyone on .NET should upgrade.",
  };

  it("cleans bullets and links in key points", () => {
    const v = validate({
      ...base,
      points_pt: ["- Ponto um com link https://evil.example", "• Ponto dois", "Ponto três"],
      points_en: ["* Point one", "Point two", 42, "Point three"],
    });
    expect(v.points_pt).toEqual(["Ponto um com link", "Ponto dois", "Ponto três"]);
    expect(v.points_en).toEqual(["Point one", "Point two", "Point three"]);
  });

  it("requires at least two key points and an impact line", () => {
    expect(() => validate({ ...base, points_pt: ["só um"], points_en: ["a", "b"] })).toThrow();
    expect(() => validate({ ...base, points_pt: ["um ponto", "dois pontos"], points_en: ["one point", "two points"], impact_en: "" })).toThrow();
  });

  it("sends the article text (capped) instead of the feed teaser", () => {
    const [, user] = buildMessages({
      title: "T", snippet: "teaser", content: "A".repeat(10_000), url: "https://a.dev/x",
      sourceName: "S", hintArea: "backend", hintTechs: [],
    });
    expect(user!.content).not.toContain("teaser");
    expect(user!.content.match(/A+/)![0].length).toBe(6000);
  });
});
