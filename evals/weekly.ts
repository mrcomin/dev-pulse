/**
 * Weekly check of production: compares a fresh eval run with the last recorded one.
 * Nothing in the code has to change for quality to drop: the hosted model can be updated or replaced.
 *
 * Same tolerances as the pull-request gate, plus fixed floors: a slow slide, small enough to pass
 * every week-to-week comparison, still ends below a floor.
 */
import { compareRuns, type GateRow, type RunSummary } from "./gate";
import { isTrusted, maxFalseAlarms, type CalibrationSummary } from "./judge-score";

export const FLOORS = { enrich: 0.8, answerable: 0.8, faithfulness: 0.85 };

export type WeeklyRun = Partial<RunSummary> & { judge?: CalibrationSummary };
const pct = (x: number) => `${Math.round(x * 100)}%`;
const rate = (a: number, b: number) => (b ? a / b : 0);

/** The test set may have grown since the baseline: scale its passes to today's number of cases. */
const scale = (passed: number, total: number, now: number) => (total === now ? passed : Math.round(rate(passed, total) * now));

function rescale(base: RunSummary, now: RunSummary): RunSummary {
  const total = (name: string) => now.enrich.metrics.find((m) => m.name === name)?.total;
  return {
    ...base,
    enrich: {
      passed: scale(base.enrich.passed, base.enrich.cases, now.enrich.cases),
      cases: now.enrich.cases,
      metrics: base.enrich.metrics.map((m) => { const t = total(m.name) ?? m.total; return { ...m, hits: scale(m.hits, m.total, t), total: t }; }),
    },
    ask: { ...base.ask, answerable: { pass: scale(base.ask.answerable.pass, base.ask.answerable.total, now.ask.answerable.total), total: now.ask.answerable.total } },
  };
}

export function weeklyRows(base: WeeklyRun | null, now: WeeklyRun): GateRow[] {
  const missing = (["enrich", "dedup", "ask", "faith", "judge"] as const).filter((k) => !now[k]);
  const rows: GateRow[] = missing.map((k) => ({ check: `${k} eval finished`, base: "", pr: "no result", rule: "must finish", ok: false }));
  if (!now.enrich || !now.dedup || !now.ask) return rows;

  const trusted = now.judge ? isTrusted(now.judge) : false;
  // The score of a judge that failed its own calibration means nothing: report that, not the score.
  const current: RunSummary = { enrich: now.enrich, dedup: now.dedup, ask: now.ask, faith: trusted ? now.faith : undefined };
  const complete = base?.enrich && base.dedup && base.ask;
  const baseline: RunSummary = complete ? rescale({ enrich: base.enrich!, dedup: base.dedup!, ask: base.ask!, faith: base.faith }, current) : current;
  rows.push(...compareRuns(baseline, current).map((r) => (complete ? r : { ...r, base: "n/a" })));

  if (now.judge) {
    const { caught, falseAlarms } = now.judge;
    rows.push({
      check: "Judge calibration", base: "", ok: trusted,
      pr: `${caught.pass}/${caught.total} caught, ${falseAlarms.fail} false alarms`,
      rule: `≥ 80% caught, ≤ ${maxFalseAlarms(falseAlarms.total)} false alarm(s)`,
    });
  }
  const floor = (check: string, value: number, min: number) =>
    rows.push({ check: `Floor: ${check}`, base: "", pr: pct(value), rule: `≥ ${pct(min)}`, ok: value >= min });
  floor("briefs fully passing", rate(now.enrich.passed, now.enrich.cases), FLOORS.enrich);
  floor("questions answered", rate(now.ask.answerable.pass, now.ask.answerable.total), FLOORS.answerable);
  if (current.faith) floor("faithfulness", current.faith.faithfulness, FLOORS.faithfulness);
  return rows;
}

export function renderWeekly(rows: GateRow[], since: string | null): string {
  const failed = rows.filter((r) => !r.ok);
  return `## ${failed.length ? "❌ Production eval: quality dropped" : "✅ Production eval: no regression"}

Compared with ${since ? `the run recorded on ${since.slice(0, 10)}` : "fixed limits only (no earlier run recorded)"}.

| Check | Before | Now | Rule | |
|---|---|---|---|---|
${rows.map((r) => `| ${r.check} | ${r.base || "—"} | ${r.pr} | ${r.rule} | ${r.ok ? "✅" : "❌"} |`).join("\n")}
${failed.length ? `\n**Failed:** ${failed.map((f) => f.check).join("; ")}.\n` : ""}`;
}
