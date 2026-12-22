import { z } from "zod";
import { AREAS, AREA_IDS, TECH_IDS } from "./taxonomy";
import { SOURCES } from "./sources";
import { enrichItem, PROMPT_VERSION } from "./enrich";
import { createLlm } from "./llm";
import { runStep, type Env } from "./pipeline";
import { handleWaitlist, hashIp, waitlistCsv, waitlistStats } from "./waitlist";
import { answerQuestion, AskInput, normalizeQuestion, detectWindowDays } from "./ask";
import { cosine, EMBED_MODEL, readEmbeddings, versionsConflict } from "./dedup";
import { publicStats, saveEvalRun, saveUsage } from "./stats";
import { DEFAULT_JUDGE_MODEL, JudgeInput, judgeBrief } from "./judge";
import { recordHit, visitsReport } from "./visits";
import { queryTerms, rank, SEARCH_DAYS, toDoc, type SearchDoc } from "./search";
import { clientNetwork, withinBurst } from "./net";

/** Headers sent on every API response. */
const API_HEADERS: Record<string, string> = {
  "content-type": "application/json; charset=utf-8",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "cross-origin-resource-policy": "same-origin",
};

export const json = (data: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { ...API_HEADERS, "cache-control": "no-store", ...extra } });

/** The admin token must be long and random; anything shorter disables the admin API. */
export const MIN_ADMIN_TOKEN_LENGTH = 32;
const MAX_ADMIN_BODY_BYTES = 16 * 1024;

/** Constant-time comparison, so the admin token can't be guessed by timing. */
export function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

function hasToken(req: Request, expected = ""): boolean {
  if (expected.length < MIN_ADMIN_TOKEN_LENGTH) return false; // fail closed on a missing/weak secret
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  return token.length > 0 && safeEqual(token, expected);
}

export const isAdmin = (req: Request, env: Pick<Env, "ADMIN_TOKEN">): boolean => hasToken(req, env.ADMIN_TOKEN);

/**
 * What the eval workflows need, and nothing else: run the AI on given text and record scores and usage.
 * They run a pull request's code, so they get EVAL_TOKEN instead of ADMIN_TOKEN: it can't read the
 * waitlist or the visits, start the pipeline or requeue items.
 */
const EVAL_ROUTES = new Set(["enrich", "similarity", "ask", "judge", "evals", "usage"].map((r) => `POST /api/admin/${r}`));
export const mayUse = (req: Request, path: string, env: Pick<Env, "ADMIN_TOKEN" | "EVAL_TOKEN">): boolean =>
  isAdmin(req, env) || (EVAL_ROUTES.has(`${req.method} ${path}`) && hasToken(req, env.EVAL_TOKEN));

/** Keeps only known ids, de-duplicated and sorted (so equivalent queries share one cache entry). */
const csv = (v: string | null, allowed: string[]) =>
  [...new Set((v ?? "").split(",").map((s) => s.trim()).filter((s) => allowed.includes(s)))].sort();

const ALLOWED_DAYS = [1, 7, 30];
const ALLOWED_LIMITS = [50, 150, 300];
const pick = (value: string | null, allowed: number[], fallback: number) => {
  const n = Number(value);
  return allowed.includes(n) ? n : fallback;
};

export interface ItemsQuery {
  areas: string[];
  techs: string[];
  days: number;
  limit: number;
}

/** Turns any query string into a small, closed set of values. */
export function parseItemsQuery(url: URL): ItemsQuery {
  return {
    areas: csv(url.searchParams.get("areas"), AREA_IDS),
    techs: csv(url.searchParams.get("techs"), TECH_IDS),
    days: pick(url.searchParams.get("days"), ALLOWED_DAYS, 7),
    limit: pick(url.searchParams.get("limit"), ALLOWED_LIMITS, 150),
  };
}

interface ItemRow {
  id: string; url: string; source_name: string; published_at: string; area: string; techs: string;
  kind: string; importance: number; title_pt: string; title_en: string; summary_pt: string; summary_en: string;
  enrich_source: string; also_in: string | null;
}

