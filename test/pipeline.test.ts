import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_ATTEMPTS, runStep, type Env } from "../src/pipeline";
import { retrieve } from "../src/ask";
import { EMBED_DIMENSIONS } from "../src/dedup";
import { addItem, createD1 } from "./d1";

const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
const GOOD = JSON.stringify({
  relevant: true, area: "backend", techs: [], kind: "news", importance: 3,
  title_pt: "Título bom", title_en: "Good title", summary_pt: "Um resumo em português.", summary_en: "A summary in English.",
  points_pt: ["um ponto", "dois pontos"], points_en: ["one point", "two points"],
  impact_pt: "Nada a fazer agora.", impact_en: "Nothing to do now.",
});

/** github.com items are never fetched, so these tests make no network call. */
const pending = (id: string, extra: Record<string, unknown> = {}) => ({ id, url: `https://github.com/x/${id}`, ...extra });
const envWith = (db: D1Database, run: (input: string) => Promise<unknown>, extra: Partial<Env> = {}) =>
  ({
    DB: db, LLM_MODEL: "m1,m2",
    AI: { run: async (_m: string, p: { messages?: { content: string }[] }) => run(p.messages?.[1]?.content ?? "") },
    ...extra,
  }) as unknown as Env;

describe("vector retention", () => {
  it("removes a large backlog without exceeding D1's parameter limit", async () => {
    const { db, sqlite } = createD1();
    for (let i = 0; i < 150; i++) addItem(sqlite, { id: `old${i}`, status: "done", relevant: 1, published_at: daysAgo(40), embedded_at: daysAgo(40) });
    const deleteByIds = vi.fn(async (_ids: string[]) => undefined);
    const env = envWith(db, async () => ({}), { VECTORS: { deleteByIds } as unknown as Vectorize });
    const left = () => sqlite.prepare("SELECT COUNT(*) AS n FROM items WHERE vector_deleted_at IS NULL").all()[0]!.n;

    await runStep(env, null, "enrich");
    expect(left()).toBe(60);
    await runStep(env, null, "enrich");
    expect(left()).toBe(0);
    expect(deleteByIds.mock.calls.flatMap(([ids]) => ids)).toHaveLength(150);
  });
});

describe("an item that always times out", () => {
  const slow = async (input: string) => {
    if (input.includes("Raw slow")) throw new Error("LLM call timed out after 45000 ms");
    return { response: GOOD };
  };
  const status = (sqlite: ReturnType<typeof createD1>["sqlite"], id: string) =>
    sqlite.prepare("SELECT status, attempts, enrich_source, title_en FROM items WHERE id = ?").all(id)[0]!;

  it("goes behind the others and is finally published without the AI", async () => {
    const { db, sqlite } = createD1();
    addItem(sqlite, pending("slow", { published_at: daysAgo(0) })); // newest, so it is picked first
    addItem(sqlite, pending("ok", { published_at: daysAgo(1) }));
    const env = envWith(db, slow);

    await runStep(env, null, "enrich");
    expect(status(sqlite, "slow")).toMatchObject({ status: "pending", attempts: 1 });
    await runStep(env, null, "enrich");
    expect(status(sqlite, "ok")).toMatchObject({ status: "done", enrich_source: "llm" });
    for (let i = 2; i < MAX_ATTEMPTS; i++) await runStep(env, null, "enrich");
    expect(status(sqlite, "slow")).toMatchObject({ status: "done", enrich_source: "fallback" });
  });

  it("keeps the existing brief when the item was already published", async () => {
    const { db, sqlite } = createD1();
    addItem(sqlite, pending("slow", { status: "refresh", enrich_source: "llm", title_en: "Old brief" }));
    for (let i = 0; i < MAX_ATTEMPTS; i++) await runStep(envWith(db, slow), null, "enrich");
    expect(status(sqlite, "slow")).toMatchObject({ status: "done", enrich_source: "llm", title_en: "Old brief" });
  });

  it("does not count an attempt when the quota is used up", async () => {
    const { db, sqlite } = createD1();
    addItem(sqlite, pending("a"));
    const env = envWith(db, async () => { throw new Error("4006: daily free allocation of neurons used up"); });
    for (let i = 0; i < 4; i++) await runStep(env, null, "enrich");
    expect(status(sqlite, "a")).toMatchObject({ status: "pending", attempts: 0 });
  });
});

describe("retrieval for a period", () => {
  const setup = () => {
    const { db, sqlite } = createD1();
    const item = (id: string, days: number, importance: number) =>
      addItem(sqlite, { id, status: "done", relevant: 1, area: "backend", techs: "[]", importance, published_at: daysAgo(days),
        title_en: id, title_pt: id, summary_en: "s", summary_pt: "s" });
    for (let i = 0; i < 15; i++) item(`old${i}`, 20, 5);
    item("today-minor", 0.2, 2);
    item("today-major", 0.3, 5);
    const env = {
      DB: db,
      AI: { run: async () => ({ data: [Array(EMBED_DIMENSIONS).fill(0.1)] }) } as unknown as Ai,
      // Everything the semantic search finds is outside "today".
      VECTORS: { query: async () => ({ matches: Array.from({ length: 15 }, (_, i) => ({ id: `old${i}`, score: 0.6 })) }) } as unknown as Vectorize,
    };
    return env;
  };

  it("answers 'what came out today?' with today's news, most important first", async () => {
    const { items } = await retrieve(setup(), "O que saiu hoje?", "pt-BR");
    expect(items.map((i) => i.id)).toEqual(["today-major", "today-minor"]);
  });

  it("does not pad a question without a period that already has matches", async () => {
    const { items } = await retrieve(setup(), "how do I bake bread?", "en");
    expect(items.every((i) => i.id.startsWith("old"))).toBe(true);
  });

  it("does not pad a question about a technology", async () => {
    const { items } = await retrieve(setup(), "novidades de React hoje?", "pt-BR");
    expect(items).toEqual([]);
  });
});

describe("the record of a step", () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  /** The database refuses the final write `failures` times. */
  const flaky = (failures: number) => {
    const { db, sqlite } = createD1();
    let left = failures;
    const wrapped = {
      batch: (s: D1PreparedStatement[]) => db.batch(s),
      prepare: (q: string) => {
        if (q.startsWith("UPDATE runs") && left-- > 0) throw new Error("D1_ERROR: Network connection lost.");
        return db.prepare(q);
      },
    } as unknown as D1Database;
    return { env: envWith(wrapped, async () => ({ response: GOOD })), sqlite };
  };
  const row = (sqlite: ReturnType<typeof createD1>["sqlite"]) => sqlite.prepare("SELECT finished_at, error FROM runs").all()[0]!;

  it("survives a short database failure and says why it was repeated", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { env, sqlite } = flaky(2);
    const step = runStep(env, null, "enrich");
    await vi.runAllTimersAsync();
    await step;
    expect(row(sqlite).finished_at).not.toBeNull();
    expect(row(sqlite).error).toMatch(/^deferred: .*Network connection lost/);
  });

  it("still fails when the database stays down", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const step = expect(runStep(flaky(99).env, null, "enrich")).rejects.toThrow("Network connection lost");
    await vi.runAllTimersAsync();
    await step;
  });
});
