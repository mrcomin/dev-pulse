import { describe, expect, it } from "vitest";
import { enrichItem, extractJson, fallbackEnrichment, validate, type RawItem } from "../src/enrich";
import type { LlmClient } from "../src/llm";

const item: RawItem = {
  title: "Announcing .NET 11 Preview 1",
  snippet: "The first preview brings runtime and C# improvements.",
  url: "https://devblogs.microsoft.com/dotnet/announcing-dotnet-11-preview-1",
  sourceName: ".NET Blog",
  hintArea: "backend",
  hintTechs: ["dotnet"],
};

const good = {
  relevant: true, area: "backend", techs: ["dotnet"], kind: "release", importance: 4,
  title_pt: "Primeira preview do .NET 11", title_en: "First .NET 11 preview",
  summary_pt: "Traz melhorias no runtime e no C#.", summary_en: "Brings runtime and C# improvements.",
  points_pt: ["Melhorias no runtime", "Novidades no C#"], points_en: ["Runtime improvements", "C# updates"],
  impact_pt: "Vale testar em projetos novos.", impact_en: "Worth trying in new projects.",
};

/** Fake LLM that returns canned outputs in order. */
const fakeLlm = (...outputs: (string | Error)[]): LlmClient & { calls: number } => {
  const llm = {
    calls: 0,
    async chat() {
      const out = outputs[llm.calls++] ?? outputs[outputs.length - 1]!;
      if (out instanceof Error) throw out;
      return { text: out, model: "fake", inputTokens: 100, outputTokens: 50, latencyMs: 5 };
    },
  };
  return llm;
};

describe("extractJson", () => {
  it("finds JSON inside prose and code fences", () => {
    expect(extractJson('Sure!\n```json\n{"a":{"b":"}"}}\n```')).toEqual({ a: { b: "}" } });
  });
  it("throws when there is no object", () => {
    expect(() => extractJson("no json here")).toThrow();
  });
});

describe("validate", () => {
  it("repairs small mistakes (unknown techs, string importance, casing)", () => {
    const v = validate({ ...good, area: "Backend", techs: ["DOTNET", "cobol"], importance: "9" });
    expect(v.area).toBe("backend");
    expect(v.techs).toEqual(["dotnet"]);
    expect(v.importance).toBe(5);
  });
  it("rejects an area outside the taxonomy", () => {
    expect(() => validate({ ...good, area: "blockchain" })).toThrow();
  });
});

describe("enrichItem", () => {
  it("uses the first valid answer", async () => {
    const llm = fakeLlm(JSON.stringify(good));
    const out = await enrichItem(llm, item);
    expect(out.source).toBe("llm");
    expect(out.enrichment.title_en).toBe("First .NET 11 preview");
    expect(llm.calls).toBe(1);
  });

  it("self-repairs after an invalid answer", async () => {
    const llm = fakeLlm('{"area":"backend"}', JSON.stringify(good));
    const out = await enrichItem(llm, item);
    expect(out.source).toBe("llm-repaired");
    expect(out.inputTokens).toBe(200);
  });

  it("falls back to heuristics when the LLM keeps failing", async () => {
    const out = await enrichItem(fakeLlm(new Error("rate limited")), item);
    expect(out.source).toBe("fallback");
    expect(out.enrichment.area).toBe("backend");
    expect(out.enrichment.techs).toEqual(["dotnet"]);
    expect(out.error).toContain("rate limited");
  });
});

describe("fallbackEnrichment", () => {
  it("detects security items", () => {
    const f = fallbackEnrichment({ ...item, title: "Security release for CVE-2026-1234" });
    expect(f.kind).toBe("security");
    expect(f.importance).toBe(4);
  });
});