/** Other sources that reported the same story (items merged into this one). */
const ALSO_IN_SQL = `(SELECT json_group_array(json_object('id', d.id, 'source', d.source_name, 'url', d.url))
    FROM items d WHERE d.cluster_id = items.id AND d.id != items.id AND d.status IN ('done', 'refresh'))`;

interface AlsoIn { id: string; source: string; url: string }
function parseAlsoIn(v: string | null): AlsoIn[] {
  try {
    const a = JSON.parse(v ?? "[]");
    return Array.isArray(a)
      ? a.filter((x): x is AlsoIn => x && typeof x.source === "string" && typeof x.url === "string" && /^https?:\/\//.test(x.url))
      : [];
  } catch {
    return [];
  }
}

/** How long an isolate keeps what it read from D1 (the news changes twice a day). */
const MEMORY_TTL_MS = 5 * 60_000;
/** More than a month of stories; only a safety bound. */
const MAX_STORIES = 3000;

type PublicItem = ReturnType<typeof toPublicItem>;
const lists = new Map<string, { at: number; items: PublicItem[] }>();

/** The newest `limit` stories of the period, from memory when read recently. At most 12 different keys. */
async function stories(env: Env, scope: string, days: number, limit: number): Promise<PublicItem[]> {
  const key = `${scope}|${days}|${limit}`;
  const known = lists.get(key);
  if (known && Date.now() - known.at < MEMORY_TTL_MS) return known.items;
  // 'refresh' = already published and waiting to be re-enriched: keep showing it meanwhile.
  // One card per story: hide items that were merged into another one (see src/dedup.ts).
  const { results } = await env.DB.prepare(
    `SELECT id, url, source_name, published_at, area, techs, kind, importance,
            title_pt, title_en, summary_pt, summary_en, enrich_source, ${ALSO_IN_SQL} AS also_in
       FROM items WHERE status IN ('done', 'refresh') AND published_at >= ? AND (cluster_id IS NULL OR cluster_id = id)
      ORDER BY published_at DESC LIMIT ?`,
  ).bind(new Date(Date.now() - days * 86_400_000).toISOString(), limit).all<ItemRow>();
  const items = results.map(toPublicItem);
  lists.set(key, { at: Date.now(), items });
  return items;
}

/**
 * Areas and technologies are filtered here, not in SQL: there are more combinations than any cache can hold,
 * and one D1 query for each would let a single script use up the free plan's daily reads.
 */
export async function latestStories(q: ItemsQuery, env: Env, scope: string) {
  if (!q.areas.length && !q.techs.length) return stories(env, scope, q.days, q.limit);
  const all = await stories(env, scope, q.days, MAX_STORIES);
  return all
    .filter((i) => (!q.areas.length || q.areas.includes(i.area)) && (!q.techs.length || i.techs.some((t) => q.techs.includes(t))))
    .slice(0, q.limit);
}

function toPublicItem(r: ItemRow) {
  return {
    id: r.id,
    url: r.url,
    source: r.source_name,
    publishedAt: r.published_at,
    area: r.area,
    techs: parseList(r.techs),
    kind: r.kind,
    importance: r.importance,
    title: { "pt-BR": r.title_pt, en: r.title_en },
    summary: { "pt-BR": r.summary_pt, en: r.summary_en },
    aiGenerated: r.enrich_source !== "fallback",
    alsoIn: parseAlsoIn(r.also_in),
  };
}

const tooMany = () => json({ error: "rate_limited" }, 429, { "retry-after": "60" });

/**
 * The searchable text of the month, kept in the isolate's memory for a few minutes. Reading and normalizing
 * hundreds of stories for every query would cost most of the free plan's CPU time and D1 reads.
 */
let corpus: { db: string; at: number; docs: SearchDoc[] } | null = null;

async function searchCorpus(env: Env, scope: string): Promise<SearchDoc[]> {
  if (corpus && corpus.db === scope && Date.now() - corpus.at < MEMORY_TTL_MS) return corpus.docs;
  const since = new Date(Date.now() - SEARCH_DAYS * 86_400_000).toISOString();
  const { results } = await env.DB.prepare(
    `SELECT id, published_at, title_pt, title_en, summary_pt, summary_en, source_name, techs, area
       FROM items WHERE status IN ('done', 'refresh') AND (cluster_id IS NULL OR cluster_id = id) AND published_at >= ?
      ORDER BY published_at DESC LIMIT ${MAX_STORIES}`,
  ).bind(since).all<Parameters<typeof toDoc>[0]>();
  corpus = { db: scope, at: Date.now(), docs: results.map(toDoc) };
  return corpus.docs;
}

/** Text search over the last 30 days (src/search.ts), cached per normalized query. */
async function searchItems(req: Request, url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const terms = queryTerms(url.searchParams.get("q") ?? "");
  if (!terms.length) return json({ items: [], terms }, 200, { "cache-control": "public, max-age=300" });
  const key = new Request(`${url.origin}/api/search?q=${encodeURIComponent(terms.join(" "))}`);
  const cache = typeof caches !== "undefined" ? caches.default : undefined;
  const hit = await cache?.match(key);
  if (hit) return hit;

  if (!(await withinBurst(env.READ_LIMIT, req))) return tooMany();

  const ids = rank(await searchCorpus(env, url.origin), terms);

  let items: ReturnType<typeof toPublicItem>[] = [];
  if (ids.length) {
    const rows = await env.DB.prepare(
      `SELECT id, url, source_name, published_at, area, techs, kind, importance,
              title_pt, title_en, summary_pt, summary_en, enrich_source, ${ALSO_IN_SQL} AS also_in
         FROM items WHERE id IN (${ids.map(() => "?").join(",")})`,
    ).bind(...ids).all<ItemRow>();
    const byId = new Map(rows.results.map((r) => [r.id, r]));
    items = ids.map((id) => byId.get(id)).filter((r): r is ItemRow => !!r).map(toPublicItem);
  }
  const res = json({ items, terms }, 200, { "cache-control": "public, max-age=300" });
  if (cache) ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

interface DetailRow extends ItemRow {
  points_pt: string | null; points_en: string | null; impact_pt: string | null; impact_en: string | null;
  content_source: string | null; primary_id: string;
}

const ID_RE = /^[a-f0-9]{32}$/;
const parseList = (v: string | null) => {
  try {
    const a = JSON.parse(v ?? "[]");
    return Array.isArray(a) ? a.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

/** One story with its full brief, or null. `primaryId` differs from `id` when it was merged into another one. */
export async function findStory(id: string, env: Env) {
  if (!ID_RE.test(id)) return null;
  const r = await env.DB.prepare(
    `SELECT id, url, source_name, published_at, area, techs, kind, importance, title_pt, title_en,
            summary_pt, summary_en, enrich_source, points_pt, points_en, impact_pt, impact_en, content_source,
            COALESCE(cluster_id, id) AS primary_id, ${ALSO_IN_SQL} AS also_in
       FROM items WHERE id = ? AND status IN ('done', 'refresh')`,
  ).bind(id).first<DetailRow>();
  if (!r) return null;
  return {
    ...toPublicItem(r),
    points: { "pt-BR": parseList(r.points_pt), en: parseList(r.points_en) },
    impact: { "pt-BR": r.impact_pt ?? "", en: r.impact_en ?? "" },
    readFullPage: r.content_source === "page",
    primaryId: r.primary_id,
  };
}
export type StoryDetail = NonNullable<Awaited<ReturnType<typeof findStory>>>;

/** One item with its full brief, for the in-site article page. */
async function itemDetail(id: string, url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!ID_RE.test(id)) return json({ error: "not found" }, 404);
  const key = new Request(`${url.origin}/api/items/${id}`);
  const cache = typeof caches !== "undefined" ? caches.default : undefined;
  const hit = await cache?.match(key);
  if (hit) return hit;

  const story = await findStory(id, env);
  if (!story) return json({ error: "not found" }, 404, { "cache-control": "public, max-age=60" });
  const { primaryId: _, ...item } = story;
  const res = json({ item }, 200, { "cache-control": "public, max-age=900" });
  if (cache) ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

/** Quality page data: aggregates only, cached at the edge for 10 minutes. */
async function cachedStats(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const key = new Request(`${url.origin}/api/stats`);
  const cache = typeof caches !== "undefined" ? caches.default : undefined;
  const hit = await cache?.match(key);
  if (hit) return hit;
  const res = json(await publicStats(env), 200, { "cache-control": "public, max-age=600" });
  if (cache) ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

/**
 * /api/items is public, so responses are cached, in two layers:
 *  - Workers Cache ([cache] in wrangler.toml) answers a repeated URL without running this code
 *  - the Cache API below also joins equivalent URLs under one normalized key. Cloudflare only documents it
 *    as working on custom domains, so on workers.dev the first layer is the one to count on.
 * What misses both is filtered from memory (latestStories), with an approximate burst limit per network.
 */
async function cachedItems(req: Request, url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const q = parseItemsQuery(url);
  const key = new Request(
    `${url.origin}/api/items?areas=${q.areas.join(",")}&techs=${q.techs.join(",")}&days=${q.days}&limit=${q.limit}`,
  );
  const cache = typeof caches !== "undefined" ? caches.default : undefined;
  const hit = await cache?.match(key);
  if (hit) return hit;

  if (!(await withinBurst(env.READ_LIMIT, req))) return tooMany();
  const res = json({ items: await latestStories(q, env, url.origin) }, 200, { "cache-control": "public, max-age=300" });
  if (cache) ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

const SimilarityInput = z.object({
  pairs: z.array(z.object({ a: z.string().min(1).max(2000), b: z.string().min(1).max(2000), titleA: z.string().max(300).default(""), titleB: z.string().max(300).default("") })).min(1).max(50),
});

/** Admin-only: evaluate a specific Workers AI model instead of the configured chain. */
const ModelOverride = z.string().regex(/^@cf\/[a-z0-9._-]+\/[a-z0-9._-]{2,80}$/i).optional();

const EvalInput = z.object({
  model: ModelOverride,
  title: z.string().min(1).max(300),
  snippet: z.string().max(2000).default(""),
  url: z.url({ protocol: /^https?$/ }).default("https://example.com/item"),
  sourceName: z.string().max(100).default("eval"),
  hintArea: z.enum(AREA_IDS as [string, ...string[]]).default("backend"),
  hintTechs: z.array(z.enum(TECH_IDS as [string, ...string[]])).max(6).default([]),
});

/** Per-visitor and global limits for /api/ask: each question costs ~25 Workers AI neurons. */
export const ASK_LIMITS = { perIpPerHour: 10, defaultDailyTotal: 100, cacheHours: 6 };

async function sha256Hex(text: string): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function handleAsk(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return json({ error: "unsupported media type" }, 415);
  const raw = await req.text();
  if (raw.length > 2048) return json({ error: "too large" }, 413);
  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    /* handled below */
  }
  const parsed = AskInput.safeParse(body);
  if (!parsed.success) return json({ error: "invalid question" }, 400);
  const input = parsed.data;

  // 1) Cache: the same question in the same language within a few hours costs nothing.
  const key = await sha256Hex(`${input.lang}|${detectWindowDays(input.question)}|${normalizeQuestion(input.question)}`);
  const fresh = new Date(Date.now() - ASK_LIMITS.cacheHours * 3_600_000).toISOString();
  const hit = await env.DB.prepare(`SELECT answer FROM ask_cache WHERE key = ? AND created_at >= ?`).bind(key, fresh).first<{ answer: string }>();
  if (hit) return json({ ...JSON.parse(hit.answer), cached: true });

  // 2) Limits: per visitor (HMAC of the IP, never stored raw) and a global daily cap that protects the free quota.
  const ipHash = await hashIp(clientNetwork(req), env.ADMIN_TOKEN!);
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  const dayStart = new Date().toISOString().slice(0, 10);
  // Checked and counted in one statement, so parallel requests can't slip past either limit.
  const counted = await env.DB.prepare(
    `INSERT INTO ask_usage (ip_hash, at)
     SELECT ?1, ?2
      WHERE (SELECT COUNT(*) FROM ask_usage WHERE ip_hash = ?1 AND at >= ?3) < ?4
        AND (SELECT COUNT(*) FROM ask_usage WHERE at >= ?5) < ?6`,
  ).bind(ipHash, new Date().toISOString(), hourAgo, ASK_LIMITS.perIpPerHour, dayStart, Number(env.ASK_DAILY_LIMIT) || ASK_LIMITS.defaultDailyTotal).run();
  if (!counted.meta.changes) {
    const mine = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ask_usage WHERE ip_hash = ? AND at >= ?`).bind(ipHash, hourAgo).first<{ n: number }>();
    return json({ error: (mine?.n ?? 0) >= ASK_LIMITS.perIpPerHour ? "rate_limited" : "daily_limit" }, 429);
  }

  // 3) Retrieve + generate.
  const result = await answerQuestion(env, createLlm(env), input);
  const publicResult = { answer: result.answer, insufficient: result.insufficient, sources: result.sources, related: result.related, understood: result.understood };
  if (!result.insufficient) ctx.waitUntil(
    env.DB.prepare(`INSERT OR REPLACE INTO ask_cache (key, answer, created_at) VALUES (?, ?, ?)`)
      .bind(key, JSON.stringify(publicResult), new Date().toISOString()).run(),
  );
  return json({ ...publicResult, cached: false });
}

export async function handleApi(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;

  // ---- public, read-only ----
  if (req.method === "GET" || req.method === "HEAD") {
    if (path === "/api/taxonomy") return json({ areas: AREAS }, 200, { "cache-control": "public, max-age=3600" });
    if (path === "/api/items") return cachedItems(req, url, env, ctx);
    if (path.startsWith("/api/items/")) return itemDetail(path.slice("/api/items/".length), url, env, ctx);
    if (path === "/api/stats") return cachedStats(url, env, ctx);
    if (path === "/api/search") return searchItems(req, url, env, ctx);
    if (path === "/api/health") {
      // Public view: only "is it alive". Error details stay behind the admin token.
      const last = await env.DB.prepare(`SELECT finished_at, error IS NULL AS ok FROM runs ORDER BY id DESC LIMIT 1`)
        .first<{ finished_at: string | null; ok: number }>();
      return json({ ok: last ? Boolean(last.ok) : null, lastRunAt: last?.finished_at ?? null });
    }
  }

  // Every public POST writes to D1: stop a burst before it does. A dropped page view needs no error.
  if (req.method === "POST" && ["/api/ask", "/api/hit", "/api/waitlist"].includes(path) && !(await withinBurst(env.WRITE_LIMIT, req))) {
    return path === "/api/hit" ? new Response(null, { status: 204, headers: { "cache-control": "no-store" } }) : tooMany();
  }

  // ---- public: ask the feed (RAG) ----
  if (req.method === "POST" && path === "/api/ask") {
    if ((env.ADMIN_TOKEN ?? "").length < MIN_ADMIN_TOKEN_LENGTH) return json({ error: "unavailable" }, 503);
    return handleAsk(req, env, ctx);
  }

  // ---- public write: waitlist ----
  // Privacy-friendly page-view beacon (src/visits.ts). Always 204: nothing to read back.
  if (req.method === "POST" && path === "/api/hit") {
    if ((env.ADMIN_TOKEN ?? "").length >= MIN_ADMIN_TOKEN_LENGTH && Number(req.headers.get("content-length") ?? 0) <= 1024) {
      const text = await req.text();
      let body: unknown = null;
      try { body = JSON.parse(text.slice(0, 1024)); } catch { /* ignored */ }
      ctx.waitUntil(recordHit(env.DB, req, body, env.ADMIN_TOKEN!).catch(() => undefined));
    }
    return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  }

  if (req.method === "POST" && path === "/api/waitlist") {
    // The admin token doubles as the HMAC key for hashing IPs; without a proper secret the form is off.
    if ((env.ADMIN_TOKEN ?? "").length < MIN_ADMIN_TOKEN_LENGTH) return json({ error: "unavailable" }, 503);
    return handleWaitlist(req, env.DB, env.ADMIN_TOKEN!);
  }

  // ---- admin (Authorization: Bearer <ADMIN_TOKEN>; EVAL_TOKEN only for EVAL_ROUTES) ----
  if (path.startsWith("/api/admin/")) {
    if (!mayUse(req, path, env)) return json({ error: "unauthorized" }, 401, { "www-authenticate": "Bearer" });

    if (req.method === "GET" && path === "/api/admin/health") {
      const runs = await env.DB.prepare(`SELECT * FROM runs ORDER BY id DESC LIMIT 12`).all();
      const feeds = await env.DB.prepare(`SELECT * FROM feed_health ORDER BY last_status DESC, source_id`).all();
      const counts = await env.DB.prepare(
        `SELECT status, enrich_source, COUNT(*) AS n FROM items GROUP BY status, enrich_source`,
      ).all();
      // Why items fell back to heuristics (e.g. model unavailable, quota, invalid JSON).
      const errors = await env.DB.prepare(
        `SELECT substr(error, 1, 200) AS error, model, COUNT(*) AS n FROM items
          WHERE error IS NOT NULL GROUP BY 1, 2 ORDER BY n DESC LIMIT 5`,
      ).all();
      // Public-safe aggregates (no messages): used by the ops workflow, whose logs are public.
      const kinds = await env.DB.prepare(
        `SELECT CASE
                  WHEN error LIKE '%deprecated%' OR error LIKE '%5028%' OR error LIKE '%5007%' OR error LIKE '%no LLM model%' THEN 'model_unavailable'
                  WHEN error LIKE '%timed out%' THEN 'timeout'
                  WHEN error LIKE '%subrequest%' OR error LIKE '%429%' OR error LIKE '%rate limit%' OR error LIKE '%neurons%' THEN 'limit'
                  WHEN error LIKE '%JSON%' OR error LIKE '%invalid%' OR error LIKE '%expected%' OR error LIKE '%Too small%' OR error LIKE '%Too big%' THEN 'invalid_output'
                  ELSE 'other' END AS kind,
                COUNT(*) AS n
           FROM items WHERE error IS NOT NULL GROUP BY 1 ORDER BY n DESC`,
      ).all();
      const perf = await env.DB.prepare(
        `SELECT COUNT(*) AS n, CAST(AVG(latency_ms) AS INTEGER) AS avg_latency_ms, MAX(latency_ms) AS max_latency_ms,
                CAST(AVG(input_tokens) AS INTEGER) AS avg_input_tokens, CAST(AVG(output_tokens) AS INTEGER) AS avg_output_tokens,
                GROUP_CONCAT(DISTINCT model) AS models
           FROM items WHERE enrich_source IN ('llm', 'llm-repaired') AND enriched_at >= ?`,
      ).bind(new Date(Date.now() - 86_400_000).toISOString()).first();
      // What happened in the last 24 h — used by the daily alert workflow (counts only).
      const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
      const runs24 = await env.DB.prepare(
        `SELECT COUNT(*) AS total,
                -- only scheduled steps that should have ended by now; a manual run can be cut short by its client
                SUM(CASE WHEN finished_at IS NULL AND step NOT LIKE 'manual:%' AND started_at < ? THEN 1 ELSE 0 END) AS unfinished,
                SUM(CASE WHEN error IS NOT NULL AND error NOT LIKE 'deferred:%' THEN 1 ELSE 0 END) AS failed,
                SUM(CASE WHEN step NOT LIKE 'manual:%' THEN 1 ELSE 0 END) AS scheduled,
                MAX(finished_at) AS last_finished_at
           FROM runs WHERE started_at >= ?`,
      ).bind(new Date(Date.now() - 15 * 60_000).toISOString(), dayAgo).first();
      const items24 = await env.DB.prepare(
        `SELECT COALESCE(enrich_source, 'pending') AS k, COUNT(*) AS n FROM items WHERE enriched_at >= ? GROUP BY 1`,
      ).bind(dayAgo).all<{ k: string; n: number }>();
      // Only sources that are still configured (removed feeds keep their last status in the table).
      const ids = SOURCES.map((x) => x.id);
      const feedStatus = await env.DB.prepare(
        `SELECT last_status AS k, COUNT(*) AS n FROM feed_health WHERE source_id IN (${ids.map(() => "?").join(",")}) GROUP BY 1`,
      ).bind(...ids).all<{ k: string; n: number }>();
      return json({
        sources: SOURCES.length,
        llm: { provider: env.LLM_PROVIDER ?? "workers-ai", model: env.LLM_MODEL ?? null },
        last24h: {
          runs: runs24,
          items: Object.fromEntries(items24.results.map((r) => [r.k, r.n])),
          feeds: Object.fromEntries(feedStatus.results.map((r) => [r.k, r.n])),
        },
        enrichErrorKinds: kinds.results,
        llmLast24h: perf,
        runs: runs.results,
        feeds: feeds.results,
        items: counts.results,
        enrichErrors: errors.results,
      });
    }

    // Send items back through the LLM:
    //   ?scope=fallback (default) - items that fell back to heuristics (e.g. after fixing the model)
    //   ?scope=outdated           - also items written by an older prompt version (e.g. to add the brief)
    if (req.method === "POST" && path === "/api/admin/requeue") {
      const scope = url.searchParams.get("scope") === "outdated" ? "outdated" : "fallback";
      const r = scope === "outdated"
        ? await env.DB.prepare(
            `UPDATE items SET status = CASE status WHEN 'done' THEN 'refresh' ELSE 'pending' END, attempts = 0, error = NULL
              WHERE status IN ('done', 'skipped') AND (enrich_source = 'fallback' OR prompt_version IS NOT ?)`,
          ).bind(PROMPT_VERSION).run()
        : await env.DB.prepare(
            `UPDATE items SET status = 'refresh', attempts = 0, error = NULL
              WHERE enrich_source = 'fallback' AND status = 'done'`,
          ).run();
      return json({ scope, requeued: r.meta.changes ?? 0 });
    }

    // Manual run of one cron step: POST /api/admin/run?slice=0|1|2  (omit slice = enrich only)
    if (req.method === "GET" && path === "/api/admin/waitlist") return json(await waitlistStats(env.DB));
    if (req.method === "POST" && path === "/api/admin/usage") {
      const text = await req.text();
      if (text.length > 64_000) return json({ error: "too large" }, 413);
      let body: unknown = null;
      try { body = JSON.parse(text); } catch { /* invalid */ }
      const saved = await saveUsage(env.DB, body);
      return json(saved, saved.ok ? 201 : 400);
    }
    if (req.method === "GET" && path === "/api/admin/visits") {
      const days = Math.min(90, Math.max(1, Number(url.searchParams.get("days")) || 30));
      return json(await visitsReport(env.DB, days));
    }
    // CI posts each production eval run here (summary only, validated per suite).
    if (req.method === "POST" && path === "/api/admin/evals") {
      if (Number(req.headers.get("content-length") ?? 0) > 64_000) return json({ error: "too large" }, 413);
      const text = await req.text();
      if (text.length > 64_000) return json({ error: "too large" }, 413);
      let body: unknown = null;
      try { body = JSON.parse(text); } catch { /* invalid */ }
      const saved = await saveEvalRun(env.DB, body);
      return json(saved, saved.ok ? 201 : 400);
    }
    if (req.method === "GET" && path === "/api/admin/waitlist.csv") {
      return new Response(await waitlistCsv(env.DB), {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": 'attachment; filename="devpulse-waitlist.csv"',
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        },
      });
    }

    // Manual runs stop starting new items after ~90 s so the HTTP request finishes well within client timeouts.
    // ?limit=1..20 caps how many items one request enriches (default 5).
    if (req.method === "POST" && path === "/api/admin/run") {
      const s = url.searchParams.get("slice");
      const slice = s === null ? null : [0, 1, 2].includes(Number(s)) ? Number(s) : 0;
      const limit = Math.min(20, Math.max(1, Number(url.searchParams.get("limit")) || 5));
      return json(await runStep(env, slice, `manual:${slice ?? "enrich"}`, { limit, maxMs: 90_000 }));
    }

    // Used by the dedup eval: embed text pairs and return their cosine similarity (nothing is stored).
    if (req.method === "POST" && path === "/api/admin/similarity") {
      if (!env.AI) return json({ error: "AI binding missing" }, 503);
      const raw = await req.text();
      if (raw.length > 256 * 1024) return json({ error: "payload too large" }, 413);
      let body: unknown = null;
      try {
        body = JSON.parse(raw);
      } catch {
        /* handled below */
      }
      const parsed = SimilarityInput.safeParse(body);
      if (!parsed.success) return json({ error: z.flattenError(parsed.error) }, 400);
      const texts = parsed.data.pairs.flatMap((p) => [p.a, p.b]);
      const vectors = readEmbeddings(await env.AI.run(EMBED_MODEL as Parameters<Ai["run"]>[0], { text: texts } as never));
      return json({
        model: EMBED_MODEL,
        results: parsed.data.pairs.map((p, i) => ({
          score: Number(cosine(vectors[2 * i]!, vectors[2 * i + 1]!).toFixed(4)),
          versionConflict: versionsConflict(p.titleA, p.titleB),
        })),
      });
    }

    // Used by the RAG eval: same pipeline as /api/ask, without cache or limits.
    if (req.method === "POST" && path === "/api/admin/ask") {
      const body = await req.json().catch(() => null);
      const parsed = AskInput.safeParse(body);
      const model = ModelOverride.safeParse((body as { model?: unknown } | null)?.model);
      if (!parsed.success || !model.success) return json({ error: "invalid input" }, 400);
      const llm = createLlm(model.data ? { ...env, LLM_MODEL: model.data } : env);
      return json(await answerQuestion(env, llm, parsed.data));
    }

    // Used by the eval harness: enrich one item without storing it.
    // Faithfulness judge: checks a brief's claims against its source (used by the evals).
    if (req.method === "POST" && path === "/api/admin/judge") {
      const raw = await req.text();
      if (raw.length > MAX_ADMIN_BODY_BYTES) return json({ error: "payload too large" }, 413);
      let body: unknown = null;
      try { body = JSON.parse(raw); } catch { /* handled below */ }
      const parsed = JudgeInput.safeParse(body);
      const model = ModelOverride.safeParse((body as { model?: unknown } | null)?.model);
      if (!parsed.success || !model.success) return json({ error: "invalid input" }, 400);
      const judge = model.data ?? env.JUDGE_MODEL ?? DEFAULT_JUDGE_MODEL;
      return json(await judgeBrief(createLlm({ ...env, LLM_MODEL: judge }), parsed.data));
    }

    if (req.method === "POST" && path === "/api/admin/enrich") {
      if (Number(req.headers.get("content-length") ?? "0") > MAX_ADMIN_BODY_BYTES) {
        return json({ error: "payload too large" }, 413);
      }
      const raw = await req.text();
      if (raw.length > MAX_ADMIN_BODY_BYTES) return json({ error: "payload too large" }, 413);
      let body: unknown = null;
      try {
        body = JSON.parse(raw);
      } catch {
        /* handled below */
      }
      const parsed = EvalInput.safeParse(body);
      if (!parsed.success) return json({ error: z.flattenError(parsed.error) }, 400);
      const { model, ...item } = parsed.data;
      return json(await enrichItem(createLlm(model ? { ...env, LLM_MODEL: model } : env), item));
    }
  }

  return json({ error: "not found" }, 404);
}
