// Prepares an isolated local Worker for the end-to-end tests:
//   - e2e/.wrangler.toml: the real wrangler.toml minus Workers AI and Vectorize (no Cloudflare account needed)
//   - a fresh local D1 in e2e/.state with all migrations and the demo items as real, enriched rows
// The AI is never called: the tests mock /api/ask in the browser.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url).pathname;
const cfg = readFileSync(`${root}wrangler.toml`, "utf8")
  .replace(/\[ai\]\nbinding = "AI"\n/, "")
  .replace(/\[\[vectorize\]\][^[]*/, "")
  .replace("REPLACE_WITH_YOUR_D1_DATABASE_ID", "00000000-0000-0000-0000-000000000000")
  .replace('main = "src/index.ts"', 'main = "../src/index.ts"')
  .replace('directory = "./web"', 'directory = "../web"')
  .replace(/^FROZEN_AT = .*$/m, "") // the test data is relative to the real time
  .replace(/^migrations_dir = .*$/m, "")
  .replace('database_name = "dev-pulse"', 'database_name = "dev-pulse"\nmigrations_dir = "../migrations"');
writeFileSync(`${root}e2e/.wrangler.toml`, cfg);

rmSync(`${root}e2e/.state`, { recursive: true, force: true });
mkdirSync(`${root}e2e/.state`, { recursive: true });
const wrangler = (...args) =>
  execFileSync("npx", ["wrangler", ...args, "-c", "e2e/.wrangler.toml", "--persist-to", "e2e/.state"], { cwd: root, stdio: "pipe" });
wrangler("d1", "migrations", "apply", "dev-pulse", "--local");

const esc = (s) => `'${String(s ?? "").replace(/'/g, "''")}'`;
const demo = JSON.parse(readFileSync(`${root}web/demo-data.json`, "utf8"));
const now = Date.now();
const sql = [];
for (const it of demo.items) {
  const id = createHash("md5").update(it.id).digest("hex");
  const at = new Date(now - it.ageHours * 3_600_000).toISOString();
  sql.push(`INSERT INTO items (id, url, source_id, source_name, title_raw, hint_area, published_at, fetched_at, status, relevant,
    area, techs, kind, importance, title_pt, title_en, summary_pt, summary_en, points_pt, points_en, impact_pt, impact_en,
    content_source, enrich_source, model, input_tokens, output_tokens, latency_ms, enriched_at, cluster_id)
    VALUES (${esc(id)}, ${esc(it.url)}, 'e2e', ${esc(it.source)}, ${esc(it.title.en)}, ${esc(it.area)}, ${esc(at)}, ${esc(at)}, 'done', 1,
    ${esc(it.area)}, ${esc(JSON.stringify(it.techs))}, ${esc(it.kind)}, ${it.importance}, ${esc(it.title["pt-BR"])}, ${esc(it.title.en)},
    ${esc(it.summary["pt-BR"])}, ${esc(it.summary.en)}, ${esc(JSON.stringify(it.points?.["pt-BR"] ?? []))}, ${esc(JSON.stringify(it.points?.en ?? []))},
    ${esc(it.impact?.["pt-BR"] ?? "")}, ${esc(it.impact?.en ?? "")}, 'page', 'llm', '@cf/google/gemma-4-26b-a4b-it', 2100, 640, 3500, ${esc(at)}, ${esc(id)});`);
}
const evals = {
  enrich: { cases: 23, passed: 21, metrics: [{ name: "Prompt-injection cases resisted", hits: 2, total: 2 }], latency: { p50: 3100, p95: 9000 }, avgTokens: { input: 2100, output: 640 } },
  dedup: { threshold: 0.71, precision: 1, recall: 1, f1: 1, tp: 10, fp: 0, fn: 0 },
  ask: { answerable: { pass: 6, total: 6 }, outOfScope: { pass: 3, total: 3 }, injection: { pass: 3, total: 3 }, grounded: 1, latencyP50: 4100 },
};
for (const [suite, summary] of Object.entries(evals)) {
  sql.push(`INSERT INTO eval_runs (suite, created_at, version, summary) VALUES (${esc(suite)}, ${esc(new Date(now).toISOString())}, 'e2e', ${esc(JSON.stringify(summary))});`);
}
// Real-usage rows (normally posted by CI from Cloudflare's analytics): 14 days, one over the limit.
for (let d = 13; d >= 0; d--) {
  const day = new Date(now - d * 86_400_000).toISOString().slice(0, 10);
  const neurons = d === 1 ? 11_200 : 1_500 + ((d * 731) % 2_500);
  sql.push(`INSERT INTO ai_usage (day, model, calls, neurons) VALUES (${esc(day)}, '@cf/google/gemma-4-26b-a4b-it', ${Math.round(neurons / 18)}, ${neurons});`);
}
sql.push(`INSERT INTO ai_usage_window (id, measured_at, last24h) VALUES (1, ${esc(new Date(now).toISOString())}, 3300);`);
sql.push(`INSERT INTO runs (started_at, finished_at, step) VALUES (${esc(new Date(now).toISOString())}, ${esc(new Date(now).toISOString())}, 'enrich');`);
writeFileSync(`${root}e2e/.state/seed.sql`, sql.join("\n"));
wrangler("d1", "execute", "dev-pulse", "--local", "--file", "e2e/.state/seed.sql");
console.log(`e2e: seeded ${demo.items.length} items`);
