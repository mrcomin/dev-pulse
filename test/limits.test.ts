import { describe, expect, it, vi } from "vitest";
import { ASK_LIMITS, handleApi } from "../src/api";
import { networkKey } from "../src/net";
import type { Env } from "../src/pipeline";
import { RATE_LIMIT } from "../src/waitlist";
import { MAX_HITS_PER_NETWORK_PER_DAY, MAX_HITS_PER_VISITOR_PER_DAY } from "../src/visits";
import { addItem, createD1 } from "./d1";

const TOKEN = "t".repeat(40);
const pendingWork: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => pendingWork.push(p) } as unknown as ExecutionContext;
const settle = () => Promise.all(pendingWork.splice(0));
const post = (path: string, body: unknown, ip: string, ua = "Mozilla/5.0") =>
  new Request(`https://site.test${path}`, {
    method: "POST", body: JSON.stringify(body),
    headers: { "content-type": "application/json", "cf-connecting-ip": ip, "user-agent": ua },
  });
const limiter = (max: number) => {
  const used = new Map<string, number>();
  return { limit: vi.fn(async ({ key }: { key: string }) => { used.set(key, (used.get(key) ?? 0) + 1); return { success: used.get(key)! <= max }; }) } as unknown as RateLimit;
};
const count = (sqlite: ReturnType<typeof createD1>["sqlite"], sql: string) => Number(Object.values(sqlite.prepare(sql).all()[0]!)[0]);

