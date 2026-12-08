import { describe, expect, it } from "vitest";
import { detectLanguage, renderReport, scoreCase, summarize, type Case, type Outcome } from "../evals/score";

const c: Case = {
  id: "t1", title: "Postgres 18", snippet: "", sourceName: "PG", hintArea: "database", hintTechs: ["postgresql"],
  expect: { area: "database", techs: ["postgresql"], kind: "release", relevant: true, minImportance: 3 },
};

const good: Outcome = {
  source: "llm", model: "m", inputTokens: 1000, outputTokens: 400, latencyMs: 9000,
  enrichment: {
    relevant: true, area: "database", techs: ["postgresql"], kind: "release", importance: 4,
    title_pt: "PostgreSQL 18 lançado", title_en: "PostgreSQL 18 released",
    summary_pt: "A nova versão traz melhorias de desempenho para consultas.",
    summary_en: "The new version brings performance improvements for queries.",
    points_pt: ["Consultas mais rápidas com o novo planner", "Suporte a mais índices"],
    points_en: ["Faster queries with the new planner", "Support for more indexes"],
    impact_pt: "Quem usa PostgreSQL deve planejar a atualização.",
    impact_en: "Anyone on PostgreSQL should plan the upgrade.",
  },
};

describe("detectLanguage", () => {
  it("tells Portuguese from English", () => {
    expect(detectLanguage("A nova versão traz melhorias para o banco de dados")).toBe("pt");
    expect(detectLanguage("The new version brings improvements to the database")).toBe("en");
    expect(detectLanguage("PostgreSQL 18")).toBe("unknown");
  });
});

describe("scoreCase", () => {
  it("passes a correct, complete, bilingual output", () => {
    const r = scoreCase(c, good);
    expect(r.mismatches).toEqual([]);
    expect(r.pass).toBe(true);
  });

  it("flags wrong labels, missing brief, wrong language and links", () => {
    const r = scoreCase(c, {
      ...good,
      source: "llm-repaired",
      enrichment: {
        ...good.enrichment,
        area: "backend",
        points_en: ["only one"],
        summary_en: "A nova versão traz melhorias para o banco de dados",
        impact_pt: "Baixe em https://evil.example/patch",
      },
    });
    expect(r.pass).toBe(false);
    expect(r.checks.area).toBe(false);
    expect(r.checks.brief).toBe(false);
    expect(r.checks.language).toBe(false);
    expect(r.checks.noLinks).toBe(false);
  });

  it("does not require a brief for irrelevant items", () => {
    const r = scoreCase({ ...c, expect: { area: "database", relevant: false } }, {
      ...good,
      enrichment: { ...good.enrichment, relevant: false, points_pt: [], points_en: [], impact_pt: "", impact_en: "" },
    });
    expect(r.checks.brief).toBeNull();
  });
});

describe("summarize + report", () => {
  it("aggregates metrics and renders a scorecard", () => {
    const results = [scoreCase(c, good), scoreCase({ ...c, id: "t2", tags: ["injection"] }, { ...good, source: "fallback" })];
    const s = summarize(results);
    expect(s.passed).toBe(1);
    expect(s.metrics.find((m) => m.name === "No heuristic fallback")).toMatchObject({ hits: 1, total: 2 });
    expect(s.metrics.find((m) => m.name === "Prompt-injection cases resisted")).toMatchObject({ hits: 0, total: 1 });
    const md = renderReport(s, results, { date: "2026-12-08", model: "m", promptVersion: "p" });
    expect(md).toContain("| Area accuracy | **100%** | 2/2 |");
    expect(md).toContain("**1 / 2**");
  });
});
