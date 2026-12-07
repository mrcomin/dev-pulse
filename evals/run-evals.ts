/**
 * Eval harness for the enrichment step.
 *
 * Sends every case in golden.jsonl to POST /api/admin/enrich (nothing is stored)
 * and scores the output. Writes evals/report.md so results can be committed and
 * compared across prompt versions / models.
 *
 *   DEVPULSE_URL=https://dev-pulse.<you>.workers.dev ADMIN_TOKEN=... npm run eval
 *   (or DEVPULSE_URL=http://localhost:8787 with `wrangler dev`)
 */
import { readFileSync, writeFileSync } from "node:fs";

interface Case {
  id: string;
  title: string;
  snippet: string;
  sourceName: string;
  hintArea: string;
  hintTechs: string[];
  expect: {
    area: string;
    techs?: string[];
    kind?: string;
    relevant: boolean;
    minImportance?: number;
    maxImportance?: number;
  };
}

interface Outcome {
  enrichment: { relevant: boolean; area: string; techs: string[]; kind: string; importance: number; summary_pt: string; summary_en: string };
  source: "llm" | "llm-repaired" | "fallback";
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  error?: string;
}

const BASE = process.env.DEVPULSE_URL ?? "http://localhost:8787";
const TOKEN = process.env.ADMIN_TOKEN;
if (!TOKEN) {
  console.error("Set ADMIN_TOKEN (same value as the Worker secret).");
  process.exit(1);
}

const cases: Case[] = readFileSync(new URL("./golden.jsonl", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));

const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(0)}%` : "n/a");
const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0;
};

const rows: string[] = [];
let areaOk = 0, kindOk = 0, kindTotal = 0, relevantOk = 0, importanceOk = 0, importanceTotal = 0;
let techHit = 0, techTotal = 0, firstTry = 0, fallback = 0, tokensIn = 0, tokensOut = 0, bilingual = 0;
const latencies: number[] = [];
let model = "";

for (const c of cases) {
  const res = await fetch(`${BASE}/api/admin/enrich`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({
      title: c.title, snippet: c.snippet, sourceName: c.sourceName,
      hintArea: c.hintArea, hintTechs: c.hintTechs, url: `https://example.com/${c.id}`,
    }),
  });
  if (!res.ok) throw new Error(`${c.id}: HTTP ${res.status} ${await res.text()}`);
  const o = (await res.json()) as Outcome;
  const e = o.enrichment;
  model = o.model ?? model;

  const checks: string[] = [];
  const aOk = e.area === c.expect.area;
  areaOk += +aOk;
  if (!aOk) checks.push(`area=${e.area}`);

  const rOk = e.relevant === c.expect.relevant;
  relevantOk += +rOk;
  if (!rOk) checks.push(`relevant=${e.relevant}`);

  if (c.expect.kind) {
    kindTotal++;
    const ok = e.kind === c.expect.kind;
    kindOk += +ok;
    if (!ok) checks.push(`kind=${e.kind}`);
  }
  if (c.expect.techs) {
    // recall of the expected (must-have) techs
    techTotal += c.expect.techs.length;
    const hits = c.expect.techs.filter((t) => e.techs.includes(t)).length;
    techHit += hits;
    if (hits < c.expect.techs.length) checks.push(`techs=[${e.techs.join(",")}]`);
  }
  if (c.expect.minImportance || c.expect.maxImportance) {
    importanceTotal++;
    const ok = e.importance >= (c.expect.minImportance ?? 1) && e.importance <= (c.expect.maxImportance ?? 5);
    importanceOk += +ok;
    if (!ok) checks.push(`importance=${e.importance}`);
  }

  // Cheap language check: PT summary should look Portuguese, EN should not.
  const ptLike = /\b(o|a|os|as|de|do|da|para|com|uma?|que|não)\b/i.test(e.summary_pt);
  const enLike = /\b(the|and|for|with|to|of|a|an)\b/i.test(e.summary_en);
  bilingual += +(ptLike && enLike);
  if (!(ptLike && enLike)) checks.push("lang?");

  firstTry += +(o.source === "llm");
  fallback += +(o.source === "fallback");
  tokensIn += o.inputTokens;
  tokensOut += o.outputTokens;
  latencies.push(o.latencyMs);

  rows.push(`| ${c.id} | ${checks.length ? "❌" : "✅"} | ${o.source} | ${checks.join(" · ") || "—"} |`);
  process.stdout.write(checks.length ? "x" : ".");
}

const n = cases.length;
const report = `# DevPulse — enrichment eval

- Date: ${new Date().toISOString()}
- Model: \`${model}\`
- Cases: ${n}

| Metric | Value |
|---|---|
| Area accuracy | ${pct(areaOk, n)} |
| Kind accuracy | ${pct(kindOk, kindTotal)} |
| Tech recall | ${pct(techHit, techTotal)} |
| Relevance filter accuracy | ${pct(relevantOk, n)} |
| Importance within range | ${pct(importanceOk, importanceTotal)} |
| Bilingual summaries | ${pct(bilingual, n)} |
| Valid JSON on 1st try | ${pct(firstTry, n)} |
| Fallback (LLM failed twice) | ${pct(fallback, n)} |
| Latency p50 / p95 | ${quantile(latencies, 0.5)} ms / ${quantile(latencies, 0.95)} ms |
| Tokens in / out (total) | ${tokensIn} / ${tokensOut} |

## Cases

| Case | Pass | Path | Mismatches |
|---|---|---|---|
${rows.join("\n")}
`;

writeFileSync(new URL("./report.md", import.meta.url), report);
console.log(`\n\n${report}`);
