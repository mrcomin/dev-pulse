import { canonicalUrl, itemId, parseFeed, readLimited, selectFresh } from "./feeds";
import { enrichItem, fallbackEnrichment, PROMPT_VERSION, type EnrichOutcome } from "./enrich";
import { fetchArticleText, shouldFetchPage } from "./article";
import {
  assignClusters, DEFAULT_THRESHOLD, EMBED_MODEL, embeddingText, readEmbeddings, VECTOR_RETENTION_DAYS,
  type Neighbor,
} from "./dedup";
import { createLlm, RetryLaterError, type LlmEnv } from "./llm";
import { sourcesForSlice, type Source } from "./sources";

export interface Env extends LlmEnv {
  DB: D1Database;
  ASSETS: Fetcher;
  ASK_DAILY_LIMIT?: string;
  ADMIN_TOKEN?: string;
  /** Limited token for the eval workflows (see EVAL_ROUTES in src/api.ts). */
  EVAL_TOKEN?: string;
  ENRICH_BATCH_SIZE?: string;
  MAX_ITEM_AGE_DAYS?: string;
  MAX_ITEMS_PER_FEED?: string;
  MAX_SUBREQUESTS?: string;
  VECTORS?: Vectorize;
  DEDUP_THRESHOLD?: string;
  /** Model for the faithfulness judge (default: src/judge.ts). */
  JUDGE_MODEL?: string;
  /** Set while the project is paused: see src/now.ts. */
  FROZEN_AT?: string;
  /** Burst limits per network (src/net.ts): database reads that missed the cache, and public POSTs. */
  READ_LIMIT?: RateLimit;
  WRITE_LIMIT?: RateLimit;
}

export const INGEST_SLICES = 3;

/**
 * The free plan allows 50 subrequests per invocation, and both feed fetches and
 * Workers AI calls count. Every step spends from one budget and stops before the cap.
 */
export class Budget {
  used = 0;
  constructor(readonly max: number) {}
  spend(n = 1) {
    this.used += n;
  }
  get remaining() {
    return this.max - this.used;
  }
}

/** Worst case per item: article fetch + invalid answer + repair call + one model fallback. */
export const CALLS_PER_ITEM_WORST_CASE = 4;

/** A claim older than this is considered abandoned (the run that took it crashed or timed out). */
export const CLAIM_TTL_MS = 20 * 60_000;

/** An item gets this many tries before it is stored without the AI. */
export const MAX_ATTEMPTS = 3;

/** D1 accepts at most 100 bound parameters per query; keep a margin. */
export const RETENTION_BATCH = 90;
const USER_AGENT = "DevPulse/0.1 (+https://github.com/; daily tech digest bot)";

export interface StepReport {
  step: string;
  feedsOk: number;
  feedsFailed: number;
  itemsNew: number;
  itemsEnriched: number;
  itemsFallback: number;
  itemsSkipped: number;
  inputTokens: number;
  outputTokens: number;
  subrequests: number;
  deferred: number;
  clustered: number;
  duplicates: number;
  note?: string;
}

const num = (v: string | undefined, d: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : d);

