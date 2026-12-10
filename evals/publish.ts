/**
 * Records production eval results in DevPulse's eval history (shown on the /quality page).
 * Only summaries are sent; the server validates each one against a strict schema.
 *
 *   DEVPULSE_URL=... ADMIN_TOKEN=... tsx evals/publish.ts [dir]   (default: evals/)
 *
 * Posts whatever result files exist in <dir>: results.json, dedup-results.json,
 * ask-results.json, faithfulness-results.json, judge-results.json, models-results.json.
 */
import { existsSync, readFileSync } from "node:fs";
import { costPerUse, isSafe, quality, type ModelRun } from "./models";

const BASE = (process.env.DEVPULSE_URL ?? "http://localhost:8787").replace(/\/$/, "");
const TOKEN = process.env.ADMIN_TOKEN;
if (!TOKEN) throw new Error("ADMIN_TOKEN is required");
const DIR = (process.argv[2] ?? new URL("./", import.meta.url).pathname).replace(/\/$/, "");

const read = (f: string) => (existsSync(`${DIR}/${f}`) ? JSON.parse(readFileSync(`${DIR}/${f}`, "utf8")) : null);

async function post(suite: string, summary: unknown, extra: { model?: string; version?: string } = {}) {
  const res = await fetch(`${BASE}/api/admin/evals`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ suite, summary, ...extra }),
  });
  const body = await res.text();
  console.log(`${suite}: ${res.status} ${body.slice(0, 120)}`);
  if (!res.ok) process.exitCode = 1;
}

const enrich = read("results.json");
if (enrich) {
  const { cases, passed, metrics, latency, avgTokens } = enrich.summary;
  await post("enrich", { cases, passed, metrics, latency, avgTokens }, { model: enrich.model ?? undefined, version: enrich.promptVersion });
}

const dedup = read("dedup-results.json");
if (dedup) {
  const { threshold, precision, recall, f1, tp, fp, fn } = dedup.configured;
  await post("dedup", { threshold, precision, recall, f1, tp, fp, fn }, { model: dedup.model ?? undefined });
}

const ask = read("ask-results.json");
if (ask) await post("ask", ask.summary, { version: ask.version ?? undefined });

const faith = read("faithfulness-results.json");
if (faith) await post("faith", faith.summary, { model: faith.judge ?? undefined, version: faith.judgeVersion });

const judge = read("judge-results.json");
if (judge) await post("judge", judge.summary, { model: judge.model ?? undefined });

const models = read("models-results.json");
if (models) {
  const runs = (models.runs as ModelRun[]).map((r) => {
    if (r.error) return { model: r.model, error: r.error.slice(0, 200), quality: 0, safe: false };
    const c = costPerUse(r);
    return {
      model: r.model,
      quality: quality(r),
      safe: isSafe(r),
      enrich: { passed: r.enrich.passed, cases: r.enrich.cases, p50: r.enrich.p50 },
      ask: { answerable: r.ask.answerable, grounded: r.ask.grounded, p50: r.ask.p50 },
      neuronsPerItem: c ? Math.round(c.enrich * 10) / 10 : null,
      neuronsPerQuestion: c ? Math.round(c.ask * 10) / 10 : null,
    };
  });
  await post("models", { runs });
}
