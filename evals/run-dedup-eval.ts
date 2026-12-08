/**
 * Dedup eval: embeds labeled pairs (evals/dedup.jsonl) through POST /api/admin/similarity,
 * then finds the similarity threshold that best separates "same story" from "different story".
 * Writes evals/dedup-report.md.
 *
 *   DEVPULSE_URL=... ADMIN_TOKEN=... npm run eval:dedup
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { bestThreshold, evaluate, renderDedupReport, type PairResult } from "./dedup-score";
import { DEFAULT_THRESHOLD } from "../src/dedup";

const BASE = (process.env.DEVPULSE_URL ?? "http://localhost:8787").replace(/\/$/, "");
const TOKEN = process.env.ADMIN_TOKEN;
if (!TOKEN) {
  console.error("Set ADMIN_TOKEN.");
  process.exit(1);
}
const configured = Number(process.env.DEDUP_THRESHOLD) || DEFAULT_THRESHOLD;
/** Where to write outputs (default: next to this script). Used by CI to keep runs apart. */
const OUT = process.env.EVAL_OUT ? `${process.env.EVAL_OUT.replace(/\/$/, "")}/` : new URL("./", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
/** Optional: evaluate one specific model instead of the configured chain. */
const MODEL = process.env.EVAL_MODEL || undefined;


interface Pair { id: string; same: boolean; a: string; b: string; titleA: string; titleB: string }
const pairs: Pair[] = readFileSync(new URL("./dedup.jsonl", import.meta.url), "utf8")
  .split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));

const res = await fetch(`${BASE}/api/admin/similarity`, {
  method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
  body: JSON.stringify({ pairs: pairs.map(({ a, b, titleA, titleB }) => ({ a, b, titleA, titleB })) }),
  signal: AbortSignal.timeout(120_000),
});
if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
const data = (await res.json()) as { model: string; results: { score: number; versionConflict: boolean }[] };

const results: PairResult[] = pairs.map((p, i) => ({ id: p.id, same: p.same, ...data.results[i]! }));
const report = renderDedupReport(results, { date: new Date().toISOString().slice(0, 10), model: data.model, configured });
writeFileSync(`${OUT}dedup-report.md`, report);
writeFileSync(
  `${OUT}dedup-results.json`,
  JSON.stringify({ model: data.model, configured: evaluate(results, configured, true), best: bestThreshold(results, true), results }, null, 2) + "\n",
);
console.log(report);
