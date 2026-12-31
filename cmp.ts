import { readFileSync, writeFileSync } from "node:fs";
import { SOURCES } from "./src/sources";
import * as neu from "./src/feeds";
const P = process.env.OLD ? "old" : "new";
const parse = (neu as any).parseFeed;
async function main() {
  const dir = "/tmp/f"; const out: Record<string, string> = {};
  for (const s of SOURCES as any[]) {
    const f = `${dir}/${s.id}`;
    if (P === "new") {
      try { const r = await fetch(s.url ?? s.feed, { headers: { "user-agent": "DevPulse/1.0" }, signal: AbortSignal.timeout(20000) }); if (!r.ok) console.log("RES http", s.id, r.status); writeFileSync(f, r.ok ? await r.text() : ""); }
      catch (e) { console.log("RES fetch", s.id, String(e)); writeFileSync(f, ""); }
    }
    const x = readFileSync(f, "utf8"); if (!x) continue;
    try { out[s.id] = JSON.stringify(parse(x)); } catch (e) { out[s.id] = "ERR " + e; console.log("RES parse", P, s.id, String(e)); }
  }
  writeFileSync(`/tmp/${P}.json`, JSON.stringify(out));
  if (P === "old") { const n = JSON.parse(readFileSync("/tmp/new.json", "utf8")); const k = Object.keys(n); console.log("RES compared", k.length, "different", k.filter((i) => n[i] !== out[i]).join(",") || "none", "snippet chars", k.reduce((a, i) => a + (n[i].startsWith("ERR") ? 0 : JSON.parse(n[i]).reduce((b: number, e: any) => b + e.snippet.length, 0)), 0), "entries", k.reduce((a, i) => a + (n[i].startsWith("ERR") ? 0 : JSON.parse(n[i]).length), 0)); }
}
main();
