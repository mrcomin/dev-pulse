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
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { renderReport, scoreCase, summarize, type Case, type CaseResult, type Outcome } from "./score";
import { PROMPT_VERSION } from "../src/prompt-version";

const BASE = (process.env.DEVPULSE_URL ?? "http://localhost:8787").replace(/\/$/, "");
const TOKEN = process.env.ADMIN_TOKEN;
const CONCURRENCY = Number(process.env.EVAL_CONCURRENCY ?? 2);
/** Where to write outputs (default: next to this script). Used by CI to keep runs apart. */
const OUT = process.env.EVAL_OUT ? `${process.env.EVAL_OUT.replace(/\/$/, "")}/` : new URL("./", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
/** Optional: evaluate one specific model instead of the configured chain. */
const MODEL = process.env.EVAL_MODEL || undefined;

if (!TOKEN) {
  console.error("Set ADMIN_TOKEN (same value as the Worker secret).");
  process.exit(1);
}

const cases: Case[] = readFileSync(new URL("./golden.jsonl", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));

class UnsupportedCase extends Error {}

async function enrich(c: Case): Promise<Outcome> {
  const body = JSON.stringify({
    title: c.title, snippet: c.snippet, sourceName: c.sourceName,
    hintArea: c.hintArea, hintTechs: c.hintTechs, url: `https://example.com/${c.id}`, model: MODEL,
  });
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${BASE}/api/admin/enrich`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
      body,
      signal: AbortSignal.timeout(150_000),
    });
    if (res.ok) return (await res.json()) as Outcome;
    const text = (await res.text()).slice(0, 300);
    // A case written for a newer taxonomy (a PR that adds techs or areas) is rejected by an older
    // deployment: skip it on that side instead of aborting the whole run.
    if (res.status === 400 && /hint(Techs|Area)/.test(text)) throw new UnsupportedCase(c.id);
    if (attempt >= 2 || res.status < 500) throw new Error(`${c.id}: HTTP ${res.status} ${text.slice(0, 200)}`);
  }
}

// Small worker pool: a few requests at a time, results kept in case order.
const results: CaseResult[] = new Array(cases.length);
/** The English brief of each case, kept for the faithfulness judge (evals/run-faithfulness.ts). */
const briefs: { id: string; title: string; snippet: string; summary: string; points: string[]; fallback: boolean }[] = new Array(cases.length);
let model = "";
let next = 0;
const skipped: string[] = [];
await Promise.all(
  Array.from({ length: Math.max(1, CONCURRENCY) }, async () => {
    while (next < cases.length) {
      const i = next++;
      const c = cases[i]!;
      let o: Outcome;
      try {
        o = await enrich(c);
      } catch (e) {
        if (!(e instanceof UnsupportedCase)) throw e;
        skipped.push(c.id);
        process.stdout.write("s");
        continue;
      }
      if (o.model) model = o.model;
      results[i] = scoreCase(c, o);
      briefs[i] = { id: c.id, title: c.title, snippet: c.snippet, summary: o.enrichment.summary_en, points: o.enrichment.points_en ?? [], fallback: o.source === "fallback" };
      process.stdout.write(results[i]!.pass ? "." : "x");
    }
  }),
);

// Skipped cases leave holes in the case-ordered arrays.
const evaluated = results.filter(Boolean);
const evaluatedBriefs = briefs.filter(Boolean);
if (skipped.length) console.log(`\nSkipped (not supported by this deployment's taxonomy): ${skipped.join(", ")}`);
const summary = summarize(evaluated);
const report = renderReport(summary, evaluated, {
  date: new Date().toISOString().slice(0, 10),
  model: model || "unknown",
  promptVersion: PROMPT_VERSION,
});

writeFileSync(`${OUT}report.md`, report);
writeFileSync(
  `${OUT}results.json`,
  JSON.stringify({ date: new Date().toISOString(), model, promptVersion: PROMPT_VERSION, summary, results: evaluated, briefs: evaluatedBriefs, skipped }, null, 2) + "\n",
);
console.log(`\n\n${report}`);
