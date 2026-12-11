/**
 * Judge calibration: runs the faithfulness judge on briefs with known, planted errors.
 *   DEVPULSE_URL=... ADMIN_TOKEN=... npm run eval:judge   -> evals/judge-report.md, judge-results.json
 * Optional: EVAL_JUDGE_MODEL to calibrate another judge model.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { renderCalibration, scoreCalibration, summarizeCalibration, type CalibrationResult, type JudgeCase } from "./judge-score";
import { DEFAULT_JUDGE_MODEL } from "../src/judge-version";
import { callJudge } from "./judge-client";

const BASE = (process.env.DEVPULSE_URL ?? "http://localhost:8787").replace(/\/$/, "");
const TOKEN = process.env.ADMIN_TOKEN;
if (!TOKEN) throw new Error("Set ADMIN_TOKEN");
const OUT = process.env.EVAL_OUT ? `${process.env.EVAL_OUT.replace(/\/$/, "")}/` : new URL("./", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const MODEL = process.env.EVAL_JUDGE_MODEL || undefined;

const cases: JudgeCase[] = readFileSync(new URL("./judge.jsonl", import.meta.url), "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));

const results: CalibrationResult[] = new Array(cases.length);
let next = 0;
let model = MODEL ?? DEFAULT_JUDGE_MODEL;
await Promise.all(Array.from({ length: 2 }, async () => {
  while (next < cases.length) {
    const i = next++;
    const c = cases[i]!;
    const o = await callJudge(BASE, TOKEN, { source: c.source, brief: c.brief, model: MODEL });
    if (o.model) model = o.model;
    results[i] = scoreCalibration(c, o);
    process.stdout.write(results[i]!.pass ? "." : "x");
  }
}));

const summary = summarizeCalibration(results);
const report = renderCalibration(summary, results, { date: new Date().toISOString().slice(0, 10), model });
writeFileSync(`${OUT}judge-report.md`, report);
writeFileSync(`${OUT}judge-results.json`, JSON.stringify({ date: new Date().toISOString(), model, summary, results }, null, 2) + "\n");
console.log(`\n\n${report}`);
