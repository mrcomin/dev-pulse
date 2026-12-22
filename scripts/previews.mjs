// Turns the Worker's public preview URLs on or off: node scripts/previews.mjs on|off
// Used by the eval gate. Previews share production's database, so they must not stay reachable.
const want = process.argv[2];
const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account } = process.env;
if (!["on", "off"].includes(want) || !token || !account) {
  console.error("usage: node scripts/previews.mjs on|off (needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID)");
  process.exit(1);
}
const url = `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/dev-pulse/subdomain`;

async function call(method, body) {
  const r = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d?.success) throw new Error(`${method} subdomain: HTTP ${r.status} ${(d?.errors ?? []).map((e) => e.code).join(",")}`);
  return d.result;
}

const now = await call("GET");
// The same call controls the site itself: send its current state back unchanged.
if (typeof now.enabled !== "boolean") throw new Error("unexpected answer: no 'enabled' field");
const after = await call("POST", { enabled: now.enabled, previews_enabled: want === "on" });
if (after.previews_enabled !== (want === "on")) throw new Error("the setting did not change");
console.log(`Preview URLs: ${want} (site: ${after.enabled ? "on" : "off"})`);
