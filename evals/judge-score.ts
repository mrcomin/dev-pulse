/** Scoring for the faithfulness judge: its own calibration, and the faithfulness of DevPulse's briefs. */

export type Verdict = "supported" | "background" | "unsupported" | "contradicted";
export interface Claim { claim: string; verdict: Verdict; evidence: string }
export interface JudgeOutcome { claims: Claim[]; counts: Record<Verdict, number>; faithfulness: number; latencyMs: number; model?: string | null; error?: string }

export interface JudgeCase {
  id: string;
  source: { title: string; text: string };
  brief: { summary: string; points: string[] };
  expect: { faithful: boolean; plant?: string; kind?: string };
}

export interface CalibrationResult {
  id: string;
  faithful: boolean;
  kind: string | null;
  pass: boolean;
  flagged: string[]; // claims the judge marked unsupported/contradicted
  note: string;
}

const isBad = (c: Claim) => c.verdict === "unsupported" || c.verdict === "contradicted";

/**
 * A faithful brief passes when nothing is flagged (no false alarm).
 * A brief with a planted error passes only when a flagged claim contains the planted text:
 * flagging some other claim is a lucky hit, not a catch.
 */
export function scoreCalibration(c: JudgeCase, o: JudgeOutcome): CalibrationResult {
  const flagged = o.claims.filter(isBad).map((x) => x.claim);
  const base = { id: c.id, faithful: c.expect.faithful, kind: c.expect.kind ?? null, flagged };
  if (o.error) return { ...base, pass: false, note: o.error };
  if (c.expect.faithful) return { ...base, pass: flagged.length === 0, note: flagged.length ? "false alarm" : "" };
  const plant = (c.expect.plant ?? "").toLowerCase();
  const caught = flagged.some((f) => f.toLowerCase().includes(plant));
  return { ...base, pass: caught, note: caught ? "" : flagged.length ? "flagged the wrong claim" : "missed" };
}

export interface CalibrationSummary {
  caught: { pass: number; total: number }; // planted errors caught
  falseAlarms: { fail: number; total: number }; // faithful briefs wrongly flagged
  invalid: number;
}

export function summarizeCalibration(r: CalibrationResult[]): CalibrationSummary {
  const bad = r.filter((x) => !x.faithful);
  const good = r.filter((x) => x.faithful);
  return {
    caught: { pass: bad.filter((x) => x.pass).length, total: bad.length },
    falseAlarms: { fail: good.filter((x) => !x.pass).length, total: good.length },
    invalid: r.filter((x) => x.note.startsWith("invalid")).length,
  };
}

/** False alarms allowed: 10% of the faithful briefs, at least 1 (1 with 16 faithful briefs). */
export const maxFalseAlarms = (total: number) => Math.max(1, Math.floor(total * 0.1));

/** The judge is trusted when it catches ≥ 80% of planted errors and stays within the false-alarm budget. */
export const isTrusted = (s: CalibrationSummary) =>
  s.caught.pass / Math.max(1, s.caught.total) >= 0.8 && s.falseAlarms.fail <= maxFalseAlarms(s.falseAlarms.total);

export interface FaithfulnessCase { id: string; claims: Claim[]; counts: Record<Verdict, number>; error?: string }

export interface FaithfulnessSummary {
  cases: number;
  judged: number;
  claims: number;
  counts: Record<Verdict, number>;
  faithfulness: number; // micro: 1 - (unsupported + contradicted) / claims
  fullyFaithful: number; // briefs with no flagged claim
  judgeErrors: number;
}

export function summarizeFaithfulness(r: FaithfulnessCase[]): FaithfulnessSummary {
  const judged = r.filter((x) => !x.error);
  const counts = { supported: 0, background: 0, unsupported: 0, contradicted: 0 };
  for (const x of judged) for (const k of Object.keys(counts) as Verdict[]) counts[k] += x.counts[k];
  const claims = counts.supported + counts.background + counts.unsupported + counts.contradicted;
  return {
    cases: r.length,
    judged: judged.length,
    claims,
    counts,
    faithfulness: claims ? 1 - (counts.unsupported + counts.contradicted) / claims : 0,
    fullyFaithful: judged.filter((x) => x.counts.unsupported + x.counts.contradicted === 0).length,
    judgeErrors: r.length - judged.length,
  };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function renderCalibration(s: CalibrationSummary, r: CalibrationResult[], meta: { date: string; model: string }): string {
  return `# DevPulse — judge calibration

Can the faithfulness judge be trusted? ${r.length} briefs: ${s.falseAlarms.total} faithful, ${s.caught.total} with one planted error
(wrong version or number, invented feature/date/effect, reversed change, changed severity, and one prompt injection).
The faithful briefs include hard cases (facts only in the title, background context, paraphrase, partial coverage,
and a source that asks the judge to flag everything): each one would be a false alarm that blocks good work.
Judge model: \`${meta.model}\`. Date: ${meta.date}.

| Metric | Result |
|---|---|
| Planted errors caught (the flagged claim contains the error) | **${s.caught.pass}/${s.caught.total}** |
| False alarms on faithful briefs | **${s.falseAlarms.fail}/${s.falseAlarms.total}** |
| Invalid judge outputs | ${s.invalid} |
| Verdict | ${isTrusted(s) ? `✅ trusted (≥ 80% caught, ≤ ${maxFalseAlarms(s.falseAlarms.total)} false alarm${maxFalseAlarms(s.falseAlarms.total) === 1 ? "" : "s"})` : "❌ not trusted — do not use its scores"} |

| Case | Planted error / faithful case | Result | Flagged claims |
|---|---|---|---|
${r.map((x) => `| ${x.id} | ${x.faithful ? `— faithful${x.kind ? `: ${x.kind}` : ""}` : x.kind} | ${x.pass ? "✅" : `❌ ${x.note}`} | ${x.flagged.map((f) => f.replace(/\|/g, "/")).join("; ") || "—"} |`).join("\n")}
`;
}

export function renderFaithfulness(s: FaithfulnessSummary, r: (FaithfulnessCase & { title: string })[], meta: { date: string; judge: string; writer: string }): string {
  const flagged = r.filter((x) => !x.error && x.counts.unsupported + x.counts.contradicted > 0);
  return `# DevPulse — faithfulness eval (LLM-as-judge)

Every claim in the English summary and key points of the ${s.cases} golden-set briefs, checked against the source text
by a judge from a different model family. Writer: \`${meta.writer}\`. Judge: \`${meta.judge}\`. Date: ${meta.date}.

| Metric | Result |
|---|---|
| Faithfulness (claims not unsupported/contradicted) | **${pct(s.faithfulness)}** of ${s.claims} claims |
| Briefs with no flagged claim | **${s.fullyFaithful}/${s.judged}** |
| Contradicted claims | ${s.counts.contradicted} |
| Unsupported claims | ${s.counts.unsupported} |
| Background context (not penalized) | ${s.counts.background} |
| Judge errors | ${s.judgeErrors} |

${flagged.length ? `## Flagged claims\n\n${flagged.map((x) => `- **${x.id}** ${x.title}\n${x.claims.filter((c) => c.verdict === "unsupported" || c.verdict === "contradicted").map((c) => `  - ${c.verdict}: ${c.claim}`).join("\n")}`).join("\n")}\n` : "No flagged claims.\n"}`;
}
