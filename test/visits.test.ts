import { describe, expect, it } from "vitest";
import { HitInput, referrerName } from "../src/visits";

describe("visit counter", () => {
  it("reduces referrers to a site name and never keeps the URL", () => {
    expect(referrerName("https://www.linkedin.com/feed/update/urn:li:activity:123", "dev-pulse.mrclab.workers.dev")).toBe("linkedin");
    expect(referrerName("https://lnkd.in/abc", "x")).toBe("linkedin");
    expect(referrerName("https://github.com/mrcomin/dev-pulse", "x")).toBe("github");
    expect(referrerName("https://www.google.com.br/", "x")).toBe("google");
    expect(referrerName("https://matheuscomin.pages.dev/cases/devpulse-ai-agent.html", "x")).toBe("portfolio");
    expect(referrerName("https://evil.example/?token=secret", "x")).toBe("other");
    expect(referrerName("https://dev-pulse.mrclab.workers.dev/#/quality", "dev-pulse.mrclab.workers.dev")).toBe("direct");
    expect(referrerName(undefined, "x")).toBe("direct");
    expect(referrerName("not a url", "x")).toBe("other");
    expect(referrerName("https://notlinkedin.com/", "x")).toBe("other");
  });

  it("accepts only known pages", () => {
    expect(HitInput.safeParse({ page: "quality" }).success).toBe(true);
    expect(HitInput.safeParse({ page: "admin" }).success).toBe(false);
    expect(HitInput.safeParse({ page: "home", ref: "x".repeat(600) }).success).toBe(false);
  });
});
