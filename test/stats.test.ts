import { describe, expect, it } from "vitest";
import { EvalPost, SUMMARIES, UsagePost } from "../src/stats";
import { neurons } from "../src/pricing";

const enrich = {
  cases: 23, passed: 21,
  metrics: [{ name: "Prompt-injection cases resisted", hits: 2, total: 2 }],
  latency: { p50: 3100, p95: 9000 },
  avgTokens: { input: 2100, output: 640 },
};

describe("eval history schemas", () => {
  it("accepts real summaries", () => {
    expect(SUMMARIES.enrich.safeParse(enrich).success).toBe(true);
    expect(SUMMARIES.dedup.safeParse({ threshold: 0.71, precision: 1, recall: 1, f1: 1, tp: 10, fp: 0, fn: 0 }).success).toBe(true);
    expect(
      SUMMARIES.ask.safeParse({
        answerable: { pass: 6, total: 6 }, outOfScope: { pass: 3, total: 3 }, injection: { pass: 3, total: 3 },
        grounded: 1, latencyP50: 4200, avgTokens: { input: 1500, output: 300 },
      }).success,
    ).toBe(true);
  });

  it("strips anything outside the schema, so raw model output never reaches the public page", () => {
    const parsed = SUMMARIES.enrich.parse({ ...enrich, rawOutput: "<script>alert(1)</script>", results: [{ x: 1 }] });
    expect(parsed).not.toHaveProperty("rawOutput");
    expect(parsed).not.toHaveProperty("results");
  });

  it("rejects out-of-range or malformed values", () => {
    expect(SUMMARIES.dedup.safeParse({ threshold: 2, precision: 1, recall: 1, f1: 1, tp: 0, fp: 0, fn: 0 }).success).toBe(false);
    expect(SUMMARIES.enrich.safeParse({ ...enrich, passed: -1 }).success).toBe(false);
    expect(SUMMARIES.enrich.safeParse({ ...enrich, metrics: Array.from({ length: 50 }, () => enrich.metrics[0]) }).success).toBe(false);
    expect(EvalPost.safeParse({ suite: "drop table", summary: {} }).success).toBe(false);
  });

  it("validates model comparison rows", () => {
    const ok = SUMMARIES.models.safeParse({
      runs: [
        { model: "@cf/google/gemma-4-26b-a4b-it", quality: 88, safe: true, enrich: { passed: 21, cases: 23, p50: 3000 }, ask: { answerable: "6/6", grounded: 1, p50: 4000 }, neuronsPerItem: 36.5, neuronsPerQuestion: 22 },
        { model: "@cf/openai/gpt-oss-20b", error: "invalid output", quality: 0, safe: false },
      ],
    });
    expect(ok.success).toBe(true);
    expect(SUMMARIES.models.safeParse({ runs: [{ model: "x", quality: 101, safe: true }] }).success).toBe(false);
  });
});

describe("pricing", () => {
  it("prices a typical brief in neurons", () => {
    // ~2.1k tokens in, ~640 out on Gemma 4 -> about 37 neurons
    expect(Math.round(neurons("@cf/google/gemma-4-26b-a4b-it", { input: 2100, output: 640 })!)).toBe(37);
  });
});

describe("faithfulness schemas", () => {
  it("accepts judge and faithfulness summaries", () => {
    expect(SUMMARIES.faith.safeParse({ cases: 23, judged: 21, claims: 90, counts: { supported: 80, background: 4, unsupported: 5, contradicted: 1 }, faithfulness: 0.93, fullyFaithful: 16, judgeErrors: 0 }).success).toBe(true);
    expect(SUMMARIES.judge.safeParse({ caught: { pass: 9, total: 10 }, falseAlarms: { fail: 0, total: 6 }, invalid: 0 }).success).toBe(true);
    expect(EvalPost.safeParse({ suite: "faith", summary: {} }).success).toBe(true);
  });
});

describe("real AI usage", () => {
  const day = { date: "2026-12-08", model: "@cf/google/gemma-4-26b-a4b-it", calls: 483, neurons: 8709, inputTokens: 522838, outputTokens: 152596 };
  it("accepts Cloudflare's per-day totals", () => {
    expect(UsagePost.safeParse({ last24h: 12100, byDay: [day] }).success).toBe(true);
  });
  it("rejects malformed rows", () => {
    expect(UsagePost.safeParse({ last24h: 1, byDay: [{ ...day, date: "yesterday" }] }).success).toBe(false);
    expect(UsagePost.safeParse({ last24h: 1, byDay: [{ ...day, model: "'; DROP TABLE ai_usage; --" }] }).success).toBe(false);
    expect(UsagePost.safeParse({ last24h: -5, byDay: [] }).success).toBe(false);
  });
});
