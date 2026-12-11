/**
 * Public quality page data (/api/stats) and the eval history behind it.
 *
 * Eval runs on production are posted by CI (POST /api/admin/evals). Each suite's summary is
 * validated against a strict schema before it is stored, and only those fields are ever
 * published, so nothing unexpected (e.g. raw model output) can reach the public page.
 */
import { z } from "zod";
import type { Env } from "./pipeline";
import { FREE_NEURONS_PER_DAY, neurons } from "./pricing";
import { PROMPT_VERSION } from "./prompt-version";
import { ASK_PROMPT_VERSION } from "./ask-version";
import { DEFAULT_THRESHOLD } from "./dedup";
import { SOURCES } from "./sources";

const n = z.number().finite().min(0);
const count = z.number().int().min(0).max(100_000);
const ratio = z.number().finite().min(0).max(1);
const pair = z.object({ pass: count, total: count });
const tokens = z.object({ input: n, output: n });

export const SUMMARIES = {
  enrich: z.object({
    cases: count,
    passed: count,
    metrics: z.array(z.object({ name: z.string().max(80), hits: count, total: count })).max(20),
    latency: z.object({ p50: n, p95: n }),
    avgTokens: tokens,
  }),
  dedup: z.object({ threshold: ratio, precision: ratio, recall: ratio, f1: ratio, tp: count, fp: count, fn: count }),
  ask: z.object({ answerable: pair, outOfScope: pair, injection: pair, grounded: ratio, latencyP50: n, avgTokens: tokens.optional() }),
  faith: z.object({
    cases: count,
    judged: count,
    claims: count,
    counts: z.object({ supported: count, background: count, unsupported: count, contradicted: count }),
    faithfulness: ratio,
    fullyFaithful: count,
    judgeErrors: count,
  }),
  judge: z.object({
    caught: pair,
    falseAlarms: z.object({ fail: count, total: count }),
    invalid: count,
  }),
  models: z.object({
    runs: z
      .array(
        z.object({
          model: z.string().max(100),
          error: z.string().max(200).optional(),
          quality: z.number().int().min(0).max(100),
          safe: z.boolean(),
          enrich: z.object({ passed: count, cases: count, p50: n }).optional(),
          ask: z.object({ answerable: z.string().max(12), grounded: ratio, p50: n }).optional(),
          neuronsPerItem: n.nullable().optional(),
          neuronsPerQuestion: n.nullable().optional(),
        }),
      )
      .max(12),
  }),
} as const;

export type Suite = keyof typeof SUMMARIES;
const SUITES = Object.keys(SUMMARIES) as Suite[];

export const EvalPost = z.object({
  suite: z.enum(SUITES as [Suite, ...Suite[]]),
  model: z.string().max(200).optional(),
  version: z.string().max(40).optional(),
  summary: z.unknown(),
});

const KEEP_PER_SUITE = 60;

/** Real usage posted by CI (scripts/ai-usage.mjs --post), validated before it is stored. */
export const UsagePost = z.object({
  last24h: n.max(1_000_000),
  byDay: z
    .array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        model: z.string().regex(/^@cf\/[a-z0-9._-]+\/[a-z0-9._-]{2,80}$/i),
        calls: count,
        neurons: n.max(1_000_000),
        inputTokens: n.default(0),
        outputTokens: n.default(0),
      }),
    )
    .max(500),
});

export async function saveUsage(db: D1Database, body: unknown): Promise<{ ok: boolean; error?: string }> {
  const parsed = UsagePost.safeParse(body);
  if (!parsed.success) return { ok: false, error: "invalid usage" };
  const stmts = parsed.data.byDay.map((r) =>
    db
      .prepare(
        `INSERT INTO ai_usage (day, model, calls, neurons, input_tokens, output_tokens) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (day, model) DO UPDATE SET calls = excluded.calls, neurons = excluded.neurons,
           input_tokens = excluded.input_tokens, output_tokens = excluded.output_tokens`,
      )
      .bind(r.date, r.model, r.calls, Math.round(r.neurons), Math.round(r.inputTokens), Math.round(r.outputTokens)),
  );
  stmts.push(
    db
      .prepare(`INSERT INTO ai_usage_window (id, measured_at, last24h) VALUES (1, ?, ?)
                ON CONFLICT (id) DO UPDATE SET measured_at = excluded.measured_at, last24h = excluded.last24h`)
      .bind(new Date().toISOString(), Math.round(parsed.data.last24h)),
  );
  await db.batch(stmts);
  await db.prepare(`DELETE FROM ai_usage WHERE day < ?`).bind(new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10)).run();
  return { ok: true };
}

