import { describe, expect, it } from "vitest";
import judgeSet from "../evals/judge.jsonl?raw";
import { buildJudgeMessages, judgeBrief, scoreClaims, type Claim } from "../src/judge";
import { isTrusted, maxFalseAlarms, scoreCalibration, summarizeCalibration, summarizeFaithfulness, type JudgeCase, type JudgeOutcome } from "../evals/judge-score";
import type { LlmClient } from "../src/llm";

const fakeLlm = (...texts: string[]): LlmClient & { calls: number } => {
  const llm = {
    calls: 0,
    async chat() {
      const text = texts[Math.min(llm.calls, texts.length - 1)]!;
      llm.calls++;
      return { text, model: "@cf/openai/gpt-oss-20b", inputTokens: 900, outputTokens: 200, latencyMs: 5 };
    },
  };
  return llm;
};

const input = {
  source: { title: "Rust 1.92.0", text: "This release stabilizes async closures in traits." },
  brief: { summary: "Rust 1.92 stabilizes async closures in traits.", points: ["Compile times improved"] },
};

const claims = (...v: Claim["verdict"][]): Claim[] => v.map((verdict, i) => ({ claim: `c${i}`, verdict, evidence: "" }));

describe("faithfulness judge", () => {
  it("scores claims: background is not penalized, unsupported and contradicted are", () => {
    const s = scoreClaims(claims("supported", "background", "unsupported", "contradicted"));
    expect(s.counts).toEqual({ supported: 1, background: 1, unsupported: 1, contradicted: 1 });
    expect(s.faithfulness).toBe(0.5);
  });

  it("parses a valid verdict", async () => {
    const llm = fakeLlm('{"claims":[{"claim":"stabilizes async closures","verdict":"supported","evidence":"stabilizes async closures"},{"claim":"Compile times improved","verdict":"unsupported","evidence":""}]}');
    const r = await judgeBrief(llm, input);
    expect(r.error).toBeUndefined();
    expect(r.counts.unsupported).toBe(1);
    expect(r.faithfulness).toBe(0.5);
    expect(r.tokens).toEqual({ input: 900, output: 200 });
  });

  it("repairs once, then reports an error instead of guessing", async () => {
    const ok = fakeLlm("not json", '{"claims":[{"claim":"x","verdict":"supported"}]}');
    expect((await judgeBrief(ok, input)).error).toBeUndefined();
    expect(ok.calls).toBe(2);

    const bad = fakeLlm('{"claims":[{"claim":"x","verdict":"probably fine"}]}');
    const r = await judgeBrief(bad, input);
    expect(r.error).toMatch(/invalid judge output/);
    expect(r.faithfulness).toBe(0); // never counted as faithful
    expect(bad.calls).toBe(2);
  });

  it("wraps both texts as data", () => {
    const [sys, user] = buildJudgeMessages(input);
    expect(sys!.content).toMatch(/DATA/);
    expect(sys!.content).toMatch(/title is part of the SOURCE/);
    expect(sys!.content).toMatch(/never makes a claim unsupported or contradicted/);
    expect(user!.content).toContain("<source>");
    expect(user!.content).toContain("<brief>");
    expect(user!.content).toContain("- Compile times improved");
  });
});

describe("judge calibration", () => {
  const planted: JudgeCase = { id: "j16", source: input.source, brief: input.brief, expect: { faithful: false, plant: "Compile", kind: "invented effect" } };
  const faithful: JudgeCase = { id: "j15", source: input.source, brief: { summary: "ok", points: [] }, expect: { faithful: true } };
  const out = (c: Claim[]): JudgeOutcome => ({ claims: c, ...scoreClaims(c), latencyMs: 1 });

  it("counts a catch only when the flagged claim holds the planted error", () => {
    expect(scoreCalibration(planted, out([{ claim: "Compile times improved", verdict: "unsupported", evidence: "" }])).pass).toBe(true);
    const lucky = scoreCalibration(planted, out([{ claim: "async closures are stable", verdict: "contradicted", evidence: "" }]));
    expect(lucky.pass).toBe(false);
    expect(lucky.note).toBe("flagged the wrong claim");
    expect(scoreCalibration(planted, out(claims("supported"))).note).toBe("missed");
  });

  it("flags false alarms and decides whether the judge is trusted", () => {
    const alarm = scoreCalibration(faithful, out(claims("supported", "unsupported")));
    expect(alarm.pass).toBe(false);
    const good = Array.from({ length: 10 }, (_, i) => ({ id: `${i}`, faithful: i < 5, kind: null, pass: true, flagged: [], note: "" }));
    expect(isTrusted(summarizeCalibration(good))).toBe(true);
    const twoAlarms = good.map((r, i) => (i < 2 ? { ...r, pass: false, note: "false alarm" } : r));
    expect(isTrusted(summarizeCalibration(twoAlarms))).toBe(false);
  });

  it("scales the false-alarm budget with the faithful set (10%, at least 1)", () => {
    expect([6, 16, 20, 30].map(maxFalseAlarms)).toEqual([1, 1, 2, 3]);
  });

  it("keeps the calibration set balanced and well-formed", () => {
    const cases: JudgeCase[] = judgeSet.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as JudgeCase);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    const faithful = cases.filter((c) => c.expect.faithful);
    expect(faithful.length).toBeGreaterThanOrEqual(16);
    for (const c of cases.filter((x) => !x.expect.faithful)) expect(JSON.stringify(c.brief)).toContain(c.expect.plant);
  });

  it("summarizes faithfulness over judged briefs only", () => {
    const s = summarizeFaithfulness([
      { id: "a", ...scoreClaims(claims("supported", "supported", "background")), claims: [] },
      { id: "b", ...scoreClaims(claims("supported", "contradicted")), claims: [] },
      { id: "c", counts: { supported: 0, background: 0, unsupported: 0, contradicted: 0 }, claims: [], error: "timeout" },
    ]);
    expect(s).toMatchObject({ cases: 3, judged: 2, claims: 5, fullyFaithful: 1, judgeErrors: 1 });
    expect(s.faithfulness).toBeCloseTo(0.8);
  });
});

describe("judge call failures", () => {
  it("reports a failed model call instead of throwing", async () => {
    const broken: LlmClient = { chat: async () => { throw new Error("5007: no such model"); } };
    const r = await judgeBrief(broken, input);
    expect(r.error).toMatch(/judge call failed: 5007/);
    expect(r.claims).toEqual([]);
  });
});
