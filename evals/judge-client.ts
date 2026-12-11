import type { JudgeOutcome } from "./judge-score";

/** POST /api/admin/judge with one retry on server errors. */
export async function callJudge(base: string, token: string, body: unknown): Promise<JudgeOutcome> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${base}/api/admin/judge`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(150_000),
    });
    if (res.ok) return (await res.json()) as JudgeOutcome;
    if (attempt >= 2 || res.status < 500) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
}
