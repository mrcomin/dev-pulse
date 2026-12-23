// How Cloudflare saw the last scheduled steps: result and CPU time (GraphQL Analytics).
// A step that never finishes leaves no error in our own database, so this is where the reason is.
//
//   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node scripts/cron-status.mjs [--hours 26]
const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account } = process.env;
if (!token || !account) {
  console.error("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required");
  process.exit(2);
}
const i = process.argv.indexOf("--hours");
const hours = Math.min(72, (i > 0 && Number(process.argv[i + 1])) || 26);
const query = `query($a: String!, $since: Time!) { viewer { accounts(filter: {accountTag: $a}) {
  workersInvocationsScheduled(limit: 200, filter: {datetime_geq: $since, scriptName: "dev-pulse"}, orderBy: [datetime_ASC]) {
    datetime scheduledDatetime status cpuTimeUs } } } }`;
const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
  method: "POST",
  headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
  body: JSON.stringify({ query, variables: { a: account, since: new Date(Date.now() - hours * 3_600_000).toISOString() } }),
});
const body = await res.json();
if (!res.ok || body.errors?.length) {
  console.error(`GraphQL error: ${res.status} ${JSON.stringify(body.errors ?? body).slice(0, 300)}`);
  process.exit(2);
}
const rows = body.data.viewer.accounts[0]?.workersInvocationsScheduled ?? [];
console.log("| Scheduled for (UTC) | Result | CPU ms |\n|---|---|---|");
for (const r of rows) console.log(`| ${r.scheduledDatetime.slice(0, 16)} | ${r.status} | ${Math.round(r.cpuTimeUs / 1000)} |`);
