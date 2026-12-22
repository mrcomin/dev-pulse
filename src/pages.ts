/**
 * Pages that search engines, link previews and feed readers can use without JavaScript:
 *   /pt/n/<id>, /en/n/<id>   one story: the app's page with the brief and its meta tags already in the HTML
 *   /feed.xml, /en/feed.xml  RSS (optionally ?areas=ai,security)
 *   /sitemap.xml             the home page and every story with an AI brief
 *
 * Everything stored came from a feed or a model, so it is untrusted: esc() on every value.
 */
import { findStory, latestStories, parseItemsQuery, type StoryDetail } from "./api";
import { AREAS } from "./taxonomy";
import type { Env } from "./pipeline";

export const SITE = "https://dev-pulse.mrclab.workers.dev";
const OG_IMAGE = `${SITE}/og-v2.png`;
export type PathLang = "pt" | "en";
const LANG = { pt: "pt-BR", en: "en" } as const;
const FEED = { pt: "/feed.xml", en: "/en/feed.xml" } as const;

/** Escapes text for HTML and XML (content and quoted attributes) and drops characters XML forbids. */
export function esc(v: unknown): string {
  return String(v ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : SITE);
const cut = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).replace(/\s+\S*$/, "")}…`);

export const storyPath = (lang: PathLang, id: string) => `/${lang}/n/${id}`;

/** Same policy as web/_headers, which only applies to static files. */
const HTML_HEADERS: Record<string, string> = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy":
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; upgrade-insecure-requests",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "cross-origin-opener-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
};
const xml = (body: string, type: string, maxAge: number) =>
  new Response(body, {
    headers: {
      "content-type": `${type}; charset=utf-8`, "cache-control": `public, max-age=${maxAge}`,
      "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
    },
  });

// ---------- one story ----------
const T = {
  pt: {
    points: "Pontos principais", impact: "O que isso muda pra você", read: "Ler o conteúdo completo no site oficial",
    note: (s: string) => `Resumo escrito por IA a partir de ${s}. Pode conter imprecisões — o texto original é a referência.`,
  },
  en: {
    points: "Key points", impact: "What this means for you", read: "Read the full content on the official site",
    note: (s: string) => `AI-written brief based on ${s}. It may contain mistakes — the original text is the reference.`,
  },
} as const;

export function storyHead(s: StoryDetail, lang: PathLang): string {
  const L = LANG[lang];
  const title = s.title[L] || s.title.en;
  const description = cut(s.summary[L] || s.summary.en, 200);
  const url = SITE + storyPath(lang, s.id);
  const meta = (key: "name" | "property", name: string, content: string) => `<meta ${key}="${name}" content="${esc(content)}" />`;
  // Not executed (a data block), but "<" is still escaped so the text can't close the element.
  const ld = JSON.stringify({
    "@context": "https://schema.org", "@type": "Article", headline: cut(title, 110), description, inLanguage: L,
    datePublished: s.publishedAt, mainEntityOfPage: url, image: OG_IMAGE, isBasedOn: safeUrl(s.url),
    author: { "@type": "Organization", name: "DevPulse", url: SITE }, publisher: { "@type": "Organization", name: "DevPulse", url: SITE },
  }).replace(/</g, "\\u003c");
  return [
    `<title>${esc(title)} — DevPulse</title>`,
    meta("name", "description", description),
    // Without an AI brief there is little here that the source doesn't already have.
    s.aiGenerated ? "" : meta("name", "robots", "noindex"),
    `<link rel="canonical" href="${url}" />`,
    `<link rel="alternate" hreflang="pt-BR" href="${SITE}${storyPath("pt", s.id)}" />`,
    `<link rel="alternate" hreflang="en" href="${SITE}${storyPath("en", s.id)}" />`,
    meta("property", "og:type", "article"),
    meta("property", "og:site_name", "DevPulse"),
    meta("property", "og:title", title),
    meta("property", "og:description", description),
    meta("property", "og:url", url),
    meta("property", "og:image", OG_IMAGE),
    meta("property", "og:image:width", "1200"),
    meta("property", "og:image:height", "630"),
    meta("property", "og:locale", lang === "pt" ? "pt_BR" : "en_US"),
    meta("property", "article:published_time", s.publishedAt),
    meta("name", "twitter:card", "summary_large_image"),
    meta("name", "twitter:title", title),
    meta("name", "twitter:description", description),
    meta("name", "twitter:image", OG_IMAGE),
    `<script type="application/ld+json">${ld}</script>`,
  ].filter(Boolean).join("\n    ");
}

/** The same structure and classes as renderDetail() in web/js/app.js, which takes over when it loads. */
export function storyBody(s: StoryDetail, lang: PathLang): string {
  const L = LANG[lang];
  const t = T[lang];
  const area = AREAS.find((a) => a.id === s.area)?.name[L] ?? s.area;
  const date = new Date(s.publishedAt).toLocaleDateString(L, { day: "numeric", month: "long", year: "numeric", timeZone: "America/Sao_Paulo" });
  const points = s.points[L];
  return [
    `<article class="detail" data-area="${esc(s.area)}" data-kind="${esc(s.kind)}">`,
    `<div class="card-top"><span class="area-tag"><span class="area-icon" aria-hidden="true"></span><span>${esc(area)}</span></span></div>`,
    `<h1>${esc(s.title[L] || s.title.en)}</h1>`,
    `<p class="detail-meta"><strong>${esc(s.source)}</strong> · <time datetime="${esc(s.publishedAt)}">${esc(date)}</time></p>`,
    `<p class="lead">${esc(s.summary[L] || s.summary.en)}</p>`,
    points.length ? `<section class="brief"><h2>${t.points}</h2><ul>${points.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></section>` : "",
    points.length && s.impact[L] ? `<section class="impact"><h2>${t.impact}</h2><p>${esc(s.impact[L])}</p></section>` : "",
    `<div class="source-box"><a class="btn-primary btn-source" href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener noreferrer"><span>${t.read}</span><span aria-hidden="true">↗</span></a>`,
    `<p class="note">${esc(t.note(s.source))}</p></div>`,
    `</article>`,
  ].join("");
}

