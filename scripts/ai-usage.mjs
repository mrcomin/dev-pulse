// Real Workers AI usage, measured by Cloudflare (GraphQL Analytics, aiInferenceAdaptiveGroups),
// instead of estimates from the token counts the models report.
//
//   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node scripts/ai-usage.mjs [--days 7] [--need N] [--markdown] [--post URL]
//
//   --need N     exit 3 if the last 24 h + N neurons would go over the free allocation
//                (it behaves like a rolling 24-hour window: on 2026-12-09 the 07:00 run was refused
//                although that UTC day had used only 3.3k, because the previous 24 h had ~12k)
//   --markdown   print a summary table (for job summaries)
//   --post URL   send the per-day totals to DevPulse (POST URL/api/admin/usage, needs ADMIN_TOKEN)
const FREE = 10_000;
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i < 0 ? fallback : args[i + 1] ?? true;
};
const days = Math.min(30, Number(opt("--days", 7)) || 7);
const need = Number(opt("--need", 0)) || 0;
const token = process.env.CLOUDFLARE_API_TOKEN;
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!token || !account) {
  console.error("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required");
  process.exit(2);
}

const query = `query($a: String!, $since: Date!, $h: Time!) { viewer { accounts(filter: {accountTag: $a}) {
  byDay: aiInferenceAdaptiveGroups(limit: 500, filter: {date_geq: $since}, orderBy: [date_ASC]) {
    count dimensions { date modelId } sum { totalNeurons totalInputTokens totalOutputTokens } }
  last24h: aiInferenceAdaptiveGroups(limit: 100, filter: {datetimeHour_geq: $h}) {
    count dimensions { modelId } sum { totalNeurons } }
} } }`;
const now = Date.now();
const since = new Date(now - (days - 1) * 86_400_000).toISOString().slice(0, 10);
// Whole hours: the window starts at the hour 24 h ago (slightly over-counts, which is the safe side).
const h = new Date(Math.floor((now - 24 * 3_600_000) / 3_600_000) * 3_600_000).toISOString();

const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
  method: "POST",
  headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
  body: JSON.stringify({ query, variables: { a: account, since, h } }),
});
const body = await res.json();
if (!res.ok || body.errors?.length) {
  console.error(`GraphQL error: ${res.status} ${JSON.stringify(body.errors ?? body).slice(0, 300)}`);
  process.exit(2);
}
const acc = body.data.viewer.accounts[0] ?? { byDay: [], last24h: [] };
const byDay = acc.byDay
  .map((g) => ({
    date: g.dimensions.date,
    model: g.dimensions.modelId,
    calls: g.count,
    neurons: Math.round(g.sum.totalNeurons ?? 0),
    inputTokens: g.sum.totalInputTokens ?? 0,
    outputTokens: g.sum.totalOutputTokens ?? 0,
  }))
  .filter((r) => r.calls > 0);
const last24h = Math.round(acc.last24h.reduce((n, g) => n + (g.sum.totalNeurons ?? 0), 0));
const summary = { measuredAt: new Date(now).toISOString(), free: FREE, last24h, byDay };

if (args.includes("--markdown")) {
  const totals = new Map();
  for (const r of byDay) totals.set(r.date, (totals.get(r.date) ?? 0) + r.neurons);
  const short = (m) => m.split("/").pop();
  console.log(`### Workers AI usage (measured by Cloudflare)

**Last 24 h: ${last24h.toLocaleString("en")} of ${FREE.toLocaleString("en")} free neurons** (${Math.round((100 * last24h) / FREE)}%)

| Day (UTC) | Neurons | By model |
|---|---|---|
${[...totals.entries()].reverse().map(([d, n]) => `| ${d} | ${n.toLocaleString("en")} | ${byDay.filter((r) => r.date === d && r.neurons > 0).map((r) => `${short(r.model)} ${r.neurons} (${r.calls} calls)`).join(" · ") || "—"} |`).join("\n")}
`);
} else if (!args.includes("--post")) {
  console.log(JSON.stringify(summary, null, 2));
}

const post = opt("--post", null);
if (post) {
  const r = await fetch(`${String(post).replace(/\/$/, "")}/api/admin/usage`, {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.ADMIN_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ last24h, byDay }),
  });
  console.log(`usage posted: ${r.status}`);
  if (!r.ok) process.exitCode = 1;
}

if (need) {
  const left = FREE - last24h;
  if (need > left) {
    console.error(`Not enough Workers AI quota: last 24 h used ${last24h}, this needs ~${need}, ${left} left. Try again later.`);
    process.exit(3);
  }
  console.error(`Quota check ok: last 24 h used ${last24h}, needs ~${need}, ${left} left.`);
}
