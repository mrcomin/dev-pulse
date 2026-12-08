import { describe, expect, it } from "vitest";
import { checkSubmission, hashIp, MIN_FILL_MS, waitlistCsv } from "../src/waitlist";

const base = { email: "Dev@Example.com ", consent: true, elapsedMs: MIN_FILL_MS + 1000 };

describe("waitlist validation", () => {
  it("accepts a normal submission and normalizes the e-mail", () => {
    const v = checkSubmission({ ...base, techs: ["dotnet", "nope", "dotnet"], channel: "telegram" });
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.data.email).toBe("dev@example.com");
      expect(v.data.techs).toEqual(["dotnet"]);
      expect(v.data.channel).toBe("telegram");
    }
  });

  it("rejects invalid e-mails and unknown options", () => {
    for (const bad of [
      { ...base, email: "not-an-email" },
      { ...base, email: `${"a".repeat(250)}@x.io` },
      { ...base, channel: "sms" },
      { ...base, source: "<script>" },
      null,
      "string",
    ]) {
      const v = checkSubmission(bad);
      expect(v.ok).toBe(false);
      if (!v.ok) expect(v.status).toBe(400);
    }
  });

  it("requires consent to join, but not to leave", () => {
    expect(checkSubmission({ ...base, consent: false }).ok).toBe(false);
    expect(checkSubmission({ ...base, consent: false, action: "leave" }).ok).toBe(true);
  });

  it("silently drops bots (honeypot or submitted too fast)", () => {
    for (const bot of [{ ...base, website: "http://spam.example" }, { ...base, elapsedMs: 300 }]) {
      const v = checkSubmission(bot);
      expect(v.ok).toBe(false);
      if (!v.ok) {
        expect(v.silent).toBe(true);
        expect(v.status).toBe(200); // the bot sees "success" and learns nothing
      }
    }
  });
});

describe("privacy", () => {
  it("hashes IPs with a key: stable, not reversible, different per key", async () => {
    const a = await hashIp("203.0.113.7", "key-1");
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(a).not.toContain("203");
    expect(await hashIp("203.0.113.7", "key-1")).toBe(a);
    expect(await hashIp("203.0.113.7", "key-2")).not.toBe(a);
  });

  it("CSV export neutralizes spreadsheet formulas", async () => {
    const db = {
      prepare: () => ({
        all: async () => ({
          results: [{ email: "=HYPERLINK(\"http://x\")@a.io", channel: "email", audience: "team", techs: '["dotnet"]', lang: "en", source: "home", created_at: "2026-12-08" }],
        }),
      }),
    } as unknown as D1Database;
    const csv = await waitlistCsv(db);
    expect(csv.split("\n")[1]!.startsWith(`"'=HYPERLINK`)).toBe(true);
  });
});
