// Pure ranking/filtering logic (no DOM) — unit-tested in test/rank.test.ts.

/**
 * @typedef {{ areas: string[], favTechs: string[] }} Prefs
 * @typedef {{ id: string, area: string, techs: string[], kind: string, importance: number, publishedAt: string }} Item
 */

const KIND_BONUS = { security: 1.5, deprecation: 1, release: 0.5 };

/** Higher = shown first in "For you". */
export function score(item, prefs, now = Date.now()) {
  const ageDays = Math.max(0, (now - Date.parse(item.publishedAt)) / 86_400_000);
  const favHits = item.techs.filter((t) => prefs.favTechs.includes(t)).length;
  return (
    item.importance * 2 +
    (favHits > 0 ? 4 + favHits : 0) +
    (KIND_BONUS[item.kind] ?? 0) -
    ageDays * 0.6
  );
}

/**
 * @param {Item[]} items
 * @param {Prefs} prefs
 * @param {{ mode: 'foryou' | 'all', kind: string, onlyFav: boolean }} view
 */
export function applyView(items, prefs, view, now = Date.now()) {
  let list = items;
  if (view.mode === "foryou" && prefs.areas.length) {
    list = list.filter((i) => prefs.areas.includes(i.area));
  }
  if (view.onlyFav && prefs.favTechs.length) {
    list = list.filter((i) => i.techs.some((t) => prefs.favTechs.includes(t)));
  }
  if (view.kind && view.kind !== "any") {
    list = list.filter((i) => i.kind === view.kind);
  }
  if (view.mode === "foryou") {
    return [...list].sort((a, b) => score(b, prefs, now) - score(a, prefs, now));
  }
  return [...list].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

/**
 * Home "highlights": the most important items of the last `hours`,
 * at most one per area so the top of the page isn't all from one place.
 */
export function highlights(items, n = 3, hours = 48, now = Date.now()) {
  const recent = items.filter((i) => now - Date.parse(i.publishedAt) <= hours * 3_600_000 && i.importance >= 3);
  const ranked = [...recent].sort(
    (a, b) => b.importance - a.importance || b.publishedAt.localeCompare(a.publishedAt),
  );
  const seen = new Set();
  const out = [];
  for (const it of ranked) {
    if (seen.has(it.area)) continue;
    seen.add(it.area);
    out.push(it);
    if (out.length === n) break;
  }
  return out;
}

/** How many items per area, for the area chips on the home screen. */
export function countByArea(items) {
  const counts = {};
  for (const i of items) counts[i.area] = (counts[i.area] ?? 0) + 1;
  return counts;
}

/** Groups items by local calendar day (YYYY-MM-DD), keeping order. */
export function groupByDay(items) {
  const groups = new Map();
  for (const it of items) {
    const d = new Date(it.publishedAt);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  }
  return groups;
}
