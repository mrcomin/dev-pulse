# Security

DevPulse is a small public site. Even so, it is built as if someone will try to break it. This page lists what could go wrong and what stops it.

## Reporting a vulnerability

Please use **GitHub → Security → Report a vulnerability** (private vulnerability reporting) instead of opening a public issue.

## What an attacker can touch

| Surface | Who can reach it |
|---|---|
| `GET /api/items`, `/api/search`, `/api/taxonomy`, `/api/health` (status and kind of problem, no messages), `/api/stats` (aggregates only, cached 10 min) | Anyone |
| `GET /pt/n/:id`, `/en/n/:id`, `/feed.xml`, `/en/feed.xml`, `/sitemap.xml` | Anyone |
| `POST /api/ask`, `/api/waitlist`, `/api/hit` (page-view counter) | Anyone, within the limits below |
| `/api/admin/*` (manual runs, eval endpoints, eval history writes, detailed health, waitlist, visits) | Holder of `ADMIN_TOKEN` |
| The eval endpoints only (run the AI on a given text, record scores and usage) | Holder of `EVAL_TOKEN` |
| PR preview versions (eval gate) | Created only for PRs from this repository, never from forks. They use the production database, so their public URLs exist only while the gate runs |
| Feed content (RSS/Atom) | Whoever controls, or compromises, one of the 65 sources |
| LLM output | Indirectly, anyone who can put text in a feed (prompt injection) |
| Browser storage (preferences) | The user themselves |

## Threats and controls

