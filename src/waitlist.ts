import { z } from "zod";
import { clientNetwork } from "./net";
import { TECH_IDS } from "./taxonomy";

/**
 * Waitlist for the paid stack alerts.
 *
 * Abuse protection, without CAPTCHAs or third parties:
 * - honeypot field (bots fill every input) and a minimum time-to-submit
 * - rate limit per IP, using an HMAC of the IP (the raw IP is never stored)
 * - JSON-only endpoint: a cross-site HTML form can't post here without a CORS preflight
 * - the same response for new, duplicate and removed e-mails (no enumeration)
 */

export const RATE_LIMIT = { max: 5, windowMs: 60 * 60_000 };
export const MIN_FILL_MS = 2_000;
export const MAX_BODY_BYTES = 4 * 1024;

export const WaitlistInput = z.object({
  action: z.enum(["join", "leave"]).default("join"),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  channel: z.enum(["whatsapp", "telegram", "email"]).default("email"),
  audience: z.enum(["personal", "team"]).default("personal"),
  techs: z.array(z.string()).max(40).default([]),
  lang: z.enum(["pt-BR", "en"]).default("pt-BR"),
  source: z.enum(["home", "foryou", "article"]).default("home"),
  consent: z.boolean().default(false),
  /** Honeypot: hidden from people, filled by bots. Must be empty. */
  website: z.string().max(200).default(""),
  /** Milliseconds between opening the form and submitting it. */
  elapsedMs: z.number().int().min(0).max(86_400_000).default(0),
});
export type WaitlistInput = z.infer<typeof WaitlistInput>;

export type Verdict = { ok: true; data: WaitlistInput } | { ok: false; status: number; error: string; silent?: boolean };

/** Pure validation, unit-tested. `silent` = looks like a bot: answer 200 and store nothing. */
export function checkSubmission(body: unknown): Verdict {
  const parsed = WaitlistInput.safeParse(body);
  if (!parsed.success) return { ok: false, status: 400, error: "invalid" };
  const d = parsed.data;
  if (d.website) return { ok: false, status: 200, error: "bot", silent: true };
  if (d.elapsedMs < MIN_FILL_MS) return { ok: false, status: 200, error: "too fast", silent: true };
  if (d.action === "join" && !d.consent) return { ok: false, status: 400, error: "consent required" };
  d.techs = [...new Set(d.techs.filter((t) => TECH_IDS.includes(t)))];
  return { ok: true, data: d };
}

/** HMAC-SHA256 of the client network (src/net.ts), so attempts can be counted without keeping the address. */
export async function hashIp(ip: string, key: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(`waitlist-ip:${key}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(ip));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

const respond = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
    },
  });

/** POST /api/waitlist */
export async function handleWaitlist(req: Request, db: D1Database, hmacKey: string): Promise<Response> {
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return respond({ error: "unsupported media type" }, 415);
  }
  if (Number(req.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) return respond({ error: "too large" }, 413);
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return respond({ error: "too large" }, 413);

  // Rate limit before doing anything else.
  const ipHash = await hashIp(clientNetwork(req), hmacKey);
  const now = new Date();
  const since = new Date(now.getTime() - RATE_LIMIT.windowMs).toISOString();
  // Count and insert in one statement: parallel requests can't all pass the check before any is counted.
  const counted = await db.prepare(
    `INSERT INTO form_attempts (ip_hash, at)
     SELECT ?1, ?2 WHERE (SELECT COUNT(*) FROM form_attempts WHERE ip_hash = ?1 AND at >= ?3) < ?4`,
  ).bind(ipHash, now.toISOString(), since, RATE_LIMIT.max).run();
  if (!counted.meta.changes) return respond({ error: "too many requests" }, 429);

  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    /* handled by the validator */
  }
  const v = checkSubmission(body);
  if (!v.ok) return v.silent ? respond({ ok: true }) : respond({ error: v.error }, v.status);
  const d = v.data;
  const ts = now.toISOString();

  if (d.action === "leave") {
    await db.prepare(`DELETE FROM waitlist WHERE email = ?`).bind(d.email).run();
  } else {
    await db.prepare(
      `INSERT INTO waitlist (email, channel, audience, techs, lang, source, consent_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET channel=excluded.channel, audience=excluded.audience, techs=excluded.techs,
         lang=excluded.lang, consent_at=excluded.consent_at, updated_at=excluded.updated_at`,
    ).bind(d.email, d.channel, d.audience, JSON.stringify(d.techs), d.lang, d.source, ts, ts, ts).run();
  }
  // Same answer whether the e-mail was new, already there, or not found.
  return respond({ ok: true });
}

/** Admin: counts only (safe for public CI logs). */
export async function waitlistStats(db: D1Database) {
  const total = await db.prepare(`SELECT COUNT(*) AS n FROM waitlist`).first<{ n: number }>();
  const by = async (col: "channel" | "audience" | "source" | "lang") =>
    (await db.prepare(`SELECT ${col} AS k, COUNT(*) AS n FROM waitlist GROUP BY 1 ORDER BY n DESC`).all<{ k: string; n: number }>()).results;
  const last7 = await db.prepare(`SELECT COUNT(*) AS n FROM waitlist WHERE created_at >= ?`)
    .bind(new Date(Date.now() - 7 * 86_400_000).toISOString()).first<{ n: number }>();
  const techs = await db.prepare(
    `SELECT j.value AS k, COUNT(*) AS n FROM waitlist, json_each(waitlist.techs) AS j GROUP BY 1 ORDER BY n DESC LIMIT 10`,
  ).all<{ k: string; n: number }>();
  return {
    total: total?.n ?? 0,
    last7Days: last7?.n ?? 0,
    channel: await by("channel"),
    audience: await by("audience"),
    source: await by("source"),
    lang: await by("lang"),
    topTechs: techs.results,
  };
}

/** Admin: CSV export (only through the token-protected API, never printed in CI). */
export async function waitlistCsv(db: D1Database): Promise<string> {
  const { results } = await db.prepare(
    `SELECT email, channel, audience, techs, lang, source, created_at FROM waitlist ORDER BY created_at`,
  ).all<Record<string, string>>();
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  // Neutralize spreadsheet formulas (CSV injection) in case anything slipped through validation.
  const safe = (v: string) => esc(/^[=+\-@]/.test(v) ? `'${v}` : v);
  const cols = ["email", "channel", "audience", "techs", "lang", "source", "created_at"];
  return [cols.join(","), ...results.map((r) => cols.map((c) => safe(String(r[c] ?? ""))).join(","))].join("\n") + "\n";
}
