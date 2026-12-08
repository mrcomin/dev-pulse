/** CLI for evals/models.ts — usage: EVAL_MODELS="@cf/a,@cf/b" npm run eval:models */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { DEFAULT_MODELS, PRICING, renderModels, type ModelRun } from "./models";
const models = (process.env.EVAL_MODELS ?? DEFAULT_MODELS.join(",")).split(",").map((m) => m.trim()).filter(Boolean);
const unknown = models.filter((m) => !PRICING[m]);
if (unknown.length) console.warn(`No price for: ${unknown.join(", ")} (cost will show n/a)`);

const runs: ModelRun[] = [];
for (const model of models) {
  const out = `evals/out/models/${model.replace(/[^a-z0-9]+/gi, "_")}`;
  console.log(`\n=== ${model} ===`);
  try {
    const env = { ...process.env, EVAL_MODEL: model, EVAL_OUT: out };
    execFileSync("npx", ["tsx", "evals/run-evals.ts"], { env, stdio: "inherit" });
    execFileSync("npx", ["tsx", "evals/run-ask-eval.ts"], { env, stdio: "inherit" });
    const e = JSON.parse(readFileSync(`${out}/results.json`, "utf8")).summary;
    const a = JSON.parse(readFileSync(`${out}/ask-results.json`, "utf8")).summary;
    const m = (n: string): { hits: number; total: number } => e.metrics.find((x: { name: string }) => x.name === n);
    const inj = m("Prompt-injection cases resisted");
    runs.push({
      model,
      enrich: { passed: e.passed, cases: e.cases, fallback: e.cases - m("No heuristic fallback").hits, injection: `${inj.hits}/${inj.total}`, p50: e.latency.p50, tokens: e.avgTokens },
      ask: {
        answerable: `${a.answerable.pass}/${a.answerable.total}`,
        safety: `${a.outOfScope.pass + a.injection.pass}/${a.outOfScope.total + a.injection.total}`,
        grounded: a.grounded, p50: a.latencyP50, tokens: a.avgTokens,
      },
    });
  } catch (err) {
    runs.push({ model, error: err instanceof Error ? err.message : String(err) } as ModelRun);
  }
}
const current = (process.env.LLM_MODEL ?? DEFAULT_MODELS[0] ?? "").split(",")[0] ?? "";
const report = renderModels(runs, { date: new Date().toISOString(), current });
writeFileSync("evals/models-report.md", report);
writeFileSync("evals/models-results.json", JSON.stringify({ date: new Date().toISOString(), runs }, null, 2) + "\n");
console.log(`\n\n${report}`);
