import { XMLParser } from "fast-xml-parser";

/** A normalized entry from any RSS 2.0 / Atom / RDF feed. */
export interface FeedEntry {
  url: string;
  title: string;
  snippet: string;
  publishedAt: string | null; // ISO 8601
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  // Feeds are untrusted input: only the standard XML/HTML entities are decoded.
  // Custom DOCTYPE entities are removed before parsing (see stripDoctype).
  processEntities: true,
  htmlEntities: true,
});

const asArray = <T>(v: T | T[] | undefined | null): T[] =>
  v == null ? [] : Array.isArray(v) ? v : [v];

/** Pulls plain text out of a node that may be a string, a number or {#text}. */
function text(node: unknown): string {
  if (node == null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (typeof node === "object" && "#text" in (node as Record<string, unknown>)) {
    return String((node as Record<string, unknown>)["#text"] ?? "");
  }
  return "";
}

export function stripHtml(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function toIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(value.trim());
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function atomLink(links: unknown): string {
  const list = asArray(links as Record<string, string> | Record<string, string>[]);
  const alt =
    list.find((l) => !l["@_rel"] || l["@_rel"] === "alternate") ?? list[0];
  if (!alt) return "";
  return typeof alt === "string" ? alt : alt["@_href"] ?? "";
}

/** Feeds larger than this are rejected (real feeds are well under 1 MB). */
export const MAX_FEED_BYTES = 2 * 1024 * 1024;

/**
 * Reads a response body but stops at `maxBytes`, so a compromised or broken
 * feed can't exhaust the Worker's memory with a huge (or endless) response.
 */
export async function readLimited(res: Response, maxBytes = MAX_FEED_BYTES): Promise<string> {
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new Error(`feed too large (${declared} bytes)`);
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error(`feed too large (>${maxBytes} bytes)`);
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    all.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

/**
 * Removes the DOCTYPE (and any entity declarations in it) before parsing.
 * Feeds never need custom entities, and they are the vector for
 * "billion laughs" / entity-expansion attacks.
 */
export function stripDoctype(xml: string): string {
  return xml.replace(/<!DOCTYPE[^[>]*(\[[\s\S]*?\])?\s*>/gi, "");
}

/** Parses RSS 2.0, RSS 1.0 (RDF) and Atom into the same shape. */
export function parseFeed(xml: string, maxSnippet = 4000): FeedEntry[] {
  if (xml.length > MAX_FEED_BYTES) throw new Error("feed too large");
  const doc = parser.parse(stripDoctype(xml)) as Record<string, any>;
  const entries: FeedEntry[] = [];

  // Atom
  if (doc.feed) {
    for (const e of asArray(doc.feed.entry)) {
      entries.push({
        url: atomLink(e.link),
        title: stripHtml(text(e.title)),
        snippet: stripHtml(text(e.summary) || text(e.content)).slice(0, maxSnippet),
        publishedAt: toIso(text(e.published) || text(e.updated)),
      });
    }
  }

  // RSS 2.0
  const channel = doc.rss?.channel;
  if (channel) {
    for (const i of asArray(channel.item)) {
      entries.push({
        url: text(i.link) || text(i.guid),
        title: stripHtml(text(i.title)),
        snippet: stripHtml(text(i.description) || text(i["content:encoded"])).slice(0, maxSnippet),
        publishedAt: toIso(text(i.pubDate) || text(i["dc:date"])),
      });
    }
  }

  // RSS 1.0 / RDF
  const rdf = doc["rdf:RDF"];
  if (rdf) {
    for (const i of asArray(rdf.item)) {
      entries.push({
        url: text(i.link),
        title: stripHtml(text(i.title)),
        snippet: stripHtml(text(i.description)).slice(0, maxSnippet),
        publishedAt: toIso(text(i["dc:date"])),
      });
    }
  }

  return entries.filter((e) => e.url && e.title && /^https?:\/\//i.test(e.url) && URL.canParse(e.url));
}

/**
 * The newest entries worth storing: recent enough, at most `max`.
 * A date in the future (scheduled post, wrong clock, hostile feed) becomes "now";
 * otherwise that story would stay pinned at the top of the page until the date arrives.
 */
export function selectFresh(entries: FeedEntry[], now: Date, maxAgeMs: number, max: number): FeedEntry[] {
  const nowIso = now.toISOString();
  return entries
    .map((e) => (e.publishedAt && e.publishedAt > nowIso ? { ...e, publishedAt: nowIso } : e))
    .filter((e) => !e.publishedAt || now.getTime() - Date.parse(e.publishedAt) <= maxAgeMs)
    .sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""))
    .slice(0, max);
}

/** Removes tracking params / fragments so the same article isn't stored twice. */
export function canonicalUrl(raw: string): string {
  const u = new URL(raw.trim());
  u.hash = "";
  for (const key of [...u.searchParams.keys()]) {
    if (/^(utm_|ref$|source$|fbclid$|gclid$)/i.test(key)) u.searchParams.delete(key);
  }
  u.hostname = u.hostname.toLowerCase();
  if (u.pathname.length > 1 && u.pathname.endsWith("/")) u.pathname = u.pathname.slice(0, -1);
  return u.toString();
}

/** Stable id for an item: SHA-256 of its canonical URL. */
export async function itemId(url: string): Promise<string> {
  const data = new TextEncoder().encode(canonicalUrl(url));
  const hash = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(hash)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}
