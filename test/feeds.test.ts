import { describe, expect, it } from "vitest";
import { canonicalUrl, itemId, parseFeed, stripHtml } from "../src/feeds";

const ATOM = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Release notes from node</title>
  <entry>
    <id>tag:github.com,2008:Repository/27193779/v25.2.0</id>
    <updated>2026-12-06T10:00:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/nodejs/node/releases/tag/v25.2.0"/>
    <title>2026-12-06, Version 25.2.0 (Current)</title>
    <content type="html">&lt;h2&gt;Notable changes&lt;/h2&gt;&lt;p&gt;Faster &lt;code&gt;fs&lt;/code&gt; APIs.&lt;/p&gt;</content>
  </entry>
</feed>`;

const RSS = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>.NET Blog</title>
  <item>
    <title>Performance improvements in .NET</title>
    <link>https://devblogs.microsoft.com/dotnet/perf/?utm_source=rss&amp;utm_medium=rss</link>
    <pubDate>Sat, 06 Dec 2026 15:00:00 +0000</pubDate>
    <description><![CDATA[<p>The JIT got <b>faster</b>.</p><script>alert(1)</script>]]></description>
  </item>
  <item><title>No link item</title></item>
</channel></rss>`;

describe("parseFeed", () => {
  it("parses Atom (GitHub releases)", () => {
    const [e] = parseFeed(ATOM);
    expect(e).toMatchObject({
      url: "https://github.com/nodejs/node/releases/tag/v25.2.0",
      title: "2026-12-06, Version 25.2.0 (Current)",
      publishedAt: "2026-12-06T10:00:00.000Z",
    });
    expect(e!.snippet).toBe("Notable changes Faster fs APIs.");
  });

  it("parses RSS 2.0, strips HTML/scripts and drops entries without a link", () => {
    const entries = parseFeed(RSS);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.snippet).toBe("The JIT got faster .");
    expect(entries[0]!.publishedAt).toBe("2026-12-06T15:00:00.000Z");
  });

  it("returns nothing for non-feed XML", () => {
    expect(parseFeed("<html><body>hi</body></html>")).toEqual([]);
  });
});

describe("urls", () => {
  it("removes tracking params, fragments and trailing slash", () => {
    expect(canonicalUrl("https://Devblogs.Microsoft.com/dotnet/perf/?utm_source=rss&id=2#top")).toBe(
      "https://devblogs.microsoft.com/dotnet/perf?id=2",
    );
  });

  it("gives the same id to the same article with different tracking", async () => {
    expect(await itemId("https://a.dev/x/?utm_medium=rss")).toBe(await itemId("https://a.dev/x"));
  });

  it("stripHtml decodes basic entities", () => {
    expect(stripHtml("a &amp; b&nbsp;<i>c</i>")).toBe("a & b c");
  });
});
