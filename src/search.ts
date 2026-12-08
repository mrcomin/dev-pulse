/**
 * Text search over the last 30 days of news (GET /api/search?q=).
 *
 * Accent- and case-insensitive ("seguranca" finds "Segurança"), in both languages, over the title,
 * summary, source, technology and area names. Every word must match somewhere (AND); a title
 * match ranks above a summary match, and newer news wins ties. The candidate set is small
 * (one month of deduplicated stories), so matching runs in the Worker instead of in SQL, where
 * SQLite's LIKE cannot ignore accents.
 */
import { AREAS } from "./taxonomy";

export const SEARCH_DAYS = 30;
export const MAX_QUERY_CHARS = 80;
export const MAX_RESULTS = 60;

/** Lowercase, accents removed, punctuation kept only where tech names need it (.net, c#, c++). */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}#+.]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Words of the query: at most 6, each at least 2 characters (".net", "c#" and "go" count), no duplicates. */
export function queryTerms(q: string): string[] {
  const words = normalize(q.slice(0, MAX_QUERY_CHARS))
    .split(" ")
    .map((w) => w.replace(/\.+$/, "")) // "react." -> "react", ".net" stays
    .filter((w) => w.replace(/[.#+]/g, "").length >= 1 && w.length >= 2);
  return [...new Set(words)].slice(0, 6);
}

const TECH_NAMES = new Map(AREAS.flatMap((a) => a.techs.map((t) => [t.id, t.name] as const)));
const AREA_NAMES = new Map(AREAS.map((a) => [a.id, `${a.name["pt-BR"]} ${a.name.en}`] as const));

export interface SearchDoc {
  id: string;
  publishedAt: string;
  title: string; // both languages
  body: string; // summaries, source, techs, area
}

export function toDoc(r: {
  id: string; published_at: string; title_pt: string; title_en: string; summary_pt: string; summary_en: string;
  source_name: string; techs: string; area: string;
}): SearchDoc {
  let techs: string[] = [];
  try {
    techs = JSON.parse(r.techs || "[]");
  } catch { /* ignore */ }
  return {
    id: r.id,
    publishedAt: r.published_at,
    title: normalize(`${r.title_pt ?? ""} ${r.title_en ?? ""}`),
    body: normalize(
      [r.summary_pt, r.summary_en, r.source_name, ...techs.map((t) => `${t} ${TECH_NAMES.get(t) ?? ""}`), AREA_NAMES.get(r.area) ?? r.area].join(" "),
    ),
  };
}

const wordRe = (term: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u");

/** 0 when a term is missing; otherwise higher for title matches and word starts. */
export function scoreDoc(doc: SearchDoc, terms: string[]): number {
  let score = 0;
  for (const term of terms) {
    const re = wordRe(term);
    if (re.test(doc.title)) score += 3;
    else if (term.length >= 4 && doc.title.includes(term)) score += 2;
    else if (re.test(doc.body)) score += 1;
    else if (term.length >= 4 && doc.body.includes(term)) score += 0.5;
    else return 0;
  }
  return score;
}

export function rank(docs: SearchDoc[], terms: string[], max = MAX_RESULTS): string[] {
  if (!terms.length) return [];
  return docs
    .map((d) => ({ id: d.id, at: d.publishedAt, s: scoreDoc(d, terms) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || b.at.localeCompare(a.at))
    .slice(0, max)
    .map((x) => x.id);
}
