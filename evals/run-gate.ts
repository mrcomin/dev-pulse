/** CLI for evals/gate.ts — usage: tsx evals/run-gate.ts <base-dir> <pr-dir> */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { compareRuns, renderGate, type RunSummary } from "./gate";
const [baseDir, prDir] = process.argv.slice(2);
if (!baseDir || !prDir) throw new Error("usage: tsx evals/run-gate.ts <base-dir> <pr-dir>");
// Enrichment is compared on the cases both sides evaluated: a PR may add cases that production
// cannot run yet (new techs). Those new cases are reported, not compared.
const caseIds = (dir: string) =>
  new Map<string, boolean>((JSON.parse(readFileSync(`${dir}/results.json`, "utf8")).results as { id: string; pass: boolean }[]).map((r) => [r.id, r.pass]));
const baseCases = caseIds(baseDir);
const prCases = caseIds(prDir);
const common = [...baseCases.keys()].filter((id) => prCases.has(id));
const newCases = [...prCases.keys()].filter((id) => !baseCases.has(id));

const load = (dir: string, cases: Map<string, boolean>): RunSummary => {
  const e = JSON.parse(readFileSync(`${dir}/results.json`, "utf8")).summary;
  const d = JSON.parse(readFileSync(`${dir}/dedup-results.json`, "utf8")).configured;
  const a = JSON.parse(readFileSync(`${dir}/ask-results.json`, "utf8")).summary;
  const f = existsSync(`${dir}/faithfulness-results.json`) ? JSON.parse(readFileSync(`${dir}/faithfulness-results.json`, "utf8")).summary : undefined;
  return { enrich: { passed: common.filter((id) => cases.get(id)).length, cases: common.length, metrics: e.metrics }, dedup: d, ask: a, faith: f };
};
const rows = compareRuns(load(baseDir, baseCases), load(prDir, prCases));
if (newCases.length) {
  const ok = newCases.filter((id) => prCases.get(id)).length;
  rows.push({ check: `Enrichment: new cases (${newCases.join(", ")})`, base: "n/a", pr: `${ok}/${newCases.length}`, rule: "reported only", ok: true });
}
writeFileSync(`${prDir}/gate.md`, renderGate(rows, { sha: process.env.GITHUB_SHA ?? "local" }));
console.log(readFileSync(`${prDir}/gate.md`, "utf8"));
if (rows.some((r) => !r.ok)) process.exit(1);
