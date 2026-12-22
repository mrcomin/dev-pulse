/**
 * Semantic de-duplication: the same news often shows up in 2-3 sources (a project's release feed,
 * its blog, the GitHub changelog...). Each enriched item is embedded (bge-m3, 1024 dims, multilingual)
 * and compared with recent items in Cloudflare Vectorize. Items close enough join the same cluster;
 * the site shows one card per cluster, crediting every source.
 */

export const EMBED_MODEL = "@cf/baai/bge-m3";
export const EMBED_DIMENSIONS = 1024;
/** Default cosine-similarity threshold; tuned with evals/dedup.jsonl (see evals/dedup-report.md). */
export const DEFAULT_THRESHOLD = 0.71;
/** Only items published this close in time can be the same news. */
export const MAX_GAP_DAYS = 4;
/** Vectors older than this are deleted (keeps storage well inside the free tier). */
export const VECTOR_RETENTION_DAYS = 30;

export interface ClusterCandidate {
  id: string;
  title: string;
  publishedAt: string;
}

export interface Neighbor extends ClusterCandidate {
  score: number;
  /** The cluster this neighbor belongs to (its own id when it is a primary). */
  clusterId: string;
}

/** The text that represents an item for similarity: English title + summary (same language for every source). */
export function embeddingText(item: { title_en: string; summary_en: string }): string {
  return `${item.title_en}. ${item.summary_en}`.slice(0, 2000);
}

/** Version numbers in a title ("v25.2.0", "3.14", "Kubernetes 1.36"), normalized. */
export function versions(title: string): string[] {
  return [...title.matchAll(/\bv?(\d+\.\d+(?:\.\d+)?)\b/gi)].map((m) => m[1]!.replace(/\.0$/, ""));
}

/** Words before a number that count or date things instead of naming a product. */
const NOT_A_PRODUCT = new Set(
  ("a an the and or of in on at to for from by with over under up top part first last next about than vs new all " +
    "january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec " +
    "adds add fixes fix fixed patches patch closes ships ship brings bring gets get gains supports support introduces introducing announces " +
    "announcing releases release released updates update removes drops improves cuts saves launches launch welcome meet build builds " +
    "nearly almost only just another these those its is are has have more less least most day week year issue bug cve").split(" "),
);

/** Product word -> numbers next to it: "Claude Opus 5.6 and Sonnet 5" -> { opus: ["5.6"], sonnet: ["5"] }. */
export function namedVersions(title: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const m of title.matchAll(/([\p{L}#+]+)[\s-]+v?(\d+(?:\.\d+){0,2})(?![\w.%]*\w|%)/giu)) {
    const word = m[1]!.toLowerCase();
    if (word.length < 2 || NOT_A_PRODUCT.has(word)) continue;
    if (!out.has(word)) out.set(word, new Set());
    out.get(word)!.add(m[2]!.replace(/(\.0)+$/, ""));
  }
  return out;
}

/**
 * Guard against the most common false positive: "Node 25.2 released" vs "Node 25.3 released" read
 * almost the same to an embedding model, but they are different news. If both titles mention
 * versions and none match, they are not duplicates. The same holds when both number the same product
 * differently, also with whole numbers ("Claude Opus 5" vs "Claude Opus 6", "Chrome 150" vs "Chrome 151").
 */
export function versionsConflict(a: string, b: string): boolean {
  const va = versions(a);
  const vb = versions(b);
  if (va.length > 0 && vb.length > 0) return !va.some((v) => vb.includes(v));
  const nb = namedVersions(b);
  for (const [word, numbers] of namedVersions(a)) {
    const other = nb.get(word);
    if (other && ![...numbers].some((v) => other.has(v))) return true;
  }
  return false;
}

const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/** Is `n` the same news as `item`? Similarity, time window and version guard. */
export function isDuplicate(item: ClusterCandidate, n: ClusterCandidate & { score: number }, threshold: number): boolean {
  return (
    n.id !== item.id &&
    n.score >= threshold &&
    daysApart(item.publishedAt, n.publishedAt) <= MAX_GAP_DAYS &&
    !versionsConflict(item.title, n.title)
  );
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export interface BatchItem extends ClusterCandidate {
  vector: number[];
}

export interface Assignment {
  id: string;
  clusterId: string;
  similarity: number | null; // to the cluster's primary match; null for a new primary
}

/**
 * Pure clustering decision for one batch (unit-tested).
 * Items are processed oldest first, so the earliest report of a story stays the primary.
 * `neighbors` are Vectorize results for each item (already-stored items); duplicates inside the same
 * batch are found with in-memory cosine, because a fresh upsert isn't queryable right away.
 */
export function assignClusters(batch: BatchItem[], neighbors: Map<string, Neighbor[]>, threshold: number): Assignment[] {
  const ordered = [...batch].sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
  const done: (BatchItem & { clusterId: string })[] = [];
  const out: Assignment[] = [];

  for (const item of ordered) {
    const stored = (neighbors.get(item.id) ?? []).map((n) => ({ ...n }));
    const inBatch = done.map((d) => ({ ...d, score: cosine(item.vector, d.vector) }));
    const best = [...stored, ...inBatch]
      .filter((n) => isDuplicate(item, n, threshold))
      .sort((a, b) => b.score - a.score)[0];

    const assignment: Assignment = best
      ? { id: item.id, clusterId: best.clusterId, similarity: Number(best.score.toFixed(4)) }
      : { id: item.id, clusterId: item.id, similarity: null };
    out.push(assignment);
    done.push({ ...item, clusterId: assignment.clusterId });
  }
  return out;
}

/** bge-m3 returns { data: number[][] } (or { response } on some versions). */
export function readEmbeddings(res: unknown): number[][] {
  const r = res as { data?: number[][]; response?: number[][] };
  const data = r?.data ?? r?.response;
  if (!Array.isArray(data) || !data.every((v) => Array.isArray(v) && v.length === EMBED_DIMENSIONS)) {
    throw new Error("unexpected embedding response");
  }
  return data;
}