export async function saveEvalRun(db: D1Database, body: unknown): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  const post = EvalPost.safeParse(body);
  if (!post.success) return { ok: false, error: "invalid run" };
  const summary = SUMMARIES[post.data.suite].safeParse(post.data.summary);
  if (!summary.success) return { ok: false, error: `invalid ${post.data.suite} summary` };
  const res = await db
    .prepare(`INSERT INTO eval_runs (suite, created_at, model, version, summary) VALUES (?, ?, ?, ?, ?)`)
    .bind(post.data.suite, new Date().toISOString(), post.data.model ?? null, post.data.version ?? null, JSON.stringify(summary.data))
    .run();
  await db
    .prepare(`DELETE FROM eval_runs WHERE suite = ? AND id NOT IN (SELECT id FROM eval_runs WHERE suite = ? ORDER BY id DESC LIMIT ?)`)
    .bind(post.data.suite, post.data.suite, KEEP_PER_SUITE)
    .run();
  return { ok: true, id: Number(res.meta.last_row_id ?? 0) };
}

interface EvalRow { suite: Suite; created_at: string; model: string | null; version: string | null; summary: string }

/** Re-validates on the way out too: rows written by an older schema are skipped, never published raw. */
function parseRow(r: EvalRow) {
  const s = SUMMARIES[r.suite]?.safeParse(JSON.parse(r.summary));
  return s?.success ? { at: r.created_at, model: r.model, version: r.version, summary: s.data } : null;
}

