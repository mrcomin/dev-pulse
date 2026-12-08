/** Pure scoring for the dedup eval: precision/recall/F1 per threshold, with and without the version guard. */

export interface PairResult {
  id: string;
  same: boolean;
  score: number;
  versionConflict: boolean;
}

export interface Point {
  threshold: number;
  precision: number;
  recall: number;
  f1: number;
  tp: number;
  fp: number;
  fn: number;
}

export function evaluate(pairs: PairResult[], threshold: number, useGuard: boolean): Point {
  let tp = 0, fp = 0, fn = 0;
  for (const p of pairs) {
    const predicted = p.score >= threshold && !(useGuard && p.versionConflict);
    if (predicted && p.same) tp++;
    else if (predicted && !p.same) fp++;
    else if (!predicted && p.same) fn++;
  }
  const precision = tp + fp ? tp / (tp + fp) : 1;
  const recall = tp + fn ? tp / (tp + fn) : 1;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return { threshold, precision, recall, f1, tp, fp, fn };
}

/**
 * Best threshold = highest F1. When a whole range of thresholds ties, pick the MIDDLE of that range:
 * it keeps the largest margin from both the closest "same story" and the closest "different story",
 * so it is the least likely to break on new data (rounded up, because a wrong merge hides a story
 * while a missed merge only shows it twice).
 */
export function bestThreshold(pairs: PairResult[], useGuard: boolean, from = 0.6, to = 0.98, step = 0.01): Point {
  const points: Point[] = [];
  for (let t = from; t <= to + 1e-9; t += step) points.push(evaluate(pairs, Number(t.toFixed(2)), useGuard));
  const top = Math.max(...points.map((p) => p.f1));
  const tied = points.filter((p) => Math.abs(p.f1 - top) < 1e-9);
  const mid = (tied[0]!.threshold + tied[tied.length - 1]!.threshold) / 2;
  const target = Math.ceil(mid * 100 - 1e-9) / 100;
  return tied.reduce((a, b) => (Math.abs(b.threshold - target) < Math.abs(a.threshold - target) ? b : a));
}

const pc = (x: number) => `${Math.round(x * 100)}%`;

export function renderDedupReport(pairs: PairResult[], meta: { date: string; model: string; configured: number }): string {
  const withGuard = bestThreshold(pairs, true);
  const noGuard = bestThreshold(pairs, false);
  const current = evaluate(pairs, meta.configured, true);
  const sameScores = pairs.filter((p) => p.same).map((p) => p.score);
  const diffScores = pairs.filter((p) => !p.same).map((p) => p.score);
  const row = (name: string, p: Point) => `| ${name} | ${p.threshold.toFixed(2)} | **${pc(p.precision)}** | **${pc(p.recall)}** | ${p.f1.toFixed(2)} | ${p.fp} | ${p.fn} |`;

  return `# DevPulse — dedup eval

| | |
|---|---|
| Date | ${meta.date} |
| Embedding model | \`${meta.model}\` |
| Pairs | ${pairs.length} (${sameScores.length} same story, ${diffScores.length} different — mostly hard negatives) |

| Setting | Threshold | Precision | Recall | F1 | False merges | Missed merges |
|---|---|---|---|---|---|---|
${row("Configured (with version guard)", current)}
${row("Best, with version guard", withGuard)}
${row("Best, similarity only", noGuard)}

Similarity ranges: same story ${Math.min(...sameScores).toFixed(3)}–${Math.max(...sameScores).toFixed(3)},
different stories ${Math.min(...diffScores).toFixed(3)}–${Math.max(...diffScores).toFixed(3)}.

## Pairs

| Pair | Same story? | Similarity | Version conflict | Merged (configured) |
|---|---|---|---|---|
${pairs
  .map((p) => {
    const merged = p.score >= meta.configured && !p.versionConflict;
    const ok = merged === p.same ? "" : " ❌";
    return `| ${p.id} | ${p.same ? "yes" : "no"} | ${p.score.toFixed(3)} | ${p.versionConflict ? "yes" : "—"} | ${merged ? "yes" : "no"}${ok} |`;
  })
  .join("\n")}

> Pairs live in \`evals/dedup.jsonl\`. When several thresholds tie on F1, the middle of that range is picked (largest margin on both sides).
`;
}
