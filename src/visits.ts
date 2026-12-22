/**
 * Privacy-friendly visit counter (admin-only report).
 *
 * - No cookies, no localStorage id, no IP address stored: a visitor is a daily HMAC of
 *   (IP + user agent + day), with a key derived from ADMIN_TOKEN. It cannot be reversed or linked
 *   across days, and the table is purged after 2 days. Only aggregates are kept.
 * - Country comes from Cloudflare (request.cf.country); referrer is reduced to a known site name.
 * - Bots, Do Not Track / Global Privacy Control and the owner's own browser (?notrack) are skipped
 *   on the client; bot user agents are also skipped here. Each visitor counts at most 200 views a day,
 *   and each network at most 1,000, whatever user agents it claims: past that nothing is written, so
 *   fake traffic can neither inflate the numbers much nor use up the database's daily write quota.
 */
import { z } from "zod";
import { clientNetwork } from "./net";

export const PAGES = ["home", "foryou", "quality", "item"] as const;
export const MAX_HITS_PER_VISITOR_PER_DAY = 200;
export const MAX_HITS_PER_NETWORK_PER_DAY = 1000;
const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|linkedinbot|embedly|headless|lighthouse|python-requests|curl|wget|httpclient/i;

const REFERRERS: [string, RegExp][] = [
  ["linkedin", /(^|\.)linkedin\.com$|^lnkd\.in$/],
  ["github", /(^|\.)github\.com$/],
  ["google", /(^|\.)google\.[a-z.]+$/],
  ["bing", /(^|\.)bing\.com$/],
  ["duckduckgo", /(^|\.)duckduckgo\.com$/],
  ["twitter", /(^|\.)(twitter\.com|x\.com|t\.co)$/],
  ["reddit", /(^|\.)reddit\.com$/],
  ["whatsapp", /(^|\.)whatsapp\.(com|net)$/],
  ["portfolio", /^matheuscomin\.pages\.dev$/],
];

/** Reduces a referrer URL to a known site name; never stores the URL itself. */
export function referrerName(ref: string | undefined, ownHost: string): string {
  if (!ref) return "direct";
  let host: string;
  try {
    host = new URL(ref).hostname.toLowerCase();
  } catch {
    return "other";
  }
  if (host === ownHost) return "direct";
  return REFERRERS.find(([, re]) => re.test(host))?.[0] ?? "other";
}

export const HitInput = z.object({ page: z.enum(PAGES), ref: z.string().max(500).optional() });

async function visitorId(ip: string, ua: string, day: string, key: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(`visits:${day}:${key}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`${ip}|${ua}`));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
}

export async function recordHit(db: D1Database, req: Request, body: unknown, key: string): Promise<void> {
  const parsed = HitInput.safeParse(body);
  const ua = req.headers.get("user-agent") ?? "";
  if (!parsed.success || !ua || BOT_RE.test(ua)) return;
  const day = new Date().toISOString().slice(0, 10);
  const ip = req.headers.get("cf-connecting-ip") ?? "";
  const country = /^[A-Z]{2}$/.test(String((req as { cf?: { country?: unknown } }).cf?.country ?? "")) ? String((req as { cf?: { country?: string } }).cf!.country) : "XX";
  const referrer = referrerName(parsed.data.ref, new URL(req.url).hostname);

  // Adds one view, or writes nothing and returns null once the cap is reached.
  const count = async (id: string, max: number) =>
    (
      await db
        .prepare(`INSERT INTO visitor_days (day, visitor, hits) VALUES (?, ?, 1)
                  ON CONFLICT (day, visitor) DO UPDATE SET hits = hits + 1 WHERE hits < ? RETURNING hits`)
        .bind(day, id, max)
        .first<{ hits: number }>()
    )?.hits ?? null;
  // The network id is a daily HMAC too, and is purged with the visitor ids.
  if ((await count(`net:${await visitorId(clientNetwork(req), "", day, key)}`, MAX_HITS_PER_NETWORK_PER_DAY)) === null) return;
  const hits = await count(await visitorId(ip, ua, day, key), MAX_HITS_PER_VISITOR_PER_DAY);
  if (hits === null) return;
  await db
    .prepare(`INSERT INTO visits (day, country, page, referrer, views, visitors) VALUES (?, ?, ?, ?, 1, ?)
              ON CONFLICT (day, country, page, referrer) DO UPDATE SET views = views + 1, visitors = visitors + excluded.visitors`)
    .bind(day, country, parsed.data.page, referrer, hits === 1 ? 1 : 0)
    .run();
}

/** Admin report: daily totals, top countries, referrers and pages for the last N days. */
export async function visitsReport(db: D1Database, days: number) {
  const since = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const q = (sql: string) => db.prepare(sql).bind(since).all<Record<string, string | number>>().then((r) => r.results);
  const [daily, countries, referrers, pages, total] = await Promise.all([
    q(`SELECT day, SUM(views) AS views, SUM(visitors) AS visitors FROM visits WHERE day >= ? GROUP BY day ORDER BY day`),
    q(`SELECT country, SUM(visitors) AS visitors, SUM(views) AS views FROM visits WHERE day >= ? GROUP BY country ORDER BY visitors DESC, views DESC LIMIT 15`),
    q(`SELECT referrer, SUM(visitors) AS visitors, SUM(views) AS views FROM visits WHERE day >= ? GROUP BY referrer ORDER BY visitors DESC LIMIT 10`),
    q(`SELECT page, SUM(views) AS views FROM visits WHERE day >= ? GROUP BY page ORDER BY views DESC`),
    q(`SELECT COALESCE(SUM(views), 0) AS views, COALESCE(SUM(visitors), 0) AS visitors, COUNT(DISTINCT country) AS countries FROM visits WHERE day >= ?`),
  ]);
  return { days, since, total: total[0], daily, countries, referrers, pages };
}
