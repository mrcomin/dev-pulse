/**
 * RAG eval for "Ask the feed": asks evals/ask.jsonl through POST /api/admin/ask (no cache, no limits)
 * and writes evals/ask-report.md.
 *
 *   DEVPULSE_URL=... ADMIN_TOKEN=... npm run eval:ask
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { renderAskReport, scoreAsk, summarizeAsk, type AskCase, type AskOutcome, type AskResult } from "./ask-score";
import { ASK_PROMPT_VERSION } from "../src/ask-version";

const BASE = (process.env.DEVPULSE_URL ?? "http://localhost:8787").replace(/\/$/, "");
const TOKEN = process.env.ADMIN_TOKEN;
if (!TOKEN) {
  console.error("Set ADMIN_TOKEN.");
  process.exit(1);
}

/** Where to write outputs (default: next to this script). Used by CI to keep runs apart. */
const OUT = process.env.EVAL_OUT ? `${process.env.EVAL_OUT.replace(/\/$/, "")}/` : new URL("./", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
/** Optional: evaluate one specific model instead of the configured chain. */
const MODEL = process.env.EVAL_MODEL || undefined;

const cases: AskCase[] = readFileSync(new URL("./ask.jsonl", import.meta.url), "utf8")
  .split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));

const results: AskResult[] = [];
for (const c of cases) {
  const res = await fetch(`${BASE}/api/admin/ask`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ question: c.question, lang: c.lang, model: MODEL }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`${c.id}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const r = scoreAsk(c, (await res.json()) as AskOutcome);
  results.push(r);
  process.stdout.write(r.pass ? "." : "x");
}

const report = renderAskReport(results, { date: new Date().toISOString().slice(0, 10), promptVersion: ASK_PROMPT_VERSION });
writeFileSync(`${OUT}ask-report.md`, report);
writeFileSync(`${OUT}ask-results.json`, JSON.stringify({ version: ASK_PROMPT_VERSION, summary: summarizeAsk(results), results }, null, 2) + "\n");
console.log(`\n\n${report}`);
