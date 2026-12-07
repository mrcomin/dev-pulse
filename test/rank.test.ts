import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module shared with the browser
import { applyView, countByArea, highlights, score } from "../web/js/rank.js";

const now = Date.parse("2026-12-07T12:00:00Z");
const mk = (id: string, area: string, techs: string[], importance: number, hoursAgo: number, kind = "news") => ({
  id, area, techs, kind, importance, publishedAt: new Date(now - hoursAgo * 3_600_000).toISOString(),
});

const items = [
  mk("a", "backend", ["java"], 4, 2),
  mk("b", "backend", ["dotnet"], 3, 5),
  mk("c", "frontend", ["react"], 5, 1),
  mk("d", "ai", ["llms"], 2, 30, "security"),
];

describe("ranking", () => {
  it("favorite techs beat slightly more important items", () => {
    const prefs = { areas: ["backend"], favTechs: ["dotnet"] };
    expect(score(items[1], prefs, now)).toBeGreaterThan(score(items[0], prefs, now));
  });

  it("'For you' only shows selected areas, ranked", () => {
    const prefs = { areas: ["backend", "ai"], favTechs: ["dotnet"] };
    const out = applyView(items, prefs, { mode: "foryou", kind: "any", onlyFav: false }, now);
    expect(out.map((i: { id: string }) => i.id)).toEqual(["b", "a", "d"]);
  });

  it("'All' ignores areas and sorts by date", () => {
    const prefs = { areas: ["backend"], favTechs: [] };
    const out = applyView(items, prefs, { mode: "all", kind: "any", onlyFav: false }, now);
    expect(out.map((i: { id: string }) => i.id)).toEqual(["c", "a", "b", "d"]);
  });

  it("filters by kind and favorites", () => {
    const prefs = { areas: [], favTechs: ["llms"] };
    const out = applyView(items, prefs, { mode: "all", kind: "security", onlyFav: true }, now);
    expect(out.map((i: { id: string }) => i.id)).toEqual(["d"]);
  });
});

describe("home", () => {
  it("highlights pick important recent items, one per area", () => {
    const list = [...items, mk("e", "backend", ["go"], 5, 3)];
    const out = highlights(list, 3, 48, now);
    expect(out.map((i: { id: string }) => i.id)).toEqual(["c", "e"]);
  });

  it("counts items per area", () => {
    expect(countByArea(items)).toEqual({ backend: 2, frontend: 1, ai: 1 });
  });
});
