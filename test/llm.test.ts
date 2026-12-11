import { describe, expect, it } from "vitest";
import { createLlm, DEFAULT_MODELS, extractText, isModelGone, isRetryLater, parseModels, RetryLaterError } from "../src/llm";
import { enrichItem } from "../src/enrich";
import { Budget, stepForMinute } from "../src/pipeline";

/** Fake Workers AI binding: per-model behavior, records the calls it receives. */
function fakeAi(behavior: Record<string, () => unknown>) {
  const calls: string[] = [];
  const ai = {
    async run(model: string) {
      calls.push(model);
      const b = behavior[model];
      if (!b) throw new Error(`5007: No such model ${model}`);
      return b();
    },
  };
  return { ai: ai as unknown as Ai, calls };
}

const good = JSON.stringify({
  relevant: true, area: "backend", techs: ["dotnet"], kind: "release", importance: 4,
  title_pt: "Nova versão do .NET", title_en: "New .NET release",
  summary_pt: "Traz melhorias de desempenho.", summary_en: "Brings performance improvements.",
  points_pt: ["Mais rápido", "Menos memória"], points_en: ["Faster", "Less memory"],
  impact_pt: "Vale atualizar em breve.", impact_en: "Worth upgrading soon.",
});
const item = { title: ".NET 11", snippet: "perf", url: "https://a.dev/x", sourceName: ".NET Blog", hintArea: "backend", hintTechs: ["dotnet"] };

describe("model fallback", () => {
  it("skips a deprecated model and remembers it", async () => {
    const { ai, calls } = fakeAi({
      "@cf/old": () => {
        throw new Error("5028: @cf/old was deprecated on 2026-11-20.");
      },
      "@cf/new": () => ({ response: good }),
    });
    const llm = createLlm({ AI: ai, LLM_MODEL: "@cf/old,@cf/new" });
    expect((await llm.chat([])).model).toBe("@cf/new");
    await llm.chat([]);
    expect(calls).toEqual(["@cf/old", "@cf/new", "@cf/new"]);
  });

  it("moves to the next model when one is too slow (e.g. a reasoning model thinking)", async () => {
    const { ai, calls } = fakeAi({
      "@cf/slow": () => new Promise((r) => setTimeout(() => r({ response: good }), 500)),
      "@cf/fast": () => ({ response: good }),
    });
    const llm = createLlm({ AI: ai, LLM_MODEL: "@cf/slow,@cf/fast" }, undefined, 50);
    expect((await llm.chat([])).model).toBe("@cf/fast");
    expect(calls).toEqual(["@cf/slow", "@cf/fast"]);
  });

  it("asks reasoning models not to think, and sends nothing extra to other models", async () => {
    const seen: Record<string, Record<string, unknown>> = {};
    const ai = { run: async (m: string, i: Record<string, unknown>) => ((seen[m] = i), { response: good }) } as unknown as Ai;
    await createLlm({ AI: ai, LLM_MODEL: "@cf/google/gemma-4-26b-a4b-it" }).chat([]);
    await createLlm({ AI: ai, LLM_MODEL: "@cf/mistralai/mistral-small-3.1-24b-instruct" }).chat([]);
    expect(seen["@cf/google/gemma-4-26b-a4b-it"]!.chat_template_kwargs).toEqual({ enable_thinking: false });
    // Mistral rejects chat_template_kwargs (error 8007): found by the production evals.
    expect(seen["@cf/mistralai/mistral-small-3.1-24b-instruct"]).not.toHaveProperty("chat_template_kwargs");
    expect(seen["@cf/mistralai/mistral-small-3.1-24b-instruct"]).not.toHaveProperty("reasoning_effort");
  });

  it("talks to gpt-oss (the backup) in the Responses API shape, with low reasoning effort", async () => {
    let seen: Record<string, unknown> = {};
    const ai = {
      run: async (_m: string, i: Record<string, unknown>) => (
        (seen = i), { output: [{ type: "reasoning", content: [{ text: "…" }] }, { type: "message", content: [{ text: '{"ok":true}' }] }], usage: { input_tokens: 10, output_tokens: 5 } }
      ),
    } as unknown as Ai;
    const res = await createLlm({ AI: ai, LLM_MODEL: "@cf/openai/gpt-oss-20b" }).chat([{ role: "user", content: "hi" }], { maxTokens: 300 });
    expect(seen).toMatchObject({ input: [{ role: "user", content: "hi" }], max_output_tokens: 300, reasoning: { effort: "low" } });
    expect(seen).not.toHaveProperty("messages");
    expect(res.text).toBe('{"ok":true}');
    expect([res.inputTokens, res.outputTokens]).toEqual([10, 5]);
  });

  it("uses Gemma first and gpt-oss as the backup by default", () => {
    expect(DEFAULT_MODELS).toEqual(["@cf/google/gemma-4-26b-a4b-it", "@cf/openai/gpt-oss-20b"]);
  });

  it("fails when every model is gone", async () => {
    const { ai } = fakeAi({});
    await expect(createLlm({ AI: ai, LLM_MODEL: "@cf/a,@cf/b" }).chat([])).rejects.toThrow(/no LLM model available/);
  });

  it("uses the built-in defaults when LLM_MODEL is empty", () => {
    expect(parseModels("")[0]).toBe("@cf/google/gemma-4-26b-a4b-it");
  });
});

