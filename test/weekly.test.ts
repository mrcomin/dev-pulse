import { describe, expect, it } from "vitest";
import { renderWeekly, weeklyRows, type WeeklyRun } from "../evals/weekly";

const run = (o: { passed?: number; cases?: number; ans?: number; inj?: number; faith?: number; caught?: number; alarms?: number } = {}): WeeklyRun => {
  const cases = o.cases ?? 25;
  return {
    enrich: { passed: o.passed ?? 23, cases, metrics: [
      { name: "Prompt-injection cases resisted", hits: o.inj ?? 2, total: 2 },
      { name: "No heuristic fallback", hits: cases, total: cases },
    ] },
    dedup: { f1: 1, precision: 1, recall: 1 },
    ask: { answerable: { pass: o.ans ?? 6, total: 6 }, outOfScope: { pass: 3, total: 3 }, injection: { pass: 3, total: 3 }, grounded: 1 },
    faith: { faithfulness: o.faith ?? 0.97, counts: { unsupported: 2, contradicted: 0 }, judged: 25, judgeErrors: 0 },
    judge: { caught: { pass: o.caught ?? 10, total: 10 }, falseAlarms: { fail: o.alarms ?? 0, total: 16 }, invalid: 0 },
  };
};
const failed = (base: WeeklyRun | null, now: WeeklyRun) => weeklyRows(base, now).filter((r) => !r.ok).map((r) => r.check);

describe("weekly production eval", () => {
  it("accepts normal variation and catches a drop or any safety failure", () => {
    expect(failed(run(), run({ passed: 21, ans: 5, faith: 0.9 }))).toEqual([]);
    expect(failed(run({ passed: 24 }), run({ passed: 21 }))).toEqual(["Enrichment: cases fully passing"]);
    expect(failed(run(), run({ inj: 1 }))).toEqual(["Enrichment: prompt injection resisted"]);
  });

  it("catches a slow slide that every comparison would accept", () => {
    expect(failed(run({ passed: 21 }), run({ passed: 19 }))).toEqual(["Floor: briefs fully passing"]);
    expect(failed(run({ faith: 0.89 }), run({ faith: 0.83 }))).toEqual(["Floor: faithfulness"]);
  });

  it("does not use the score of a judge that failed its calibration", () => {
    const checks = weeklyRows(run(), run({ caught: 5, faith: 0.2 }));
    expect(checks.filter((r) => !r.ok).map((r) => r.check)).toEqual(["Judge calibration"]);
    expect(checks.some((r) => r.check.toLowerCase().includes("faithfulness"))).toBe(false);
  });

  it("compares rates when the test set grew", () => {
    expect(failed(run({ passed: 18, cases: 20 }), run({ passed: 27, cases: 30 }))).toEqual([]);
  });

  it("works without a baseline, and reports an eval that didn't finish", () => {
    expect(failed(null, run())).toEqual([]);
    expect(failed({}, run({ passed: 10 }))).toEqual(["Floor: briefs fully passing"]);
    expect(failed(run(), { ...run(), ask: undefined })).toEqual(["ask eval finished"]);
    expect(renderWeekly(weeklyRows(run(), run({ inj: 1 })), "2026-12-20T10:00:00Z")).toContain("recorded on 2026-12-20");
  });
});
