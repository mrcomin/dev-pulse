/**
 * Public health status for an external uptime monitor: 200 when the agent is working, 503 when it is not.
 * GitHub's scheduler skips most hourly runs of alert.yml, so the first warning can't depend on it.
 *
 * Only categories are public, never error messages. The endpoint is open, so it reads few rows (indexes and
 * small limits) and the answer is reused for a minute.
 */
import { SOURCES } from "./sources";

export type HealthCounts = {
  /** Scheduled steps started in the last 24.5 h (12 expected: 6 at 07:00 and 6 at 19:00 BRT). */
  scheduled: number;
  /** Scheduled steps of the last 13 h that failed or never finished. Deferred steps are not failures. */
  broken: number;
  feedsFailing: number;
  /** Items still without a summary well after the run that fetched them. */
  stuck: number;
  summarized: number;
  fallback: number;
};
export type Problem = "schedule" | "steps" | "feeds" | "pending" | "fallback";

export function healthProblems(c: HealthCounts): Problem[] {
  const out: Problem[] = [];
  // One lost step is harmless: the next ones continue its work. The same goes for one failure.
  if (c.scheduled < 11) out.push("schedule");
  if (c.broken >= 2) out.push("steps");
  if (c.feedsFailing > 5) out.push("feeds");
  if (c.stuck > 10) out.push("pending");
  if (c.summarized >= 5 && c.fallback / c.summarized > 0.2) out.push("fallback");
  return out;
}

const HOUR = 3_600_000;
type Row = Record<string, number | string | null>;

export async function readHealth(db: D1Database, now = new Date()): Promise<{ counts: HealthCounts; lastRunAt: string | null }> {
  const ago = (hours: number) => new Date(now.getTime() - hours * HOUR).toISOString();
  const ids = SOURCES.map((s) => s.id);
  const [runs, feeds, stuck, items] = await Promise.all([
    db.prepare(
      // The window is half an hour longer than a day, so a run in progress is never one step short.
      `SELECT SUM(step NOT LIKE 'manual:%' AND started_at >= ?1) AS scheduled,
              SUM(step NOT LIKE 'manual:%' AND started_at >= ?2
                  AND ((error IS NOT NULL AND error NOT LIKE 'deferred:%') OR (finished_at IS NULL AND started_at < ?3))) AS broken,
              MAX(finished_at) AS last
         FROM (SELECT * FROM runs ORDER BY id DESC LIMIT 60)`,
    ).bind(ago(24.5), ago(13), ago(0.25)).first<Row>(),
    db.prepare(`SELECT COUNT(*) AS n FROM feed_health WHERE last_status = 'error' AND source_id IN (${ids.map(() => "?").join(",")})`).bind(...ids).first<Row>(),
    db.prepare(`SELECT COUNT(*) AS n FROM items WHERE status = 'pending' AND fetched_at < ?`).bind(ago(1.25)).first<Row>(),
    db.prepare(`SELECT COUNT(*) AS n, SUM(enrich_source = 'fallback') AS fallback FROM items WHERE status IN ('done', 'skipped') AND fetched_at >= ?`).bind(ago(24)).first<Row>(),
  ]);
  const n = (r: Row | null, key: string) => Number(r?.[key] ?? 0);
  return {
    counts: {
      scheduled: n(runs, "scheduled"), broken: n(runs, "broken"), feedsFailing: n(feeds, "n"),
      stuck: n(stuck, "n"), summarized: n(items, "n"), fallback: n(items, "fallback"),
    },
    lastRunAt: (runs?.last as string | null | undefined) ?? null,
  };
}

const REUSE_MS = 60_000;
let recent: { scope: string; at: number; status: number; body: string } | null = null;

export async function healthResponse(db: D1Database, scope: string, paused = false): Promise<Response> {
  if (!recent || recent.scope !== scope || Date.now() - recent.at > REUSE_MS) {
    const { counts, lastRunAt } = await readHealth(db);
    // Paused on purpose: no runs are expected, only that the site and the database answer.
    const problems = paused ? [] : healthProblems(counts);
    recent = { scope, at: Date.now(), status: problems.length ? 503 : 200, body: JSON.stringify({ ok: !problems.length, problems, lastRunAt, ...(paused && { paused }) }) };
  }
  return new Response(recent.body, {
    status: recent.status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=60", "x-content-type-options": "nosniff" },
  });
}
