import { describe, expect, it } from "vitest";
import { handleApi } from "../src/api";
import { retrieve, buildAskMessages } from "../src/ask";
import { EMBED_DIMENSIONS } from "../src/dedup";
import { newsNow } from "../src/now";
import type { Env } from "../src/pipeline";
import { addItem, createD1 } from "./d1";

/** The project was paused 200 days ago: far outside every period of the site. */
const FROZEN_AT = new Date(Date.now() - 200 * 86_400_000).toISOString();
const before = (days: number) => new Date(Date.parse(FROZEN_AT) - days * 86_400_000).toISOString();
const setup = (extra: Partial<Env>) => {
  const { db, sqlite } = createD1();
  for (const [id, days] of [["last-day", 0.5], ["last-week", 5], ["last-month", 20], ["older", 60]] as const)
    addItem(sqlite, { id, status: "done", relevant: 1, area: "backend", techs: '["nodejs"]', kind: "news", importance: 3, enrich_source: "llm",
      title_en: `Node ${id}`, title_pt: `Node ${id}`, summary_en: "s", summary_pt: "s", published_at: before(days), fetched_at: before(days) });
  return { DB: db, ...extra } as unknown as Env;
};
let n = 0;
const get = async (env: Env, path: string, origin = `https://frozen${++n}.test`) => {
  const r = await handleApi(new Request(origin + path), env, { waitUntil() {} } as unknown as ExecutionContext);
  return { status: r.status, body: (await r.json()) as { items?: { id: string }[]; frozenAt?: string | null; ok?: boolean; paused?: boolean } };
};
const ids = async (env: Env, path: string) => (await get(env, path)).body.items!.map((i) => i.id);

describe("while the project is paused", () => {
  it("every period counts from the last edition", async () => {
    const env = setup({ FROZEN_AT });
    expect(await ids(env, "/api/items?days=1")).toEqual(["last-day"]);
    expect(await ids(env, "/api/items")).toEqual(["last-day", "last-week"]);
    expect(await ids(env, "/api/items?days=30&areas=backend")).toEqual(["last-day", "last-week", "last-month"]);
    expect(await ids(env, "/api/search?q=node")).toHaveLength(3);
    expect((await get(env, "/api/taxonomy")).body.frozenAt).toBe(FROZEN_AT);
  });

  it("questions are answered from the last edition too", async () => {
    const env = setup({ FROZEN_AT, AI: { run: async () => ({ data: [Array(EMBED_DIMENSIONS).fill(0.1)] }) } as unknown as Ai, VECTORS: { query: async () => ({ matches: [] }) } as unknown as Vectorize });
    expect((await retrieve(env as never, "what came out today?", "en")).items.map((i) => i.id)).toEqual(["last-day"]);
    expect(buildAskMessages("q", "en", [], newsNow(env))[1]!.content).toContain(`Today: ${FROZEN_AT.slice(0, 10)}`);
  });

  it("the monitor sees a paused site as healthy, and a running one without runs as broken", async () => {
    expect(await get(setup({ FROZEN_AT }), "/api/health")).toMatchObject({ status: 200, body: { ok: true, paused: true } });
    expect((await get(setup({}), "/api/health")).status).toBe(503);
  });

  it("without FROZEN_AT, or with an invalid or future one, the real clock is used", async () => {
    for (const value of [undefined, "", "soon", "2999-01-01T00:00:00Z"]) expect(Math.abs(newsNow({ FROZEN_AT: value }) - Date.now())).toBeLessThan(1000);
    expect(await ids(setup({}), "/api/items?days=30")).toEqual([]);
  });
});
