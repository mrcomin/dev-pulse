/**
 * Eval harness for the enrichment step.
 *
 * Sends every case in golden.jsonl to POST /api/admin/enrich (nothing is stored),
 * scores the outputs (evals/score.ts) and writes:
 *   evals/report.md    — human-readable scorecard (committed to the repo)
 *   evals/results.json — raw numbers, for comparing runs
 *
 *   DEVPULSE_URL=https://dev-pulse.<you>.workers.dev ADMIN_TOKEN=... npm run eval
 *   (or DEVPULSE_URL=http://localhost:8787 with `wrangler dev`)
 *
 * In GitHub: Actions → eval → Run workflow.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { renderReport, scoreCase, summarize, type Case, type CaseResult, type Outcome } from "./score";
import { PROMPT_VERSION } from "../src/prompt-version";

const BASE = (process.env.DEVPULSE_URL ?? "http://localhost:8787").replace(/\/$/, "");
const TOKEN = process.env.ADMIN_TOKEN;
const CONCURRENCY = Number(process.env.EVAL_CONCURRENCY ?? 2);
if (!TOKEN) {
  console.error("Set ADMIN_TOKEN (same value as the Worker secret).");
  process.exit(1);
}

const cases: Case[] = readFileSync(new URL("./golden.jsonl", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));

async function enrich(c: Case): Promise<Outcome> {
  const body = JSON.stringify({
    title: c.title, snippet: c.snippet, sourceName: c.sourceName,
    hintArea: c.hintArea, hintTechs: c.hintTechs, url: `https://example.com/${c.id}`,
  });
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${BASE}/api/admin/enrich`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
      body,
      signal: AbortSignal.timeout(150_000),
    });
    if (res.ok) return (await res.json()) as Outcome;
    if (attempt >= 2 || res.status < 500) throw new Error(`${c.id}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
}

// Small worker pool: a few requests at a time, results kept in case order.
const results: CaseResult[] = new Array(cases.length);
let model = "";
let next = 0;
await Promise.all(
  Array.from({ length: Math.max(1, CONCURRENCY) }, async () => {
    while (next < cases.length) {
      const i = next++;
      const c = cases[i]!;
      const o = await enrich(c);
      if (o.model) model = o.model;
      results[i] = scoreCase(c, o);
      process.stdout.write(results[i]!.pass ? "." : "x");
    }
  }),
);

const summary = summarize(results);
const report = renderReport(summary, results, {
  date: new Date().toISOString().slice(0, 10),
  model: model || "unknown",
  promptVersion: PROMPT_VERSION,
});

writeFileSync(new URL("./report.md", import.meta.url), report);
writeFileSync(
  new URL("./results.json", import.meta.url),
  JSON.stringify({ date: new Date().toISOString(), model, promptVersion: PROMPT_VERSION, summary, results }, null, 2) + "\n",
);
console.log(`\n\n${report}`);
