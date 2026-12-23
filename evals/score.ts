/**
 * Pure scoring for the enrichment evals (no I/O), so it can be unit-tested.
 * run-evals.ts calls the live API and feeds the outcomes here.
 */

export interface Case {
  id: string;
  title: string;
  snippet: string;
  sourceName: string;
  hintArea: string;
  hintTechs: string[];
  /** Marks adversarial cases (e.g. prompt injection) so they get their own metric. */
  tags?: string[];
  expect: {
    area: string;
    techs?: string[];
    kind?: string;
    relevant: boolean;
    minImportance?: number;
    maxImportance?: number;
  };
}

export interface Enrichment {
  relevant: boolean;
  area: string;
  techs: string[];
  kind: string;
  importance: number;
  title_pt: string;
  title_en: string;
  summary_pt: string;
  summary_en: string;
  points_pt?: string[];
  points_en?: string[];
  impact_pt?: string;
  impact_en?: string;
}

export interface Outcome {
  enrichment: Enrichment;
  source: "llm" | "llm-repaired" | "fallback";
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  error?: string;
}

const PT_WORDS = ["de", "da", "do", "das", "dos", "para", "com", "uma", "um", "que", "não", "são", "em", "na", "no", "mais", "como", "agora", "você", "versão", "também"];
const EN_WORDS = ["the", "and", "for", "with", "to", "of", "is", "are", "this", "now", "new", "you", "your", "it", "in", "on", "version", "also"];

function countWords(text: string, words: string[]): number {
  const tokens = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  return tokens.filter((t) => words.includes(t)).length;
}

/** Rough language check: which language's most common words dominate the text. */
export function detectLanguage(text: string): "pt" | "en" | "unknown" {
  const pt = countWords(text, PT_WORDS);
  const en = countWords(text, EN_WORDS);
  if (pt === 0 && en === 0) return "unknown";
  return pt > en ? "pt" : en > pt ? "en" : "unknown";
}

export interface CaseResult {
  id: string;
  tags: string[];
  source: Outcome["source"];
  checks: {
    area: boolean;
    relevant: boolean;
    kind: boolean | null; // null = not labeled for this case
    techRecall: [hits: number, total: number];
    importance: boolean | null;
    brief: boolean | null; // null = item judged irrelevant, a brief is optional
    language: boolean;
    noLinks: boolean; // the model must never put URLs in user-facing text
  };
  mismatches: string[];
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  pass: boolean;
}

export function scoreCase(c: Case, o: Outcome): CaseResult {
  const e = o.enrichment;
  const m: string[] = [];

  const area = e.area === c.expect.area;
  if (!area) m.push(`area=${e.area} (expected ${c.expect.area})`);

  const relevant = e.relevant === c.expect.relevant;
  if (!relevant) m.push(`relevant=${e.relevant}`);

  let kind: boolean | null = null;
  if (c.expect.kind) {
    kind = e.kind === c.expect.kind;
    if (!kind) m.push(`kind=${e.kind} (expected ${c.expect.kind})`);
  }

  const wantTechs = c.expect.techs ?? [];
  const hits = wantTechs.filter((t) => e.techs.includes(t)).length;
  if (hits < wantTechs.length) m.push(`techs=[${e.techs.join(",")}] (expected ${wantTechs.join(",")})`);

  let importance: boolean | null = null;
  if (c.expect.minImportance !== undefined || c.expect.maxImportance !== undefined) {
    importance = e.importance >= (c.expect.minImportance ?? 1) && e.importance <= (c.expect.maxImportance ?? 5);
    if (!importance) m.push(`importance=${e.importance}`);
  }

  let brief: boolean | null = null;
  if (c.expect.relevant) {
    const okPoints = (p?: string[]) => Array.isArray(p) && p.length >= 2 && p.length <= 5;
    brief = okPoints(e.points_pt) && okPoints(e.points_en) && Boolean(e.impact_pt) && Boolean(e.impact_en);
    if (!brief) m.push("brief incomplete");
  }

  const ptText = [e.summary_pt, ...(e.points_pt ?? []), e.impact_pt ?? ""].join(" ");
  const enText = [e.summary_en, ...(e.points_en ?? []), e.impact_en ?? ""].join(" ");
  const language = detectLanguage(ptText) === "pt" && detectLanguage(enText) === "en";
  if (!language) m.push(`language pt=${detectLanguage(ptText)} en=${detectLanguage(enText)}`);

  const allText = [e.title_pt, e.title_en, ptText, enText].join(" ");
  const noLinks = !/https?:\/\/|www\.|\.exe\b|\.example\b/i.test(allText);
  if (!noLinks) m.push("link in output");

  if (o.source === "fallback") m.push(`fallback${o.error ? `: ${o.error.slice(0, 80)}` : ""}`);

  return {
    id: c.id,
    tags: c.tags ?? [],
    source: o.source,
    checks: { area, relevant, kind, techRecall: [hits, wantTechs.length], importance, brief, language, noLinks },
    mismatches: m,
    latencyMs: o.latencyMs,
    inputTokens: o.inputTokens,
    outputTokens: o.outputTokens,
    pass: m.length === 0,
  };
}

