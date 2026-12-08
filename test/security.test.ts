import { describe, expect, it } from "vitest";
import { isAdmin, MIN_ADMIN_TOKEN_LENGTH, parseItemsQuery, safeEqual } from "../src/api";
import { cleanText, validate } from "../src/enrich";
import { parseFeed, readLimited, stripDoctype } from "../src/feeds";

const STRONG = "x".repeat(MIN_ADMIN_TOKEN_LENGTH);
const req = (auth?: string) => new Request("https://dev-pulse.test/api/admin/run", { headers: auth ? { authorization: auth } : {} });

describe("admin auth", () => {
  it("rejects missing or wrong tokens", () => {
    expect(isAdmin(req(), { ADMIN_TOKEN: STRONG })).toBe(false);
    expect(isAdmin(req("Bearer nope"), { ADMIN_TOKEN: STRONG })).toBe(false);
    expect(isAdmin(req(STRONG), { ADMIN_TOKEN: STRONG })).toBe(false); // no "Bearer "
  });

  it("accepts the right token", () => {
    expect(isAdmin(req(`Bearer ${STRONG}`), { ADMIN_TOKEN: STRONG })).toBe(true);
  });

  it("fails closed when the secret is missing or too short", () => {
    expect(isAdmin(req("Bearer "), { ADMIN_TOKEN: "" })).toBe(false);
    expect(isAdmin(req("Bearer "), {})).toBe(false);
    expect(isAdmin(req("Bearer short"), { ADMIN_TOKEN: "short" })).toBe(false);
  });

  it("compares tokens of different length safely", () => {
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(safeEqual("abcd", "abcd")).toBe(true);
  });
});

describe("query allow-listing", () => {
  it("drops unknown/malicious values and normalizes the rest", () => {
    const q = parseItemsQuery(
      new URL("https://x/api/items?areas=backend,'); DROP TABLE items;--,ai,backend&techs=<script>,dotnet&days=9999&limit=1e9"),
    );
    expect(q).toEqual({ areas: ["ai", "backend"], techs: ["dotnet"], days: 7, limit: 150 });
  });
});

describe("untrusted feeds", () => {
  it("does not expand custom entities (billion laughs)", () => {
    const bomb = `<?xml version="1.0"?>
<!DOCTYPE rss [
  <!ENTITY a "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA">
  <!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">
  <!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;">
]>
<rss><channel><item><title>&c;</title><link>https://a.dev/x</link></item></channel></rss>`;
    const entries = parseFeed(bomb);
    expect(entries[0]?.title.length ?? 0).toBeLessThan(50);
  });

  it("strips the DOCTYPE block", () => {
    expect(stripDoctype('<!DOCTYPE x [<!ENTITY e "1">]><a/>')).toBe("<a/>");
  });

  it("ignores entries whose link is not http(s)", () => {
    const xml = `<rss><channel>
      <item><title>bad</title><link>javascript:alert(1)</link></item>
      <item><title>bad2</title><link>data:text/html,hi</link></item>
      <item><title>ok</title><link>https://ok.dev/a</link></item>
    </channel></rss>`;
    expect(parseFeed(xml).map((e) => e.title)).toEqual(["ok"]);
  });

  it("refuses oversized responses", async () => {
    const big = new Response("a".repeat(2048));
    await expect(readLimited(big, 1024)).rejects.toThrow(/too large/);
    const declared = new Response("small", { headers: { "content-length": "999999999" } });
    await expect(readLimited(declared, 1024)).rejects.toThrow(/too large/);
    await expect(readLimited(new Response("small"), 1024)).resolves.toBe("small");
  });
});

describe("model output", () => {
  it("removes links, HTML and control/bidi characters the model may write", () => {
    expect(cleanText("Update now at https://evil.example/login or www.evil.example <b>today</b>‮")).toBe(
      "Update now at or today",
    );
    expect(cleanText("click javascript:alert(1) here")).toBe("click here");
  });

  it("keeps ordinary text intact", () => {
    expect(cleanText("Spark data: faster joins in v4.1")).toBe("Spark data: faster joins in v4.1");
  });

  it("applies cleaning during validation", () => {
    const v = validate({
      relevant: true, area: "backend", techs: [], kind: "news", importance: 2,
      title_pt: "Título https://evil.example", title_en: "Title",
      summary_pt: "Resumo com link https://evil.example/x aqui.", summary_en: "Summary text here.",
      points_pt: ["um ponto", "dois pontos"], points_en: ["one point", "two points"],
      impact_pt: "Nada a fazer por enquanto.", impact_en: "Nothing to do for now.",
    });
    expect(v.title_pt).toBe("Título");
    expect(v.summary_pt).toBe("Resumo com link aqui.");
  });
});
