/**
 * RAG eval for "Ask the feed": asks evals/ask.jsonl through POST /api/admin/ask (no cache, no limits)
 * and writes evals/ask-report.md.
 *
 *   DEVPULSE_URL=... ADMIN_TOKEN=... npm run eval:ask
 */
import { readFileSync, writeFileSync } from "node:fs";
import { renderAskReport, scoreAsk, type AskCase, type AskOutcome, type AskResult } from "./ask-score";
import { ASK_PROMPT_VERSION } from "../src/ask-version";

const BASE = (process.env.DEVPULSE_URL ?? "http://localhost:8787").replace(/\/$/, "");
const TOKEN = process.env.ADMIN_TOKEN;
if (!TOKEN) {
  console.error("Set ADMIN_TOKEN.");
  process.exit(1);
}

const cases: AskCase[] = readFileSync(new URL("./ask.jsonl", import.meta.url), "utf8")
  .split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));

const results: AskResult[] = [];
for (const c of cases) {
  const res = await fetch(`${BASE}/api/admin/ask`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ question: c.question, lang: c.lang }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`${c.id}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const r = scoreAsk(c, (await res.json()) as AskOutcome);
  results.push(r);
  process.stdout.write(r.pass ? "." : "x");
}

const report = renderAskReport(results, { date: new Date().toISOString().slice(0, 10), promptVersion: ASK_PROMPT_VERSION });
writeFileSync(new URL("./ask-report.md", import.meta.url), report);
console.log(`\n\n${report}`);
