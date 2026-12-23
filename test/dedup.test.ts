import { describe, expect, it } from "vitest";
import { assignClusters, cosine, isDuplicate, readEmbeddings, versions, versionsConflict, type Neighbor } from "../src/dedup";
import { bestThreshold, evaluate, renderDedupReport, type PairResult } from "../evals/dedup-score";

const day = (d: number) => new Date(Date.UTC(2026, 11, d)).toISOString();
const unit = (i: number) => Array.from({ length: 4 }, (_, k) => (k === i ? 1 : 0));

describe("version guard", () => {
  it("extracts versions", () => {
    expect(versions("Node.js v25.2.0 (Current)")).toEqual(["25.2"]);
    expect(versions("Kubernetes 1.36: sidecars")).toEqual(["1.36"]);
    expect(versions("Gemma 4 open models")).toEqual([]);
  });

  it("blocks different releases of the same project, allows the same release", () => {
    expect(versionsConflict("Node.js 25.2.0 released", "Node.js 25.3.0 released")).toBe(true);
    expect(versionsConflict("Node.js 25.2.0 released", "Node v25.2.0 is out")).toBe(false);
    expect(versionsConflict("PostgreSQL 18.2, 17.8 released", "Security update for PostgreSQL 17.8")).toBe(false);
    expect(versionsConflict("Gemma 4 released", "Welcome Gemma 4 to the Hub")).toBe(false); // no x.y versions
  });

  it("separates whole-number versions of the same product", () => {
    for (const [a, b] of [
      ["Introducing Claude Opus 5", "Introducing Claude Opus 6"],
      ["Chrome 150 is out", "What's new in Chrome 151"],
      ["Announcing .NET 11 Preview 1", "Announcing .NET 11 Preview 2"],
      ["Claude Opus 5 released", "Claude Opus 5.6 released"],
      ["SQL Server 2022 update", "SQL Server 2025 update"],
    ] as [string, string][]) expect(versionsConflict(a, b), `${a} / ${b}`).toBe(true);
  });

  it("doesn't take counts, dates or percentages for versions", () => {
    for (const [a, b] of [
      ["GitHub fixes 3 vulnerabilities in Actions", "Actions security update fixes 4 vulnerabilities"],
      ["Rust in December 2026", "Rust news: December 12"],
      ["Python 20% faster", "Python 25% faster"],
      ["Gemma 4 lands on Workers AI", "Gemma 4.0 on Workers AI"],
      ["Claude Opus 5 and Sonnet 5", "Claude Sonnet 5 is here"],
    ] as [string, string][]) expect(versionsConflict(a, b), `${a} / ${b}`).toBe(false);
  });

  it("never splits a pair that the eval set labels as the same story", async () => {
    const pairs = (await import("../evals/dedup.jsonl?raw")).default.trim().split("\n").map((l: string) => JSON.parse(l) as { id: string; same: boolean; titleA: string; titleB: string });
    expect(pairs.filter((p) => p.same && versionsConflict(p.titleA, p.titleB)).map((p) => p.id)).toEqual([]);
  });
});

describe("isDuplicate", () => {
  const item = { id: "a", title: "Rust 1.95.0 released", publishedAt: day(5) };
  it("needs similarity, a close date and no version conflict", () => {
    expect(isDuplicate(item, { id: "b", title: "Announcing Rust 1.95.0", publishedAt: day(6), score: 0.9 }, 0.86)).toBe(true);
    expect(isDuplicate(item, { id: "b", title: "Announcing Rust 1.95.0", publishedAt: day(6), score: 0.8 }, 0.86)).toBe(false);
    expect(isDuplicate(item, { id: "b", title: "Announcing Rust 1.95.0", publishedAt: day(20), score: 0.95 }, 0.86)).toBe(false);
    expect(isDuplicate(item, { id: "b", title: "Rust 1.94.1 released", publishedAt: day(5), score: 0.97 }, 0.86)).toBe(false);
    expect(isDuplicate(item, { ...item, score: 1 }, 0.86)).toBe(false); // never itself
  });
});

describe("assignClusters", () => {
  it("joins an existing cluster, keeping its primary", () => {
    const neighbors = new Map<string, Neighbor[]>([
      ["new", [{ id: "old-dup", title: "Story", publishedAt: day(4), score: 0.93, clusterId: "old-primary" }]],
    ]);
    const out = assignClusters([{ id: "new", title: "Story", publishedAt: day(5), vector: unit(0) }], neighbors, 0.86);
    expect(out).toEqual([{ id: "new", clusterId: "old-primary", similarity: 0.93 }]);
  });

  it("starts a new cluster when nothing is close enough", () => {
    const neighbors = new Map<string, Neighbor[]>([
      ["new", [{ id: "x", title: "Other", publishedAt: day(5), score: 0.5, clusterId: "x" }]],
    ]);
    expect(assignClusters([{ id: "new", title: "Story", publishedAt: day(5), vector: unit(0) }], neighbors, 0.86))
      .toEqual([{ id: "new", clusterId: "new", similarity: null }]);
  });

  it("finds duplicates inside the same batch; the oldest stays primary", () => {
    const out = assignClusters(
      [
        { id: "late", title: "Story", publishedAt: day(6), vector: [1, 0.1, 0, 0] },
        { id: "early", title: "Story", publishedAt: day(5), vector: [1, 0, 0, 0] },
        { id: "other", title: "Different", publishedAt: day(5), vector: unit(2) },
      ],
      new Map(),
      0.86,
    );
    const by = Object.fromEntries(out.map((a) => [a.id, a.clusterId]));
    expect(by).toEqual({ early: "early", late: "early", other: "other" });
  });
});

describe("helpers", () => {
  it("cosine", () => {
    expect(cosine([1, 0], [1, 0])).toBe(1);
    expect(cosine([1, 0], [0, 1])).toBe(0);
  });
  it("rejects malformed embedding responses", () => {
    expect(() => readEmbeddings({ data: [[1, 2]] })).toThrow();
    expect(readEmbeddings({ data: [Array(1024).fill(0)] })).toHaveLength(1);
  });
});

describe("dedup eval scoring", () => {
  const pairs: PairResult[] = [
    { id: "s1", same: true, score: 0.92, versionConflict: false },
    { id: "s2", same: true, score: 0.88, versionConflict: false },
    { id: "n1", same: false, score: 0.95, versionConflict: true }, // Node 25.2 vs 25.3
    { id: "n2", same: false, score: 0.7, versionConflict: false },
  ];
  it("the version guard removes the false merge", () => {
    expect(evaluate(pairs, 0.86, false)).toMatchObject({ tp: 2, fp: 1 });
    expect(evaluate(pairs, 0.86, true)).toMatchObject({ tp: 2, fp: 0, fn: 0 });
  });
  it("picks the middle of the range of equally good thresholds", () => {
    // Perfect from 0.71 (just above the 0.70 negative) up to 0.88 (the lowest positive) -> middle ~0.80.
    const b = bestThreshold(pairs, true);
    expect(b.f1).toBe(1);
    expect(b.threshold).toBe(0.8);
  });
  it("renders a report", () => {
    expect(renderDedupReport(pairs, { date: "2026-12-08", model: "m", configured: 0.86 })).toContain("| Configured (with version guard) | 0.86 | **100%** | **100%** |");
  });
});
