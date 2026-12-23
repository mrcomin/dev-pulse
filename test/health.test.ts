import { describe, expect, it } from "vitest";
import { handleApi } from "../src/api";
import { healthProblems, readHealth, type HealthCounts } from "../src/health";
import type { Env } from "../src/pipeline";
import { SOURCES } from "../src/sources";
import { addItem, createD1 } from "./d1";

const NOW = new Date("2026-12-23T13:40:00.000Z");
const good: HealthCounts = { scheduled: 12, broken: 0, feedsFailing: 1, stuck: 0, summarized: 29, fallback: 1 };

/** Steps at 10:00-10:50 and 22:00-22:50 UTC until `now`, except the ones in `skip`. */
function seedRuns(sqlite: ReturnType<typeof createD1>["sqlite"], now: Date, skip: (iso: string) => boolean = () => false) {
  for (let t = Date.UTC(2026, 11, 20); t <= now.getTime(); t += 600_000) {
    const d = new Date(t);
    if (![10, 22].includes(d.getUTCHours()) || skip(d.toISOString())) continue;
    const ended = t + 60_000 <= now.getTime() ? new Date(t + 60_000).toISOString() : null;
    sqlite.prepare("INSERT INTO runs (started_at, finished_at, step) VALUES (?, ?, 'enrich')").run(d.toISOString(), ended);
  }
}
const problemsAt = async (sqliteDb: ReturnType<typeof createD1>, now: Date) => healthProblems((await readHealth(sqliteDb.db, now)).counts);

describe("health status", () => {
  it("names each problem and tolerates one lost or failed step", () => {
    expect(healthProblems(good)).toEqual([]);
    expect(healthProblems({ ...good, scheduled: 11, broken: 1, feedsFailing: 5, stuck: 10 })).toEqual([]);
    expect(healthProblems({ scheduled: 6, broken: 2, feedsFailing: 6, stuck: 11, summarized: 10, fallback: 3 })).toEqual(["schedule", "steps", "feeds", "pending", "fallback"]);
    expect(healthProblems({ ...good, summarized: 4, fallback: 4 })).toEqual([]);
  });

  it("stays healthy at every minute of a normal day, also during the runs", async () => {
    for (let m = 0; m < 24 * 60; m += 5) {
      const now = new Date(Date.UTC(2026, 11, 23) + m * 60_000 + 1000);
      const d1 = createD1();
      seedRuns(d1.sqlite, now);
      expect(await problemsAt(d1, now), now.toISOString()).toEqual([]);
    }
  });

  it("notices a run that didn't happen within the hour", async () => {
    const d1 = createD1();
    seedRuns(d1.sqlite, NOW, (t) => t.startsWith("2026-12-23T10"));
    expect(await problemsAt(d1, new Date("2026-12-23T11:00:00Z"))).toEqual(["schedule"]);
  });

  it("notices broken steps, failing feeds and stuck items, but not what is normal", async () => {
    const d1 = createD1();
    seedRuns(d1.sqlite, NOW);
    const set = (where: string, values: string) => d1.sqlite.prepare(`UPDATE runs SET ${values} WHERE started_at LIKE ?`).run(where);
    set("2026-12-23T10:1%", "error = 'deferred: quota'");
    set("2026-12-23T10:2%", "error = 'deferred: quota'");
    for (let i = 0; i < 12; i++) addItem(d1.sqlite, { id: `new${i}`, fetched_at: "2026-12-23T13:00:00.000Z" });
    expect(await problemsAt(d1, NOW)).toEqual([]);

    set("2026-12-23T10:3%", "error = 'boom'");
    set("2026-12-23T10:4%", "finished_at = NULL");
    for (let i = 0; i < 12; i++) addItem(d1.sqlite, { id: `old${i}`, fetched_at: "2026-12-23T10:00:00.000Z" });
    for (const s of [...SOURCES.slice(0, 6).map((x) => x.id), "removed-source"])
      d1.sqlite.prepare("INSERT INTO feed_health (source_id, last_run_at, last_status) VALUES (?, ?, 'error')").run(s, NOW.toISOString());
    expect(await problemsAt(d1, NOW)).toEqual(["steps", "feeds", "pending"]);
    expect((await readHealth(d1.db, NOW)).counts.feedsFailing).toBe(6);
  });

  it("answers 200 or 503 to GET and HEAD, without details, and reads the database once a minute", async () => {
    const d1 = createD1();
    let reads = 0;
    const db = { prepare: (q: string) => (reads++, d1.db.prepare(q)) } as unknown as D1Database;
    const env = { DB: db } as unknown as Env;
    const call = (method: string, query = "") => handleApi(new Request(`https://health.test/api/health${query}`, { method }), env, {} as ExecutionContext);
    const res = await call("GET");
    expect(res.status).toBe(503); // an empty database: no run ever happened
    expect(await res.json()).toEqual({ ok: false, problems: ["schedule"], lastRunAt: null });
    expect((await call("HEAD", "?x=1")).status).toBe(503);
    expect(reads).toBe(4);

    const fine = createD1();
    seedRuns(fine.sqlite, new Date());
    const start = Date.now();
    for (let i = 0; i < 12; i++) fine.sqlite.prepare("INSERT INTO runs (started_at, finished_at, step) VALUES (?, ?, 'enrich')").run(new Date(start - i * 3_600_000).toISOString(), new Date(start).toISOString());
    expect((await handleApi(new Request("https://fine.test/api/health", { method: "HEAD" }), { DB: fine.db } as unknown as Env, {} as ExecutionContext)).status).toBe(200);
  });
});