const HEAD_RE = /<!--head-->[\s\S]*?<!--\/head-->/;
const MAIN_RE = /(<main id="view"[^>]*)>\s*<\/main>/;

/** Puts one story in the app's HTML. Replacements are functions, so "$&" in a title stays plain text. */
export function renderStory(shell: string, s: StoryDetail, lang: PathLang): string {
  if (!HEAD_RE.test(shell) || !MAIN_RE.test(shell)) throw new Error("web/index.html lost its markers");
  return shell
    .replace(/<html lang="[^"]*"/, () => `<html lang="${LANG[lang]}"`)
    .replace(HEAD_RE, () => storyHead(s, lang))
    .replace(MAIN_RE, (_, open: string) => `${open} data-ssr="${s.id}" data-mode="detail">${storyBody(s, lang)}</main>`);
}

const shellHtml = async (env: Env, url: URL) => (await env.ASSETS.fetch(new Request(`${url.origin}/`))).text();

async function storyPage(env: Env, url: URL, lang: PathLang, id: string): Promise<Response> {
  const story = await findStory(id, env);
  if (!story) {
    // The app shows "not found" in the reader's language; the status tells search engines.
    const shell = (await shellHtml(env, url)).replace(HEAD_RE, () => `<title>DevPulse</title>\n    <meta name="robots" content="noindex" />`);
    return new Response(shell, { status: 404, headers: { ...HTML_HEADERS, "cache-control": "public, max-age=60" } });
  }
  // The same news from a second source: one address per story.
  if (story.primaryId !== story.id) {
    return new Response(null, { status: 301, headers: { location: storyPath(lang, story.primaryId), "cache-control": "public, max-age=900" } });
  }
  return new Response(renderStory(await shellHtml(env, url), story, lang), {
    headers: { ...HTML_HEADERS, "cache-control": "public, max-age=300" },
  });
}

// ---------- RSS ----------
type FeedStory = Awaited<ReturnType<typeof latestStories>>[number];

export function rssFeed(items: FeedStory[], lang: PathLang, self: string): string {
  const L = LANG[lang];
  const about = lang === "pt"
    ? "Novidades de tecnologia de fontes oficiais, resumidas por IA duas vezes por dia."
    : "Tech news from official sources, summarized by AI twice a day.";
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">
<channel>
<title>DevPulse</title>
<link>${SITE}/</link>
<description>${about}</description>
<language>${L}</language>
<ttl>360</ttl>
<atom:link href="${esc(self)}" rel="self" type="application/rss+xml" />
${items.map((i) => {
    const link = SITE + storyPath(lang, i.id);
    return `<item>
<title>${esc(i.title[L] || i.title.en)}</title>
<link>${link}</link>
<guid isPermaLink="true">${link}</guid>
<pubDate>${new Date(i.publishedAt).toUTCString()}</pubDate>
<dc:creator>${esc(i.source)}</dc:creator>
<category>${esc(AREAS.find((a) => a.id === i.area)?.name[L] ?? i.area)}</category>
<description>${esc(i.summary[L] || i.summary.en)}</description>
</item>`;
  }).join("\n")}
</channel>
</rss>
`;
}

// ---------- sitemap ----------
/** Two addresses per story; the format allows 50,000 in one file. */
const MAX_SITEMAP_STORIES = 5000;

async function sitemap(env: Env): Promise<string> {
  const { results } = await env.DB.prepare(
    `SELECT id, COALESCE(enriched_at, published_at) AS at FROM items
      WHERE status IN ('done', 'refresh') AND enrich_source != 'fallback' AND (cluster_id IS NULL OR cluster_id = id)
      ORDER BY published_at DESC LIMIT ?`,
  ).bind(MAX_SITEMAP_STORIES).all<{ id: string; at: string }>();
  const entry = (r: { id: string; at: string }, lang: PathLang) =>
    `<url><loc>${SITE}${storyPath(lang, r.id)}</loc><lastmod>${esc(r.at.slice(0, 10))}</lastmod>` +
    `<xhtml:link rel="alternate" hreflang="pt-BR" href="${SITE}${storyPath("pt", r.id)}"/>` +
    `<xhtml:link rel="alternate" hreflang="en" href="${SITE}${storyPath("en", r.id)}"/></url>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
<url><loc>${SITE}/</loc></url>
${results.flatMap((r) => [entry(r, "pt"), entry(r, "en")]).join("\n")}
</urlset>
`;
}

/** Returns null when the address isn't one of these pages. */
export async function handlePage(req: Request, env: Env): Promise<Response | null> {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  const url = new URL(req.url);
  const story = url.pathname.match(/^\/(pt|en)\/n\/([^/]{1,64})\/?$/);
  if (story) return storyPage(env, url, story[1] as PathLang, story[2]!);
  if (url.pathname === FEED.pt || url.pathname === FEED.en) {
    const lang: PathLang = url.pathname === FEED.en ? "en" : "pt";
    const { areas } = parseItemsQuery(url);
    const items = await latestStories({ areas, techs: [], days: 7, limit: 50 }, env, url.origin);
    const self = `${SITE}${url.pathname}${areas.length ? `?areas=${areas.join(",")}` : ""}`;
    return xml(rssFeed(items, lang, self), "application/rss+xml", 900);
  }
  if (url.pathname === "/sitemap.xml") return xml(await sitemap(env), "application/xml", 3600);
  return null;
}
