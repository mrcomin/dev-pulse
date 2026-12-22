import { describe, expect, it } from "vitest";
import shell from "../web/index.html?raw";
import { esc, handlePage, SITE } from "../src/pages";
import { parseFeed } from "../src/feeds";
import type { Env } from "../src/pipeline";
// @ts-expect-error plain JS module of the web app
import { parseLocation, storyHref } from "../web/js/route.js";
import { addItem, createD1 } from "./d1";

const ID = "a".repeat(32), COPY = "b".repeat(32), PLAIN = "c".repeat(32), WAITING = "d".repeat(32);
const setup = () => {
  const { db, sqlite } = createD1();
  const base = {
    status: "done", area: "ai", techs: '["claude"]', kind: "release", importance: 4, enrich_source: "llm",
    title_pt: "Título em português", title_en: "English title", summary_pt: "Resumo em português.", summary_en: "English summary.",
    points_pt: '["Ponto um","Ponto dois"]', points_en: '["Point one","Point two"]', impact_pt: "Impacto aqui.", impact_en: "Impact here.",
  };
  addItem(sqlite, { ...base, id: ID, cluster_id: ID });
  addItem(sqlite, { ...base, id: COPY, cluster_id: ID });
  addItem(sqlite, { ...base, id: PLAIN, enrich_source: "fallback", area: "backend", title_en: "Plain story", points_pt: "[]", points_en: "[]" });
  addItem(sqlite, { id: WAITING, status: "pending" });
  const env = { DB: db, ASSETS: { fetch: async () => new Response(shell) } } as unknown as Env;
  let n = 0; // a new origin per call, so lists kept in memory don't leak between tests
  const get = async (path: string, origin = `https://p${++n}-${Math.random()}.test`) => {
    const r = await handlePage(new Request(origin + path), env);
    return r && { status: r.status, headers: r.headers, body: await r.text() };
  };
  return { sqlite, base, get };
};

describe("story page", () => {
  it("has the brief, the meta tags and one address per language, without JavaScript", async () => {
    const { get } = setup();
    const pt = (await get(`/pt/n/${ID}`))!;
    expect(pt.status).toBe(200);
    expect(pt.body).toContain('<html lang="pt-BR">');
    expect(pt.body).toContain("<h1>Título em português</h1>");
    expect(pt.body).toContain("<li>Ponto dois</li>");
    expect(pt.body).toContain(`<link rel="canonical" href="${SITE}/pt/n/${ID}" />`);
    expect(pt.body).toContain(`hreflang="en" href="${SITE}/en/n/${ID}"`);
    expect(pt.body).toContain('<meta property="og:title" content="Título em português" />');
    expect(pt.body.match(/<title>/g)).toHaveLength(1);
    expect(pt.body.match(/og:url/g)).toHaveLength(1);
    expect(pt.body).not.toContain("noindex");
    expect(pt.headers.get("content-security-policy")).toContain("script-src 'self'");
    const en = (await get(`/en/n/${ID}`))!;
    expect(en.body).toContain('<html lang="en">');
    expect(en.body).toContain("<h1>English title</h1>");
  });

  it("escapes everything that came from a feed or a model", async () => {
    const { sqlite, base, get } = setup();
    const evil = `</script></title><img src=x onerror=alert(1)>"'$& $1 & <b>`;
    const id = "e".repeat(32);
    addItem(sqlite, { ...base, id, title_en: evil, summary_en: evil, points_en: JSON.stringify([evil, evil]), impact_en: evil, source_name: evil, url: "javascript:alert(1)" });
    const { body } = (await get(`/en/n/${id}`))!;
    expect(body).not.toContain("<img");
    expect(body).not.toContain("javascript:");
    expect(body.match(/<\/title>/g)).toHaveLength(1);
    expect(body).toContain(`<h1>${esc(evil)}</h1>`);
    expect(body.match(/<\/script>/g)).toHaveLength(shell.match(/<\/script>/g)!.length + 1); // + the JSON-LD block
    const ld = JSON.parse(body.match(/ld\+json">(.*?)<\/script>/)![1]!);
    expect(ld.headline).toBe(evil);
  });

  it("redirects a merged copy, and doesn't index a story without an AI brief", async () => {
    const { get } = setup();
    const copy = (await get(`/pt/n/${COPY}`))!;
    expect([copy.status, copy.headers.get("location")]).toEqual([301, `/pt/n/${ID}`]);
    expect((await get(`/pt/n/${PLAIN}`))!.body).toContain('content="noindex"');
  });

  it("answers 404 for unknown, pending or malformed ids, and ignores other paths", async () => {
    const { get } = setup();
    for (const id of ["f".repeat(32), WAITING, "x", "%3Cscript%3E"]) {
      const r = (await get(`/en/n/${id}`))!;
      expect(r.status, id).toBe(404);
      expect(r.body).toContain("noindex");
    }
    expect(await get("/fr/n/" + ID)).toBeNull();
    expect(await get("/")).toBeNull();
  });
});

describe("RSS and sitemap", () => {
  it("the feed is valid for our own parser, in both languages, and filters by area", async () => {
    const { sqlite, base, get } = setup();
    addItem(sqlite, { ...base, id: "9".repeat(32), title_en: 'A & B <T> "q"\u0007' });
    const en = (await get("/en/feed.xml"))!;
    expect(en.headers.get("content-type")).toContain("application/rss+xml");
    const entries = parseFeed(en.body);
    expect(entries.map((e) => e.url)).toContain(`${SITE}/en/n/${ID}`);
    expect(en.body).toContain("<title>A &amp; B &lt;T&gt; &quot;q&quot;</title>");
    expect(entries.map((e) => e.url)).not.toContain(`${SITE}/en/n/${COPY}`);
    expect(parseFeed((await get("/feed.xml"))!.body).map((e) => e.title)).toContain("Título em português");
    expect(parseFeed((await get("/en/feed.xml?areas=backend,nope"))!.body).map((e) => e.title)).toEqual(["Plain story"]);
  });

  it("the sitemap lists only stories worth indexing", async () => {
    const { get } = setup();
    const { body } = (await get("/sitemap.xml"))!;
    expect(body).toContain(`<loc>${SITE}/pt/n/${ID}</loc>`);
    expect(body).toContain(`<loc>${SITE}/en/n/${ID}</loc>`);
    for (const id of [COPY, PLAIN, WAITING]) expect(body).not.toContain(id);
  });
});

describe("addresses in the app", () => {
  it("builds and reads them", () => {
    expect(storyHref(ID, "pt-BR")).toBe(`/pt/n/${ID}`);
    expect(storyHref("demo-1", "en", true)).toBe("#/item/demo-1");
    expect(parseLocation({ pathname: `/en/n/${ID}`, hash: "" })).toMatchObject({ itemId: ID, lang: "en", old: false });
    expect(parseLocation({ pathname: "/", hash: `#/item/${ID}` })).toMatchObject({ itemId: ID, lang: null, old: true });
    expect(parseLocation({ pathname: `/en/n/${ID}`, hash: "#/quality" })).toMatchObject({ itemId: null, page: "quality" });
    expect(parseLocation({ pathname: "/", hash: "#x" })).toMatchObject({ itemId: null, page: null });
  });
});
