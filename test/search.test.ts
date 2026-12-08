import { describe, expect, it } from "vitest";
import { normalize, queryTerms, rank, scoreDoc, toDoc } from "../src/search";

const row = (o: Partial<Parameters<typeof toDoc>[0]> & { id: string }) =>
  toDoc({ published_at: "2026-12-08T10:00:00Z", title_pt: "", title_en: "", summary_pt: "", summary_en: "", source_name: "Blog", techs: "[]", area: "backend", ...o });

describe("text search", () => {
  it("ignores accents and case, keeps tech punctuation", () => {
    expect(normalize("Atualização de SEGURANÇA no .NET e C#!")).toBe("atualizacao de seguranca no .net e c#");
    expect(queryTerms("  Segurança  segurança  .NET. c# a ")).toEqual(["seguranca", ".net", "c#"]);
    expect(queryTerms("x".repeat(200))[0]!.length).toBeLessThanOrEqual(80);
  });

  it("requires every word and ranks title matches first, then newer", () => {
    const docs = [
      row({ id: "summary", summary_pt: "Correção de segurança no Redis", published_at: "2026-12-08T12:00:00Z" }),
      row({ id: "title-old", title_pt: "Atualização de segurança do Redis 8.12.2", published_at: "2026-12-01T00:00:00Z" }),
      row({ id: "title-new", title_en: "Redis security update", published_at: "2026-12-07T00:00:00Z" }),
      row({ id: "other", title_pt: "Redis 9 lançado" }),
    ];
    expect(rank(docs, queryTerms("redis seguranca"))).toEqual(["title-old", "summary"]);
    expect(rank(docs, queryTerms("redis security"))).toEqual(["title-new"]);
    expect(rank(docs, queryTerms("redis"))[0]).toBe("other"); // newest of the title matches
  });

  it("finds news by technology and area names, in both languages", () => {
    const d = row({ id: "a", title_en: "New preview", techs: '["dotnet"]', area: "security" });
    expect(scoreDoc(d, queryTerms(".NET"))).toBeGreaterThan(0);
    expect(scoreDoc(d, queryTerms("segurança"))).toBeGreaterThan(0);
    expect(scoreDoc(d, queryTerms("security"))).toBeGreaterThan(0);
    expect(scoreDoc(d, queryTerms("kotlin"))).toBe(0);
  });

  it("does not match inside words for short terms", () => {
    const d = row({ id: "a", title_en: "Django release", summary_en: "algorithm" });
    expect(scoreDoc(d, queryTerms("go"))).toBe(0);
    expect(scoreDoc(d, queryTerms("django"))).toBeGreaterThan(0);
  });

  it("treats regex characters in the query as text", () => {
    const d = row({ id: "a", title_en: "C++ 26 news" });
    expect(() => rank([d], queryTerms("c++ (.*"))).not.toThrow();
    expect(rank([d], queryTerms("c++"))).toEqual(["a"]);
  });
});