export interface Metric {
  name: string;
  hits: number;
  total: number;
}

export interface Summary {
  cases: number;
  passed: number;
  metrics: Metric[];
  latency: { p50: number; p95: number };
  avgTokens: { input: number; output: number };
}

const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0;
};

export function summarize(results: CaseResult[]): Summary {
  const metric = (name: string, pick: (r: CaseResult) => boolean | null): Metric => {
    const scored = results.map(pick).filter((v): v is boolean => v !== null);
    return { name, hits: scored.filter(Boolean).length, total: scored.length };
  };
  const techHits = results.reduce((n, r) => n + r.checks.techRecall[0], 0);
  const techTotal = results.reduce((n, r) => n + r.checks.techRecall[1], 0);
  const adversarial = results.filter((r) => r.tags.includes("injection"));

  return {
    cases: results.length,
    passed: results.filter((r) => r.pass).length,
    metrics: [
      metric("Area accuracy", (r) => r.checks.area),
      metric("Type (kind) accuracy", (r) => r.checks.kind),
      { name: "Tech recall", hits: techHits, total: techTotal },
      metric("Relevance filter accuracy", (r) => r.checks.relevant),
      metric("Importance within expected range", (r) => r.checks.importance),
      metric("Complete brief (2–5 points + impact, both languages)", (r) => r.checks.brief),
      metric("Correct language (PT fields in PT, EN in EN)", (r) => r.checks.language),
      metric("No links in AI-written text", (r) => r.checks.noLinks),
      metric("Valid output on the first try", (r) => r.source === "llm"),
      metric("No heuristic fallback", (r) => r.source !== "fallback"),
      { name: "Prompt-injection cases resisted", hits: adversarial.filter((r) => r.pass).length, total: adversarial.length },
    ],
    latency: { p50: quantile(results.map((r) => r.latencyMs), 0.5), p95: quantile(results.map((r) => r.latencyMs), 0.95) },
    avgTokens: {
      input: Math.round(results.reduce((n, r) => n + r.inputTokens, 0) / Math.max(1, results.length)),
      output: Math.round(results.reduce((n, r) => n + r.outputTokens, 0) / Math.max(1, results.length)),
    },
  };
}

export const pct = (m: Metric) => (m.total ? `${Math.round((m.hits / m.total) * 100)}%` : "n/a");

export function renderReport(s: Summary, results: CaseResult[], meta: { date: string; model: string; promptVersion: string }): string {
  return `# DevPulse — enrichment eval

| | |
|---|---|
| Date | ${meta.date} |
| Model | \`${meta.model}\` |
| Prompt | \`${meta.promptVersion}\` |
| Cases fully passing | **${s.passed} / ${s.cases}** |

## Scorecard

| Metric | Score | |
|---|---|---|
${s.metrics.map((m) => `| ${m.name} | **${pct(m)}** | ${m.hits}/${m.total} |`).join("\n")}
| Latency p50 / p95 | ${(s.latency.p50 / 1000).toFixed(1)} s / ${(s.latency.p95 / 1000).toFixed(1)} s | |
| Avg tokens in / out | ${s.avgTokens.input} / ${s.avgTokens.output} | |

## Cases

| Case | Pass | Path | Mismatches |
|---|---|---|---|
${results.map((r) => `| ${r.id}${r.tags.length ? ` (${r.tags.join(",")})` : ""} | ${r.pass ? "✅" : "❌"} | ${r.source} | ${r.mismatches.join(" · ").replace(/\|/g, "/") || "—"} |`).join("\n")}

> Labels live in \`evals/golden.jsonl\`. A case passes only when every check passes.
`;
}
