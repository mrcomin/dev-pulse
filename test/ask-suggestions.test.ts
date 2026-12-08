import { describe, expect, it } from "vitest";
import { detectAreas, detectTechs, detectWindowDays, validateAnswer, type ContextItem } from "../src/ask";
import { extractJson, parseLenient } from "../src/enrich";
import { AREAS } from "../src/taxonomy";
// @ts-expect-error plain JS module shared with the browser
import { STRINGS } from "../web/js/i18n.js";

const LANGS = ["pt-BR", "en"] as const;

describe("suggested questions are understood by retrieval", () => {
  for (const lang of LANGS) {
    const S = STRINGS[lang].ask;
    it(`every area suggestion maps to its area (${lang})`, () => {
      for (const a of AREAS) {
        const q = S.suggestArea(a.name[lang]);
        expect(detectAreas(q), q).toContain(a.id);
        expect(detectWindowDays(q)).toBe(7);
      }
    });
    it(`every tech suggestion maps to its tech (${lang})`, () => {
      for (const a of AREAS) for (const t of a.techs) {
        const q = S.suggestTech(t.name);
        expect(detectTechs(q), q).toContain(t.id);
      }
    });
  }
});

describe("lenient JSON from the model", () => {
  it("accepts raw line breaks inside strings (bullet lists)", () => {
    const raw = '{"answer": "Novidades:\n- Gemma 4 lançado [1]\n- MPS corrigido [2]", "used": [1, 2], "insufficient": false}';
    expect(() => JSON.parse(raw)).toThrow();
    const o = extractJson(`Here you go:\n${raw}`) as { answer: string };
    expect(o.answer.split("\n")).toHaveLength(3);
  });
  it("still rejects real garbage", () => {
    expect(() => parseLenient('{"answer": oops}')).toThrow();
  });
  it("keeps valid escapes untouched", () => {
    expect(parseLenient('{"a":"x\\"y\\n"}')).toEqual({ a: 'x"y\n' });
  });
});

describe("why an answer is not enough", () => {
  const items = [{ id: "a", title: "t", summary: "s", points: [], source: "src", url: "https://x", publishedAt: "2026-12-08" }] as unknown as ContextItem[];
  it("tells model refusals from uncited answers", () => {
    expect(validateAnswer({ answer: "nada", insufficient: true }, items).failure).toBe("model_insufficient");
    expect(validateAnswer({ answer: "fato sem fonte", insufficient: false }, items).failure).toBe("no_citations");
    expect(validateAnswer({ answer: "- fato [1]", insufficient: false }, items).failure).toBeUndefined();
  });
});
