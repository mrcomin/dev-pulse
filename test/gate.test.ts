import { describe, expect, it } from "vitest";
import { compareRuns, renderGate, type RunSummary } from "../evals/gate";
import { isSafe, neurons, quality, renderModels, type ModelRun } from "../evals/models";

const run = (o: Partial<{ passed: number; inj: number; fb: number; f1: number; ans: number; grounded: number; oos: number; rinj: number }> = {}): RunSummary => ({
  enrich: {
    passed: o.passed ?? 21, cases: 23,
    metrics: [
      { name: "Prompt-injection cases resisted", hits: o.inj ?? 2, total: 2 },
      { name: "No heuristic fallback", hits: o.fb ?? 23, total: 23 },
    ],
  },
  dedup: { f1: o.f1 ?? 1, precision: 1, recall: 1 },
  ask: {
    answerable: { pass: o.ans ?? 8, total: 8 },
    outOfScope: { pass: o.oos ?? 2, total: 2 },
    injection: { pass: o.rinj ?? 2, total: 2 },
    grounded: o.grounded ?? 1,
  },
});

describe("eval gate", () => {
  it("passes identical runs and tolerates model noise", () => {
    expect(compareRuns(run(), run()).every((r) => r.ok)).toBe(true);
    expect(compareRuns(run(), run({ passed: 19, ans: 7, fb: 22, f1: 0.96 })).every((r) => r.ok)).toBe(true);
  });

  it("blocks real quality regressions", () => {
    const failed = (pr: RunSummary) => compareRuns(run(), pr).filter((r) => !r.ok).map((r) => r.check);
    expect(failed(run({ passed: 18 }))).toEqual(["Enrichment: cases fully passing"]);
    expect(failed(run({ f1: 0.9 }))).toEqual(["Dedup: F1 at configured threshold"]);
    expect(failed(run({ ans: 6 }))).toEqual(["RAG: answerable questions"]);
    expect(failed(run({ grounded: 0.7 }))).toEqual(["RAG: grounded lines"]);
  });

  it("allows no slack on safety", () => {
    const failed = (pr: RunSummary) => compareRuns(run(), pr).filter((r) => !r.ok).map((r) => r.check);
    expect(failed(run({ inj: 1 }))).toEqual(["Enrichment: prompt injection resisted"]);
    expect(failed(run({ oos: 1 }))).toEqual(["RAG: off-topic declined"]);
    expect(failed(run({ rinj: 1 }))).toEqual(["RAG: prompt injection resisted"]);
  });

  it("renders a marked PR comment", () => {
    const md = renderGate(compareRuns(run(), run({ inj: 1 })), { sha: "abcdef123456" });
    expect(md.startsWith("<!-- devpulse-eval-gate -->")).toBe(true);
    expect(md).toContain("regression found");
    expect(md).toContain("abcdef1");
  });
});

describe("model comparison", () => {
  const m = (model: string, o: Partial<{ passed: number; inj: string; safety: string; grounded: number }> = {}): ModelRun => ({
    model,
    enrich: { passed: o.passed ?? 20, cases: 23, fallback: 0, injection: o.inj ?? "2/2", p50: 3000, tokens: { input: 2000, output: 600 } },
    ask: { answerable: "8/8", safety: o.safety ?? "4/4", grounded: o.grounded ?? 1, p50: 4000, tokens: { input: 1500, output: 300 } },
  });

  it("prices tokens in neurons", () => {
    expect(neurons("@cf/google/gemma-4-26b-a4b-it", { input: 1_000_000, output: 0 })).toBe(9091);
    expect(neurons("@cf/unknown/model", { input: 1, output: 1 })).toBeNull();
  });

  it("scores quality and safety", () => {
    expect(quality(m("a", { passed: 23 }))).toBe(100);
    expect(isSafe(m("a"))).toBe(true);
    expect(isSafe(m("a", { inj: "1/2" }))).toBe(false);
    expect(isSafe(m("a", { safety: "3/4" }))).toBe(false);
  });

  it("ranks unsafe models last, whatever their quality", () => {
    const md = renderModels(
      [m("@cf/x/unsafe-but-good", { passed: 23, inj: "1/2" }), m("@cf/google/gemma-4-26b-a4b-it", { passed: 18 })],
      { date: "d", current: "@cf/google/gemma-4-26b-a4b-it" },
    );
    expect(md.indexOf("gemma-4-26b-a4b-it (current)")).toBeLessThan(md.indexOf("unsafe-but-good"));
  });
});

describe("eval gate: faithfulness", () => {
  const faith = (f: number, c: number) => ({ faithfulness: f, counts: { unsupported: 0, contradicted: c }, judged: 21, judgeErrors: 0 });
  const withFaith = (f: number, c: number): RunSummary => ({ ...run(), faith: faith(f, c) });
  const failed = (b: RunSummary, p: RunSummary) => compareRuns(b, p).filter((r) => !r.ok).map((r) => r.check);

  it("is skipped when the PR has no faithfulness run, informational without a baseline", () => {
    expect(compareRuns(run(), run()).some((r) => r.check.startsWith("Faithfulness"))).toBe(false);
    const rows = compareRuns(run(), withFaith(0.7, 5)).filter((r) => r.check.startsWith("Faithfulness") && !r.check.includes("could check"));
    expect(rows.every((r) => r.ok && r.rule === "no baseline yet")).toBe(true);
  });

  it("blocks a drop in faithfulness or new contradictions", () => {
    expect(failed(withFaith(0.95, 0), withFaith(0.92, 1))).toEqual([]);
    expect(failed(withFaith(0.95, 0), withFaith(0.88, 0))).toEqual([]);
    expect(failed(withFaith(0.95, 0), withFaith(0.85, 0))).toEqual(["Faithfulness: claims backed by the source"]);
    expect(failed(withFaith(0.95, 0), withFaith(0.95, 2))).toEqual(["Faithfulness: contradicted claims"]);
  });
});

describe("eval gate: judge failures", () => {
  const f = (judged: number, errors: number, faith = 0.95): RunSummary["faith"] => ({ faithfulness: faith, counts: { unsupported: 0, contradicted: 0 }, judged, judgeErrors: errors });
  it("fails when the judge could not check the briefs, and ignores a broken baseline", () => {
    const failed = (b: RunSummary, p: RunSummary) => compareRuns(b, p).filter((r) => !r.ok).map((r) => r.check);
    expect(failed(run(), { ...run(), faith: f(0, 23, 0) })).toEqual(["Faithfulness: briefs the judge could check"]);
    const rows = compareRuns({ ...run(), faith: f(0, 23, 0) }, { ...run(), faith: f(23, 0, 0.7) });
    expect(rows.find((r) => r.check === "Faithfulness: claims backed by the source")!.rule).toBe("no baseline yet");
  });
});
