/**
 * Judge noise: the same briefs judged twice. The difference between the two runs is the noise
 * floor of the faithfulness metric: a gate tolerance below it blocks PRs that change nothing
 * (it happened on PR #38: 96% vs 91% with the same writer on both sides).
 *
 *   tsx evals/judge-noise.ts <run-a-dir> <run-b-dir>   (each holds faithfulness-results.json)
 */
import { readFileSync, writeFileSync } from "node:fs";

interface Case { id: string; counts: { unsupported: number; contradicted: number; supported: number; background: number }; error?: string }
const load = (dir: string) => JSON.parse(readFileSync(`${dir}/faithfulness-results.json`, "utf8")) as { summary: { faithfulness: number; claims: number }; results: Case[] };

const [a, b] = process.argv.slice(2).map(load);
if (!a || !b) throw new Error("usage: tsx evals/judge-noise.ts <run-a-dir> <run-b-dir>");
const flagged = (c: Case) => c.counts.unsupported + c.counts.contradicted > 0;
const byId = new Map(b.results.map((c) => [c.id, c]));
let agree = 0;
let both = 0;
for (const c of a.results) {
  const d = byId.get(c.id);
  if (!d || c.error || d.error) continue;
  both++;
  if (flagged(c) === flagged(d)) agree++;
}
const delta = Math.abs(a.summary.faithfulness - b.summary.faithfulness);
const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
const report = `### Judge noise (same briefs, judged twice)

| Run | Faithfulness | Claims |
|---|---|---|
| 1 | ${pct(a.summary.faithfulness)} | ${a.summary.claims} |
| 2 | ${pct(b.summary.faithfulness)} | ${b.summary.claims} |

**Difference: ${pct(delta)}** · the judge agreed on whether a brief had a flagged claim in **${agree}/${both}** briefs.
A gate tolerance on faithfulness should sit above this difference (measured over a few runs), or the gate blocks changes that did nothing.
`;
writeFileSync(`${process.argv[2]}/judge-noise.md`, report);
writeFileSync(`${process.argv[2]}/judge-noise.json`, JSON.stringify({ a: a.summary.faithfulness, b: b.summary.faithfulness, delta, agree, both }) + "\n");
console.log(report);