export async function publicStats(env: Env) {
  const now = Date.now();
  const since = (days: number) => new Date(now - days * 86_400_000).toISOString();

  // Items enriched per day (last 14 days), split by how they were enriched.
  const daily = await env.DB.prepare(
    `SELECT substr(enriched_at, 1, 10) AS day,
            SUM(CASE WHEN enrich_source IN ('llm', 'llm-repaired') THEN 1 ELSE 0 END) AS ai,
            SUM(CASE WHEN enrich_source = 'fallback' THEN 1 ELSE 0 END) AS fallback
       FROM items WHERE enriched_at >= ? GROUP BY 1 ORDER BY 1`,
  ).bind(since(14)).all<{ day: string; ai: number; fallback: number }>();

  // LLM tokens of the last 24 h, priced per model.
  const usage = await env.DB.prepare(
    `SELECT model, COUNT(*) AS n, SUM(input_tokens) AS input, SUM(output_tokens) AS output, CAST(AVG(latency_ms) AS INTEGER) AS latency
       FROM items WHERE enrich_source IN ('llm', 'llm-repaired') AND enriched_at >= ? AND model IS NOT NULL GROUP BY model`,
  ).bind(since(1)).all<{ model: string; n: number; input: number; output: number; latency: number }>();
  let neurons24 = 0;
  let priced = true;
  for (const u of usage.results) {
    const v = neurons(u.model, { input: u.input ?? 0, output: u.output ?? 0 });
    if (v === null) priced = false;
    else neurons24 += v;
  }
  const enriched24 = usage.results.reduce((a, u) => a + u.n, 0);

  const dup = await env.DB.prepare(
    `SELECT SUM(CASE WHEN cluster_id IS NOT NULL AND cluster_id != id THEN 1 ELSE 0 END) AS merged, COUNT(*) AS total
       FROM items WHERE status IN ('done', 'refresh') AND fetched_at >= ?`,
  ).bind(since(30)).first<{ merged: number | null; total: number }>();

  const ids = SOURCES.map((s) => s.id);
  const feeds = await env.DB.prepare(
    `SELECT SUM(CASE WHEN last_status = 'ok' THEN 1 ELSE 0 END) AS ok FROM feed_health WHERE source_id IN (${ids.map(() => "?").join(",")})`,
  ).bind(...ids).first<{ ok: number | null }>();

  const lastRun = await env.DB.prepare(
    `SELECT finished_at, error FROM runs WHERE finished_at IS NOT NULL AND step NOT LIKE 'manual:%' ORDER BY id DESC LIMIT 1`,
  ).first<{ finished_at: string; error: string | null }>();

  const asks = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ask_usage WHERE at >= ?`).bind(since(1)).first<{ n: number }>();

  // Real usage measured by Cloudflare (posted daily by CI): daily totals and the cost of one brief.
  const usageDays = await env.DB.prepare(
    `SELECT day, SUM(neurons) AS neurons, SUM(calls) AS calls FROM ai_usage WHERE day >= ? GROUP BY day ORDER BY day`,
  ).bind(since(14).slice(0, 10)).all<{ day: string; neurons: number; calls: number }>();
  const writer = (env.LLM_MODEL ?? "").split(",")[0] || "";
  const perCall = await env.DB.prepare(
    `SELECT SUM(neurons) AS neurons, SUM(calls) AS calls FROM ai_usage WHERE model = ? AND day >= ?`,
  ).bind(writer, since(7).slice(0, 10)).first<{ neurons: number | null; calls: number | null }>();
  const window = await env.DB.prepare(`SELECT measured_at, last24h FROM ai_usage_window WHERE id = 1`).first<{ measured_at: string; last24h: number }>();

  // Latest run per suite + the enrichment history for the trend line.
  const latest = await env.DB.prepare(
    `SELECT e.suite, e.created_at, e.model, e.version, e.summary FROM eval_runs e
       JOIN (SELECT suite, MAX(id) AS id FROM eval_runs GROUP BY suite) l ON l.id = e.id`,
  ).all<EvalRow>();
  const history = await env.DB.prepare(
    `SELECT suite, created_at, model, version, summary FROM eval_runs WHERE suite IN ('enrich', 'ask') ORDER BY id DESC LIMIT 40`,
  ).all<EvalRow>();

  const evals: Partial<Record<Suite, ReturnType<typeof parseRow>>> = {};
  for (const r of latest.results) evals[r.suite] = parseRow(r);

  return {
    generatedAt: new Date(now).toISOString(),
    agent: {
      model: (env.LLM_MODEL ?? "").split(",")[0] || null,
      promptVersion: PROMPT_VERSION,
      askVersion: ASK_PROMPT_VERSION,
      dedupThreshold: Number(env.DEDUP_THRESHOLD) || DEFAULT_THRESHOLD,
      sources: SOURCES.length,
      feedsOk: feeds?.ok ?? 0,
      lastRunAt: lastRun?.finished_at ?? null,
      lastRunOk: lastRun ? !lastRun.error || lastRun.error.startsWith("deferred:") : null,
    },
    last24h: {
      enriched: enriched24,
      neurons: priced ? Math.round(neurons24) : null,
      freeNeurons: FREE_NEURONS_PER_DAY,
      avgLatencyMs: enriched24 ? Math.round(usage.results.reduce((a, u) => a + u.latency * u.n, 0) / enriched24) : null,
      questions: asks?.n ?? 0,
    },
    daily: daily.results,
    usage: {
      source: usageDays.results.length ? "cloudflare" : "estimate",
      days: usageDays.results,
      last24h: window ? { measuredAt: window.measured_at, neurons: window.last24h } : null,
      neuronsPerCall: perCall?.calls ? Math.round((perCall.neurons ?? 0) / perCall.calls) : null,
    },
    dedup: { merged: dup?.merged ?? 0, total: dup?.total ?? 0 },
    evals,
    history: history.results
      .map((r) => {
        const p = parseRow(r);
        if (!p) return null;
        if (r.suite === "enrich") {
          const s = p.summary as z.infer<typeof SUMMARIES.enrich>;
          return { suite: "enrich", at: p.at, version: p.version, score: s.cases ? s.passed / s.cases : 0 };
        }
        const s = p.summary as z.infer<typeof SUMMARIES.ask>;
        return { suite: "ask", at: p.at, version: p.version, score: s.answerable.total ? s.answerable.pass / s.answerable.total : 0 };
      })
      .filter(Boolean)
      .reverse(),
  };
}