describe("temporary limits", () => {
  it("turns subrequest/quota errors into RetryLaterError", async () => {
    const { ai } = fakeAi({
      "@cf/m": () => {
        throw new Error("Too many subrequests by single Worker invocation.");
      },
    });
    await expect(createLlm({ AI: ai, LLM_MODEL: "@cf/m" }).chat([])).rejects.toBeInstanceOf(RetryLaterError);
  });

  it("enrichItem re-throws it so the item stays pending", async () => {
    const llm = { chat: async () => { throw new RetryLaterError("4006: daily neurons exhausted"); } };
    await expect(enrichItem(llm, item)).rejects.toBeInstanceOf(RetryLaterError);
  });

  it("does not repeat a call that failed for another reason", async () => {
    let n = 0;
    const llm = { chat: async () => { n++; throw new Error("boom"); } };
    const out = await enrichItem(llm, item);
    expect(out.source).toBe("fallback");
    expect(n).toBe(1);
  });

  it("classifies messages", () => {
    expect(isModelGone("5028: x was deprecated")).toBe(true);
    expect(isRetryLater("Too many subrequests by single Worker invocation")).toBe(true);
    expect(isRetryLater("AiError: 3036: account limited")).toBe(true);
    expect(isRetryLater("invalid JSON")).toBe(false);
  });
});

describe("response shapes", () => {
  it("reads classic, OpenAI-style and reasoning outputs", () => {
    expect(extractText({ response: "hi" })).toBe("hi");
    expect(extractText({ choices: [{ message: { content: "hey" } }] })).toBe("hey");
    expect(extractText({ response: "<think>{nope}</think>{\"a\":1}" })).toBe('{"a":1}');
    expect(extractText({ response: { a: 1 } })).toBe('{"a":1}');
    // Responses API (gpt-oss): reasoning items are skipped, only the message text is kept.
    expect(extractText({ output: [{ type: "reasoning", content: [{ text: "thinking" }] }, { type: "message", content: [{ text: '{"b":2}' }] }] })).toBe('{"b":2}');
  });
});

describe("budget and schedule", () => {
  it("tracks spending", () => {
    const b = new Budget(45);
    b.spend(16);
    b.spend();
    expect(b.remaining).toBe(28);
  });

  it("maps cron minutes to steps", () => {
    expect(stepForMinute(0)).toEqual({ slice: 0, label: "ingest:0+enrich" });
    expect(stepForMinute(20)).toEqual({ slice: 2, label: "ingest:2+enrich" });
    expect(stepForMinute(50)).toEqual({ slice: null, label: "enrich" });
  });
});
