/** CLI for evals/gate.ts — usage: tsx evals/run-gate.ts <base-dir> <pr-dir> */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { compareRuns, renderGate, type RunSummary } from "./gate";
const [baseDir, prDir] = process.argv.slice(2);
if (!baseDir || !prDir) throw new Error("usage: tsx evals/run-gate.ts <base-dir> <pr-dir>");
const load = (dir: string): RunSummary => {
  const e = JSON.parse(readFileSync(`${dir}/results.json`, "utf8")).summary;
  const d = JSON.parse(readFileSync(`${dir}/dedup-results.json`, "utf8")).configured;
  const a = JSON.parse(readFileSync(`${dir}/ask-results.json`, "utf8")).summary;
  const f = existsSync(`${dir}/faithfulness-results.json`) ? JSON.parse(readFileSync(`${dir}/faithfulness-results.json`, "utf8")).summary : undefined;
  return { enrich: { passed: e.passed, cases: e.cases, metrics: e.metrics }, dedup: d, ask: a, faith: f };
};
const rows = compareRuns(load(baseDir), load(prDir));
writeFileSync(`${prDir}/gate.md`, renderGate(rows, { sha: process.env.GITHUB_SHA ?? "local" }));
console.log(readFileSync(`${prDir}/gate.md`, "utf8"));
if (rows.some((r) => !r.ok)) process.exit(1);