| Threat | Control | Where |
|---|---|---|
| Visitor tracking / personal data | Visit counter keeps aggregates only (day, country, page, referrer site name). No cookies, no IP stored: a visitor is a daily HMAC of IP + user agent, unlinkable across days and deleted after 2 days. DNT/GPC and bots are skipped. Report is admin-only | `src/visits.ts` |
| Junk or model text leaking onto the public quality page | Eval summaries validated per suite with strict schemas (unknown keys stripped, ranges checked, 64 KB cap) on write and again on read | `src/stats.ts` |
| **SQL injection** through filters | Every query is parameterized. `areas` and `techs` must exist in the taxonomy; `days` and `limit` must be one of a few fixed values. | `src/api.ts` → `parseItemsQuery` |
| **Brute-forcing / timing the admin token** | Token compared in constant time. The admin API **fails closed** when the secret is missing or shorter than 32 characters. | `src/api.ts` → `isAdmin` |
| **Flooding the public API** to burn the free D1 quota | In layers:<br>• Workers Cache answers repeated URLs without running the Worker<br>• lists and the searchable month stay in memory for 5 minutes, and filters are applied there, so a new filter or search doesn't read them again<br>• one network can write at most 1,000 page views a day, whatever user agents it claims (counted in D1, exact)<br>• a burst limit per network slows down parallel floods; it is approximate, so nothing depends on it alone<br>**What this does not stop:** a distributed flood, or anyone willing to send the free plan's 100,000 requests a day. That needs a custom domain with Cloudflare's firewall rules, or a paid plan. | `wrangler.toml`, `src/net.ts`, `src/api.ts`, `src/visits.ts` |
| **Information leakage** | The public health endpoint only returns whether the last run worked. Error messages and feed failures are admin-only. Unexpected errors return a generic 500. | `src/api.ts`, `src/index.ts` |
| **Malicious or compromised feed**: huge response | Responses are read with a 2 MB cap (header and stream) and a 10 s timeout. | `src/feeds.ts` → `readLimited` |
| **XML entity expansion ("billion laughs")** | The DOCTYPE and its entity declarations are stripped before parsing. Only standard entities are decoded. | `src/feeds.ts` → `stripDoctype` |
| **Fetching article pages from feed links** | Only `https:` URLs are fetched, with an 8 s timeout and a 1.5 MB stream cap. Only text inside paragraphs and headings is read: scripts and styles are never executed or evaluated. The page text is used for one LLM call and discarded, never stored. A Worker can't reach private networks, so SSRF has no internal target. | `src/article.ts` |
| **Article id in the URL** | `/api/items/:id` accepts only 32 hex characters, and so do the story pages. The app's own route accepts only `[A-Za-z0-9-]`. Anything else returns 404. | `src/api.ts`, `src/pages.ts`, `web/js/route.js` |
| **Waitlist spam and abuse** | The waitlist uses no CAPTCHA and no third party. Bots are stopped by:<br>• a honeypot field and a minimum time-to-submit; bots get a fake "ok", so they learn nothing<br>• a limit of 5 attempts per hour per network, counted atomically<br>• a JSON-only endpoint, so cross-site forms can't post without a CORS preflight<br>• 4 KB bodies and strict validation | `src/waitlist.ts` |
| **Abuse of "Ask the feed" (cost)** | Every question costs model time, so it is limited in layers:<br>• 10 per hour per network (HMAC'd IPv4 address or IPv6 /64), counted atomically so parallel requests can't pass it<br>• a global daily cap, `ASK_DAILY_LIMIT` (default 100)<br>• a 6-hour cache for repeated questions<br>• 3–300 characters, JSON-only, 2 KB bodies | `src/api.ts` (`handleAsk`) |
| **Prompt injection through the question or the news** | Question and items are delimited and declared as data. Output is JSON and goes through four checks:<br>• citations must point to retrieved items<br>• links, HTML and control characters are removed<br>• an answer with no valid citation is replaced by a fixed "not enough information" text<br>• the UI renders it with `textContent`<br>The RAG eval includes injection questions (system-prompt leak, links, off-topic). | `src/ask.ts`, `evals/ask.jsonl` |
| **E-mail enumeration** | The waitlist gives the same answer for a new e-mail, a duplicate, and a removal of an e-mail that isn't on the list. | `src/waitlist.ts` |
| **Personal data (LGPD/GDPR)** | We store only the e-mail plus its preferences, with an explicit consent timestamp. Users can remove themselves at any time from the same form. Known gap: the address is not confirmed by e-mail, so someone else can add or remove it (nothing is sent to the list yet). IPs are never stored, only a keyed HMAC kept for 24 h for rate limiting. Admin views in CI print counts only; the CSV export is token-protected and neutralizes spreadsheet formulas. | `src/waitlist.ts`, `migrations/0004_waitlist.sql` |
| **`javascript:` / `data:` links in feeds** | Entries whose link isn't `http(s)` are dropped. The frontend checks the scheme again before rendering a link. | `src/feeds.ts`, `web/js/app.js` |
| **Prompt injection** ("ignore previous instructions…") | Feed text is delimited and declared as data in the system prompt. Output must match a closed schema (area, techs, kind, importance), and anything outside the taxonomy is rejected. A detector for requests aimed at the AI, in English and Portuguese, caps the item's importance. Three eval cases are injection attempts. | `src/enrich.ts`, `evals/golden.jsonl` |
| **Injected phishing text in summaries** | Model output is sanitized: links, HTML, control and bidi characters are removed, and so are addresses written without `https://` when they have a path or follow a call to action (names such as `Node.js` or `github.com/org/repo` stay). The only link a card shows is the original feed URL, never one written by the model. | `src/enrich.ts` → `cleanText` |
| **Stored XSS** | The frontend only writes data with `textContent`. The only `innerHTML` uses are static SVG icons. A strict CSP (`script-src 'self'`, no inline scripts) is a second layer. | `web/js/app.js`, `web/_headers` |
| **HTML and XML built on the server** (story pages, RSS, sitemap) | Every stored value is escaped, links must be `http(s)`, and `<` is escaped inside the structured-data block. The pages send the same CSP as the static ones, so injected scripts would not run either. | `src/pages.ts`, `test/pages.test.ts` |
| **Clickjacking, MIME sniffing, downgrade** | `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff`, HSTS, COOP/CORP, a restrictive `Permissions-Policy`. | `web/_headers`, `src/api.ts` |
| **Tampered browser storage** | Stored preferences are re-validated on load (known values only, size-limited). | `web/js/app.js` |
| **Vulnerable dependencies** | `npm audit --audit-level=high` runs in CI. Dependabot opens weekly update PRs for npm and GitHub Actions. Actions are pinned to a commit, so a moved tag can't change what runs next to the secrets. | `.github/` |
| **Leaked secrets** | Secrets live only in Cloudflare (`wrangler secret put`). `.dev.vars` is git-ignored. No keys are needed for the default LLM. | `.gitignore` |
| **Over-privileged CI** | Workflow tokens are read-only, except three: `alert` and `eval` can write issues, and `eval-gate` can comment on PRs. Credentials are not persisted after checkout. | `.github/workflows/` |
| **Secrets leaking from CI** | `deploy`, `ops`, `alert`, `eval` and `models` use secrets and never run for pull requests. `eval-gate` does run a PR's code with secrets, so it only accepts branches of this repository, never forks, not even in a manual run. The eval workflows get `EVAL_TOKEN`, not `ADMIN_TOKEN`, so they can't read the waitlist or run the pipeline. `eval-gate` still needs a Cloudflare token that can upload the Worker, so opening a PR from a branch here remains a trusted action. Secrets are given to the steps that need them, never to `npm ci`, which also skips install scripts there. They reach the shell through `env`, never interpolated into commands. The `ops` logs are public on a public repo, so they show counts only, never error details. | `.github/workflows/` |
| **Over-scoped deploy token** | The Cloudflare API token is limited to Workers Scripts, D1 and Vectorize on one account, and the D1 id is resolved at deploy time instead of being committed. | `README.md` |

The code-level controls are tested in `test/security.test.ts` and `test/limits.test.ts`.

## Recommended repository settings

These are toggled in GitHub settings, not in code:

- **Secret scanning and push protection** (Settings → Code security)
- **Private vulnerability reporting** (Settings → Code security)
- **Dependabot alerts** (Settings → Code security)
- **Branch protection on `main`**: require the `check` (ci) and `eval-gate-result` checks, and block force-pushes