describe("network key", () => {
  it("keeps IPv4 and groups an IPv6 /64", () => {
    expect(networkKey("203.0.113.7")).toBe("203.0.113.7");
    expect(networkKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(networkKey("2001:db8:1:2::1")).toBe("2001:db8:1:2::/64");
    expect(networkKey("2001:0DB8:0001:0002:ffff:ffff:ffff:ffff")).toBe("2001:db8:1:2::/64");
    expect(networkKey("2001:db8:1:3::1")).not.toBe(networkKey("2001:db8:1:2::1"));
    expect(networkKey("::1")).toBe("0:0:0:0::/64");
    expect(networkKey(null)).toBe("unknown");
  });
});

describe("limits that hold under parallel requests and rotating IPv6 addresses", () => {
  it("waitlist: 5 attempts an hour per network", async () => {
    const { db, sqlite } = createD1();
    const env = { DB: db, ADMIN_TOKEN: TOKEN } as unknown as Env;
    const res = await Promise.all(Array.from({ length: 20 }, (_, i) =>
      handleApi(post("/api/waitlist", { email: `p${i}@example.com`, consent: true, elapsedMs: 5000 }, `2001:db8:1:2::${i + 1}`), env, ctx)));
    expect(res.filter((r) => r.status === 200)).toHaveLength(RATE_LIMIT.max);
    expect(res.filter((r) => r.status === 429)).toHaveLength(20 - RATE_LIMIT.max);
    expect(count(sqlite, "SELECT COUNT(*) FROM waitlist")).toBe(RATE_LIMIT.max);
  });

  it("ask: per network, then the daily total", async () => {
    const { db, sqlite } = createD1();
    const env = { DB: db, ADMIN_TOKEN: TOKEN, ASK_DAILY_LIMIT: "12", AI: { run: async () => ({ data: [] }) } } as unknown as Env;
    const ask = (i: number, ip: string) =>
      handleApi(post("/api/ask", { question: `question number ${i}?`, lang: "en" }, ip), env, ctx).then(async (r) => ({ status: r.status, body: (await r.json()) as { error?: string } }));
    const first = await Promise.all(Array.from({ length: 15 }, (_, i) => ask(i, `2001:db8:1:2::${i + 1}`)));
    expect(first.filter((r) => r.status === 200)).toHaveLength(ASK_LIMITS.perIpPerHour);
    expect(first.filter((r) => r.body.error === "rate_limited")).toHaveLength(15 - ASK_LIMITS.perIpPerHour);
    const second = await Promise.all(Array.from({ length: 5 }, (_, i) => ask(100 + i, "198.51.100.1")));
    expect(second.filter((r) => r.status === 200)).toHaveLength(2);
    expect(second.filter((r) => r.body.error === "daily_limit")).toHaveLength(3);
    expect(count(sqlite, "SELECT COUNT(*) FROM ask_usage")).toBe(12);
  });
});

describe("fake page views", () => {
  const hit = (env: Env, ip: string, ua: string) => handleApi(post("/api/hit", { page: "home" }, ip, ua), env, ctx);

  it("one network can't pass its daily cap by changing the user agent, and then writes nothing", async () => {
    const { db, sqlite } = createD1();
    const env = { DB: db, ADMIN_TOKEN: TOKEN } as unknown as Env;
    for (let i = 0; i < MAX_HITS_PER_NETWORK_PER_DAY + 50; i++) await hit(env, "203.0.113.7", `Mozilla ${i}`);
    await settle();
    expect(count(sqlite, "SELECT SUM(views) FROM visits")).toBe(MAX_HITS_PER_NETWORK_PER_DAY);
    const before = count(sqlite, "SELECT total_changes()");
    await hit(env, "203.0.113.7", "Mozilla new");
    await settle();
    expect(count(sqlite, "SELECT total_changes()")).toBe(before);
    await hit(env, "198.51.100.1", "Mozilla"); // another network still counts
    await settle();
    expect(count(sqlite, "SELECT SUM(views) FROM visits")).toBe(MAX_HITS_PER_NETWORK_PER_DAY + 1);
  });

  it("counts a visitor once and caps one browser", async () => {
    const { db, sqlite } = createD1();
    const env = { DB: db, ADMIN_TOKEN: TOKEN } as unknown as Env;
    for (let i = 0; i < MAX_HITS_PER_VISITOR_PER_DAY + 5; i++) await hit(env, "203.0.113.7", "Mozilla");
    await settle();
    expect(sqlite.prepare("SELECT SUM(views) AS views, SUM(visitors) AS visitors FROM visits").all()[0]).toMatchObject({ views: MAX_HITS_PER_VISITOR_PER_DAY, visitors: 1 });
  });

  it("a burst is dropped quietly before the database", async () => {
    const { db, sqlite } = createD1();
    const env = { DB: db, ADMIN_TOKEN: TOKEN, WRITE_LIMIT: limiter(3) } as unknown as Env;
    const res = [];
    for (let i = 0; i < 10; i++) res.push(await hit(env, "203.0.113.7", "Mozilla"));
    await settle();
    expect(res.every((r) => r.status === 204)).toBe(true);
    expect(count(sqlite, "SELECT SUM(views) FROM visits")).toBe(3);
  });
});

describe("search and list", () => {
  const get = (env: Env, path: string, origin: string) => handleApi(new Request(`${origin}${path}`, { headers: { "cf-connecting-ip": "203.0.113.7" } }), env, ctx);
  const setup = (extra: Partial<Env> = {}) => {
    const { db, sqlite } = createD1();
    addItem(sqlite, { id: "a", status: "done", area: "backend", techs: "[]", kind: "news", importance: 3, title_en: "Node news", title_pt: "Node", summary_en: "x", summary_pt: "x", enrich_source: "llm" });
    const prepare = vi.spyOn(db, "prepare");
    return { env: { DB: db, ...extra } as unknown as Env, corpusReads: () => prepare.mock.calls.filter(([q]) => q.includes("LIMIT 3000")).length };
  };

  it("reads the month once for many different searches", async () => {
    const { env, corpusReads } = setup();
    for (const q of ["node", "react", "rust", "news"]) expect((await get(env, `/api/search?q=${q}`, "https://one.test")).status).toBe(200);
    const found = (await (await get(env, "/api/search?q=node", "https://one.test")).json()) as { items: { id: string }[] };
    expect(found.items.map((i) => i.id)).toEqual(["a"]);
    expect(corpusReads()).toBe(1);
  });

  it("filters without a new query per combination, with the same results as before", async () => {
    const { db, sqlite } = createD1();
    const old = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const add = (id: string, area: string, techs: string[], extra = {}) => addItem(sqlite, {
      id, status: "done", area, techs: JSON.stringify(techs), kind: "news", importance: 3,
      title_en: id, title_pt: id, summary_en: "x", summary_pt: "x", enrich_source: "llm", ...extra });
    add("node", "backend", ["nodejs"]);
    add("react", "frontend", ["react", "typescript"], { published_at: new Date(Date.now() - 3_600_000).toISOString() });
    add("vue", "frontend", ["vue"], { published_at: old });
    add("copy", "backend", ["nodejs"], { cluster_id: "node" });
    add("waiting", "backend", ["nodejs"], { status: "pending" });
    const prepare = vi.spyOn(db, "prepare");
    const env = { DB: db } as unknown as Env;
    const ids = async (query: string) => ((await (await get(env, `/api/items?${query}`, "https://five.test")).json()) as { items: { id: string }[] }).items.map((i) => i.id);

    expect(await ids("areas=frontend")).toEqual(["react", "vue"]);
    expect(await ids("techs=typescript,nodejs")).toEqual(["node", "react"]);
    expect(await ids("areas=frontend&techs=vue")).toEqual(["vue"]);
    expect(await ids("areas=security")).toEqual([]);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(await ids("days=1")).toEqual(["node", "react"]);
    expect(await ids("areas=frontend&days=1")).toEqual(["react"]);
    expect(prepare).toHaveBeenCalledTimes(3);
  });

  it("answers 429 to a burst, and works when the limiter is broken", async () => {
    const { env } = setup({ READ_LIMIT: limiter(2) });
    const codes = [];
    for (const p of ["/api/search?q=aa", "/api/items?days=1", "/api/search?q=cc", "/api/items?days=30"]) codes.push((await get(env, p, "https://two.test")).status);
    expect(codes).toEqual([200, 200, 429, 429]);
    const broken = setup({ READ_LIMIT: { limit: async () => { throw new Error("down"); } } as unknown as RateLimit });
    expect((await get(broken.env, "/api/items", "https://three.test")).status).toBe(200);
  });

  it("only successful public reads may be stored by a shared cache", async () => {
    const { env } = setup({ READ_LIMIT: limiter(0), ADMIN_TOKEN: TOKEN });
    for (const p of ["/api/items", "/api/health", "/api/admin/health", "/api/nothing"]) {
      const r = await get(env, p, "https://four.test");
      expect(r.headers.get("cache-control"), p).toBe("no-store");
    }
  });
});