/** Fetches one feed and stores the new, recent entries as `pending`. Returns how many were new. */
async function ingestSource(env: Env, source: Source, now: Date): Promise<number> {
  const maxAgeMs = num(env.MAX_ITEM_AGE_DAYS, 4) * 86_400_000;
  const maxPerFeed = num(env.MAX_ITEMS_PER_FEED, 5);
  const runAt = now.toISOString();

  try {
    const res = await fetch(source.url, {
      headers: { "user-agent": USER_AGENT, accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const entries = parseFeed(await readLimited(res));

    const fresh = selectFresh(entries, now, maxAgeMs, maxPerFeed);

    let inserted = 0;
    if (fresh.length) {
      const stmts = await Promise.all(
        fresh.map(async (e) =>
          env.DB.prepare(
            `INSERT OR IGNORE INTO items
               (id, url, source_id, source_name, title_raw, snippet_raw, hint_area, hint_techs, published_at, fetched_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).bind(
            await itemId(e.url),
            canonicalUrl(e.url),
            source.id,
            source.name,
            e.title,
            e.snippet,
            source.area,
            JSON.stringify(source.techs),
            e.publishedAt ?? runAt,
            runAt,
          ),
        ),
      );
      const results = await env.DB.batch(stmts);
      inserted = results.reduce((n, r) => n + (r.meta.changes ?? 0), 0);
    }

    await env.DB.prepare(
      `INSERT INTO feed_health (source_id, last_run_at, last_ok_at, last_status, last_error, entries_seen)
       VALUES (?, ?, ?, 'ok', NULL, ?)
       ON CONFLICT(source_id) DO UPDATE SET last_run_at=excluded.last_run_at, last_ok_at=excluded.last_ok_at,
         last_status='ok', last_error=NULL, entries_seen=excluded.entries_seen`,
    ).bind(source.id, runAt, runAt, entries.length).run();

    return inserted;
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    await env.DB.prepare(
      `INSERT INTO feed_health (source_id, last_run_at, last_status, last_error)
       VALUES (?, ?, 'error', ?)
       ON CONFLICT(source_id) DO UPDATE SET last_run_at=excluded.last_run_at, last_status='error', last_error=excluded.last_error`,
    ).bind(source.id, runAt, msg).run();
    throw e;
  }
}

interface PendingRow {
  id: string;
  url: string;
  source_name: string;
  title_raw: string;
  snippet_raw: string;
  hint_area: string;
  hint_techs: string;
  status: string;
  attempts: number;
}

/** Sends pending items through the LLM while the budget allows, and stores the structured result. */
async function enrichPending(env: Env, limit: number, budget: Budget, report: StepReport, deadline?: number) {
  limit = Math.min(limit, Math.floor(budget.remaining / CALLS_PER_ITEM_WORST_CASE));
  if (limit <= 0) return;
  const now = new Date();
  const staleClaim = new Date(now.getTime() - CLAIM_TTL_MS).toISOString();
  const { results: candidates } = await env.DB.prepare(
    `SELECT id, url, source_name, title_raw, snippet_raw, hint_area, hint_techs, status, attempts
       FROM items WHERE status IN ('pending', 'refresh') AND attempts < ${MAX_ATTEMPTS}
        AND (claimed_at IS NULL OR claimed_at < ?)
      ORDER BY status = 'refresh', attempts, published_at DESC LIMIT ?`,
  ).bind(staleClaim, limit).all<PendingRow>();
  if (!candidates.length) return;
  const llm = createLlm(env, () => budget.spend()); // before claiming: a config error must not leave claims behind

  // Claim atomically: another run that selected the same rows gets changes = 0 and skips them.
  const claims = await env.DB.batch(
    candidates.map((r) =>
      env.DB.prepare(`UPDATE items SET claimed_at = ? WHERE id = ? AND (claimed_at IS NULL OR claimed_at < ?)`)
        .bind(now.toISOString(), r.id, staleClaim),
    ),
  );
  const results = candidates.filter((_, i) => (claims[i]?.meta.changes ?? 0) > 0);
  if (!results.length) return;
  const release = (ids: string[]) =>
    ids.length
      ? env.DB.prepare(`UPDATE items SET claimed_at = NULL WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...ids).run()
      : Promise.resolve();
  const handled = new Set<string>();

  // Sequential on purpose: free tiers rate-limit, and a run only handles ~20 items.
  try {
    for (const row of results) {
      if (budget.remaining < CALLS_PER_ITEM_WORST_CASE) break;
      if (deadline && Date.now() > deadline) break;
      // Read the original article when the feed only has a teaser (costs one subrequest).
      let article = "";
      if (shouldFetchPage(row.url)) {
        budget.spend();
        article = await fetchArticleText(row.url);
      }
      const useArticle = article.length > row.snippet_raw.length;
      const content = useArticle ? article : row.snippet_raw;

      const input = {
        title: row.title_raw,
        snippet: row.snippet_raw,
        content,
        url: row.url,
        sourceName: row.source_name,
        hintArea: row.hint_area,
        hintTechs: JSON.parse(row.hint_techs) as string[],
      };
      let out: EnrichOutcome;
      let deferred = false;
      try {
        out = await enrichItem(llm, input);
      } catch (e) {
        if (!(e instanceof RetryLaterError)) throw e;
        // Temporary limit: leave the remaining items pending for the next step.
        report.deferred++;
        report.note = e.message.slice(0, 200);
        if (!e.timedOut) break; // quota or rate limit: not this item's fault, no attempt is counted
        // Every model timed out on this item. Count the attempt, so it goes behind the others in the queue.
        if (row.attempts + 1 < MAX_ATTEMPTS || row.status === "refresh") {
          // A published item that keeps timing out simply keeps the brief it already has.
          const giveUp = row.attempts + 1 >= MAX_ATTEMPTS;
          await env.DB.prepare(`UPDATE items SET attempts = attempts + 1, status = ?, claimed_at = NULL WHERE id = ?`)
            .bind(giveUp ? "done" : row.status, row.id).run();
          handled.add(row.id);
          break;
        }
        // Last attempt: publish it without the AI instead of leaving it in the queue forever.
        deferred = true;
        out = {
          enrichment: fallbackEnrichment(input), source: "fallback", model: null,
          inputTokens: 0, outputTokens: 0, latencyMs: 0, error: e.message.slice(0, 300),
        };
      }
      const e = out.enrichment;
      const status = e.relevant ? "done" : "skipped";

      await env.DB.prepare(
        `UPDATE items SET status=?, attempts=attempts+1, relevant=?, area=?, techs=?, kind=?, importance=?,
           title_pt=?, title_en=?, summary_pt=?, summary_en=?, points_pt=?, points_en=?, impact_pt=?, impact_en=?,
           content_source=?, content_chars=?, enrich_source=?, model=?, prompt_version=?,
           input_tokens=?, output_tokens=?, latency_ms=?, error=?, enriched_at=?, claimed_at=NULL
         WHERE id=?`,
      ).bind(
        status, e.relevant ? 1 : 0, e.area, JSON.stringify(e.techs), e.kind, e.importance,
        e.title_pt, e.title_en, e.summary_pt, e.summary_en,
        JSON.stringify(e.points_pt), JSON.stringify(e.points_en), e.impact_pt || null, e.impact_en || null,
        useArticle ? "page" : "feed", content.length,
        out.source, out.model, PROMPT_VERSION,
        out.inputTokens, out.outputTokens, out.latencyMs, out.error ?? null, new Date().toISOString(), row.id,
      ).run();

      handled.add(row.id);
      report.inputTokens += out.inputTokens;
      report.outputTokens += out.outputTokens;
      if (status === "skipped") report.itemsSkipped++;
      else if (out.source === "fallback") report.itemsFallback++;
      else report.itemsEnriched++;
      if (deferred) break; // the models are slow right now: let the next step continue
    }
  } finally {
    // Items we claimed but did not get to (budget, deadline, temporary limit) go back to the queue now.
    await release(results.map((r) => r.id).filter((id) => !handled.has(id)));
  }
}

interface ClusterRow {
  id: string; title_en: string; summary_en: string; published_at: string;
}

/**
 * Embeds freshly enriched items and links duplicates (see src/dedup.ts).
 * Cost per batch: 1 embedding call + 1 Vectorize query per item + 1 upsert (+1 retention delete).
 * Skipped when the VECTORS binding isn't configured (e.g. local dev).
 */
async function clusterPending(env: Env, budget: Budget, report: StepReport) {
  if (!env.VECTORS || !env.AI) return;
  const limit = Math.min(20, budget.remaining - 3);
  if (limit <= 0) return;

  const { results: rows } = await env.DB.prepare(
    `SELECT id, title_en, summary_en, published_at FROM items
      WHERE status IN ('done', 'refresh') AND relevant = 1 AND embedded_at IS NULL AND title_en IS NOT NULL
      ORDER BY published_at ASC LIMIT ?`,
  ).bind(limit).all<ClusterRow>();

  if (rows.length) {
    budget.spend();
    const vectors = readEmbeddings(await env.AI.run(EMBED_MODEL as Parameters<Ai["run"]>[0], { text: rows.map(embeddingText) } as never));

    // Nearest stored neighbors for each item, then resolve their cluster and date from D1.
    const raw = new Map<string, { id: string; score: number }[]>();
    for (let i = 0; i < rows.length; i++) {
      budget.spend();
      const res = await env.VECTORS.query(vectors[i]!, { topK: 5 });
      raw.set(rows[i]!.id, res.matches.map((m) => ({ id: m.id, score: m.score })));
    }
    const ids = [...new Set([...raw.values()].flat().map((m) => m.id))];
    const info = new Map<string, { title: string; publishedAt: string; clusterId: string }>();
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      const { results } = await env.DB.prepare(
        `SELECT id, title_en, published_at, COALESCE(cluster_id, id) AS cluster_id FROM items WHERE id IN (${chunk.map(() => "?").join(",")})`,
      ).bind(...chunk).all<{ id: string; title_en: string; published_at: string; cluster_id: string }>();
      for (const r of results) info.set(r.id, { title: r.title_en, publishedAt: r.published_at, clusterId: r.cluster_id });
    }
    const neighbors = new Map<string, Neighbor[]>();
    for (const [id, matches] of raw) {
      neighbors.set(id, matches.flatMap((m) => {
        const i = info.get(m.id);
        return i ? [{ id: m.id, score: m.score, ...i }] : [];
      }));
    }

    const threshold = Number(env.DEDUP_THRESHOLD) || DEFAULT_THRESHOLD;
    const batch = rows.map((r, i) => ({ id: r.id, title: r.title_en, publishedAt: r.published_at, vector: vectors[i]! }));
    const assignments = assignClusters(batch, neighbors, threshold);

    budget.spend();
    await env.VECTORS.upsert(batch.map((b) => ({ id: b.id, values: b.vector, metadata: { publishedAt: b.publishedAt } })));
    const now = new Date().toISOString();
    await env.DB.batch(assignments.map((a) =>
      env.DB.prepare(`UPDATE items SET cluster_id = ?, similarity = ?, embedded_at = ? WHERE id = ?`)
        .bind(a.clusterId, a.similarity, now, a.id),
    ));
    report.clustered += assignments.length;
    report.duplicates += assignments.filter((a) => a.clusterId !== a.id).length;
  }

  // Retention: drop vectors older than VECTOR_RETENTION_DAYS (they can no longer match new items anyway).
  if (budget.remaining >= 1) {
    const cutoff = new Date(Date.now() - VECTOR_RETENTION_DAYS * 86_400_000).toISOString();
    const { results: old } = await env.DB.prepare(
      `SELECT id FROM items WHERE embedded_at IS NOT NULL AND vector_deleted_at IS NULL AND published_at < ? LIMIT ?`,
    ).bind(cutoff, RETENTION_BATCH).all<{ id: string }>();
    if (old.length) {
      budget.spend();
      await env.VECTORS.deleteByIds(old.map((o) => o.id));
      await env.DB.prepare(
        `UPDATE items SET vector_deleted_at = ? WHERE id IN (${old.map(() => "?").join(",")})`,
      ).bind(new Date().toISOString(), ...old.map((o) => o.id)).run();
    }
  }
}

/**
 * One cron step. `slice` = which group of feeds to ingest (or null to only enrich).
 * Every step is logged in the `runs` table.
 */
const SAVE_ATTEMPTS = 4;
const SAVE_WAIT_MS = 1000;

export async function runStep(
  env: Env,
  slice: number | null,
  label: string,
  opts: { limit?: number; maxMs?: number } = {},
): Promise<StepReport> {
  const now = new Date();
  const report: StepReport = {
    step: label, feedsOk: 0, feedsFailed: 0, itemsNew: 0, itemsEnriched: 0,
    itemsFallback: 0, itemsSkipped: 0, inputTokens: 0, outputTokens: 0, subrequests: 0, deferred: 0, clustered: 0, duplicates: 0,
  };
  const budget = new Budget(num(env.MAX_SUBREQUESTS, 45));
  // Housekeeping: rate-limit records and cached answers older than a day are no longer needed.
  const dayAgo = new Date(now.getTime() - 86_400_000).toISOString();
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM form_attempts WHERE at < ?`).bind(dayAgo),
    env.DB.prepare(`DELETE FROM ask_usage WHERE at < ?`).bind(dayAgo),
    env.DB.prepare(`DELETE FROM ask_cache WHERE created_at < ?`).bind(dayAgo),
    // Daily visitor ids (src/visits.ts) are kept 2 days at most; only aggregates stay.
    env.DB.prepare(`DELETE FROM visitor_days WHERE day < ?`).bind(new Date(now.getTime() - 2 * 86_400_000).toISOString().slice(0, 10)),
  ]);

  const run = await env.DB.prepare(`INSERT INTO runs (started_at, step) VALUES (?, ?) RETURNING id`)
    .bind(now.toISOString(), label)
    .first<{ id: number }>();

  let error: string | null = null;
  try {
    if (slice !== null) {
      const sources = sourcesForSlice(slice, INGEST_SLICES);
      budget.spend(sources.length);
      const results = await Promise.allSettled(sources.map((s) => ingestSource(env, s, now)));
      for (const r of results) {
        if (r.status === "fulfilled") {
          report.feedsOk++;
          report.itemsNew += r.value;
        } else report.feedsFailed++;
      }
    }
    const deadline = opts.maxMs ? now.getTime() + opts.maxMs : undefined;
    await enrichPending(env, opts.limit ?? num(env.ENRICH_BATCH_SIZE, 20), budget, report, deadline);
    await clusterPending(env, budget, report);
  } catch (e) {
    error = (e instanceof Error ? e.message : String(e)).slice(0, 500);
  }

  report.subrequests = budget.used;
  if (!error && report.note) error = `deferred: ${report.note}`;

  // On 2026-12-23 a step did its work but this last write was lost, so it looked like a crash.
  // The database can fail for a moment: try again, and keep the reason next to the result.
  let lost = "";
  const save = () => env.DB.prepare(
    `UPDATE runs SET finished_at=?, feeds_ok=?, feeds_failed=?, items_new=?, items_enriched=?, items_fallback=?,
       items_skipped=?, input_tokens=?, output_tokens=?, error=? WHERE id=?`,
  ).bind(
    new Date().toISOString(), report.feedsOk, report.feedsFailed, report.itemsNew, report.itemsEnriched,
    report.itemsFallback, report.itemsSkipped, report.inputTokens, report.outputTokens,
    error ?? (lost ? `deferred: the first write of this result failed: ${lost}` : null), run?.id ?? 0,
  ).run();
  for (let attempt = 1; ; attempt++) {
    try {
      await save();
      break;
    } catch (e) {
      lost = (e instanceof Error ? e.message : String(e)).slice(0, 200);
      console.error("could not record the step", label, attempt, lost);
      if (attempt === SAVE_ATTEMPTS) throw e;
      await new Promise((r) => setTimeout(r, SAVE_WAIT_MS * attempt));
    }
  }

  if (error && !error.startsWith("deferred:")) throw new Error(error);
  return report;
}

/** Maps the cron minute (0/10/.../50) to a step: 3 ingest slices, then enrich-only passes. */
export function stepForMinute(minute: number): { slice: number | null; label: string } {
  const index = Math.floor(minute / 10);
  return index < INGEST_SLICES
    ? { slice: index, label: `ingest:${index}+enrich` }
    : { slice: null, label: "enrich" };
}
