import { describe, expect, it } from "vitest";
import { SOURCES } from "../src/sources";
import { AREAS } from "../src/taxonomy";

describe("sources", () => {
  const areas = new Map(AREAS.map((a) => [a.id, new Set(a.techs.map((t) => t.id))]));
  const allTechs = new Set(AREAS.flatMap((a) => a.techs.map((t) => t.id)));

  it("have unique ids and urls", () => {
    expect(new Set(SOURCES.map((s) => s.id)).size).toBe(SOURCES.length);
    expect(new Set(SOURCES.map((s) => s.url)).size).toBe(SOURCES.length);
  });

  it("are official https feeds", () => {
    for (const s of SOURCES) expect(s.url, s.id).toMatch(/^https:\/\//);
  });

  it("only use areas and technologies that exist in the taxonomy", () => {
    for (const s of SOURCES) {
      expect(areas.has(s.area), `${s.id}: area ${s.area}`).toBe(true);
      for (const t of s.techs) expect(allTechs.has(t), `${s.id}: tech ${t}`).toBe(true);
    }
  });

  it("cover every area with at least 3 sources", () => {
    for (const a of AREAS) expect(SOURCES.filter((s) => s.area === a.id).length, a.id).toBeGreaterThanOrEqual(3);
  });
});
