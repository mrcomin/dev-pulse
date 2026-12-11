/**
 * Faithfulness of DevPulse's briefs: judges the briefs written by the last enrichment eval run
 * (EVAL_OUT/results.json, produced by `npm run eval`), so no extra enrichment calls are made.
 *   DEVPULSE_URL=... ADMIN_TOKEN=... npm run eval:faith   -> faithfulness-report.md, faithfulness-results.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { renderFaithfulness, summarizeFaithfulness, type FaithfulnessCase } from "./judge-score";
import { callJudge } from "./judge-client";
import { DEFAULT_JUDGE_MODEL, JUDGE_VERSION } from "../src/judge-version";

const BASE = (process.env.DEVPULSE_URL ?? "http://localhost:8787").replace(/\/$/, "");
const TOKEN = process.env.ADMIN_TOKEN;
if (!TOKEN) throw new Error("Set ADMIN_TOKEN");
const OUT = process.env.EVAL_OUT ? `${process.env.EVAL_OUT.replace(/\/$/, "")}/` : new URL("./", import.meta.url).pathname;

const run = JSON.parse(readFileSync(`${OUT}results.json`, "utf8"));
const briefs: { id: string; title: string; snippet: string; summary: string; points: string[]; fallback: boolean }[] = run.briefs ?? [];
if (!briefs.length) throw new Error("results.json has no briefs: run `npm run eval` first");

// Heuristic fallbacks copy the source text, so they are trivially faithful: judge only AI briefs.
const toJudge = briefs.filter((b) => !b.fallback && b.summary);
const results: (FaithfulnessCase & { title: string })[] = new Array(toJudge.length);
let next = 0;
let judge = DEFAULT_JUDGE_MODEL;
await Promise.all(Array.from({ length: 2 }, async () => {
  while (next < toJudge.length) {
    const i = next++;
    const b = toJudge[i]!;
    try {
      const o = await callJudge(BASE, TOKEN, { source: { title: b.title, text: b.snippet }, brief: { summary: b.summary, points: b.points } });
      if (o.model) judge = o.model;
      results[i] = { id: b.id, title: b.title, claims: o.claims, counts: o.counts, error: o.error };
    } catch (e) {
      results[i] = { id: b.id, title: b.title, claims: [], counts: { supported: 0, background: 0, unsupported: 0, contradicted: 0 }, error: String(e) };
    }
    process.stdout.write(results[i]!.error ? "!" : results[i]!.counts.unsupported + results[i]!.counts.contradicted ? "x" : ".");
  }
}));

const summary = summarizeFaithfulness(results);
const errors = [...new Set(results.filter((r) => r.error).map((r) => r.error!.slice(0, 200)))];
if (errors.length) console.log(`\nJudge errors (${summary.judgeErrors}):\n${errors.slice(0, 5).map((e) => `- ${e}`).join("\n")}`);
const report = renderFaithfulness(summary, results, { date: new Date().toISOString().slice(0, 10), judge, writer: run.model ?? "unknown" });
writeFileSync(`${OUT}faithfulness-report.md`, report);
writeFileSync(`${OUT}faithfulness-results.json`, JSON.stringify({ date: new Date().toISOString(), judge, judgeVersion: JUDGE_VERSION, writer: run.model, summary, results }, null, 2) + "\n");
console.log(`\n\n${report}`);
// A run where the judge could not judge most briefs says nothing about faithfulness.
if (summary.judged < Math.ceil(summary.cases / 2)) {
  console.error(`Only ${summary.judged}/${summary.cases} briefs were judged.`);
  process.exitCode = 1;
}
