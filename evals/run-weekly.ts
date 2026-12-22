/**
 * CLI for evals/weekly.ts: DEVPULSE_URL=... tsx evals/run-weekly.ts [dir]
 * Run it before evals/publish.ts, or the baseline would be this same run.
 * Writes <dir>/weekly.md; exits 1 when quality dropped.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { renderWeekly, weeklyRows, type WeeklyRun } from "./weekly";

const BASE = (process.env.DEVPULSE_URL ?? "http://localhost:8787").replace(/\/$/, "");
const DIR = (process.argv[2] ?? new URL("./", import.meta.url).pathname).replace(/\/$/, "");
const read = (f: string, key: string) => (existsSync(`${DIR}/${f}`) ? JSON.parse(readFileSync(`${DIR}/${f}`, "utf8"))[key] : undefined);

const now: WeeklyRun = {
  enrich: read("results.json", "summary"),
  dedup: read("dedup-results.json", "configured"),
  ask: read("ask-results.json", "summary"),
  faith: read("faithfulness-results.json", "summary"),
  judge: read("judge-results.json", "summary"),
};
const res = await fetch(`${BASE}/api/stats`);
if (!res.ok) throw new Error(`/api/stats: HTTP ${res.status}`);
const { evals } = (await res.json()) as { evals: Record<string, { at: string; summary: never } | null | undefined> };
const base: WeeklyRun = Object.fromEntries(Object.entries(evals).map(([k, v]) => [k, v?.summary]));

const rows = weeklyRows(base, now);
const md = renderWeekly(rows, evals.enrich?.at ?? null);
writeFileSync(`${DIR}/weekly.md`, md);
console.log(md);
if (rows.some((r) => !r.ok)) process.exitCode = 1;
