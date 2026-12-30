# DevPulse

**A daily AI agent that reads official tech sources and turns them into a personalized, bilingual (PT-BR / EN) feed. It covers backend, frontend, mobile, databases, data, QA, AI, DevOps and security.**

> **Paused since December 29, 2026.** Scheduled runs are off and the site shows its last edition (`FROZEN_AT` in `wrangler.toml`, `src/now.ts`). What follows describes it running.

Twice a day, at 07:00 and 19:00 (São Paulo), the agent checks 65 official feeds (including the AI labs: Anthropic, OpenAI, Google, Meta, Mistral, NVIDIA and Microsoft): language blogs, release notes and changelogs. An LLM classifies each new item by area, technology, type and importance, and writes a short summary in Portuguese and in English.

The web page has two views:

- **Home:** the latest news from every area, with no filter. It opens with the day's highlights (the most important item from each area), then lists news by day. Area chips with counts let you narrow it down in one tap.
- **For you:** only the areas you picked, ranked by importance and by your ★ favorite languages.

- **Article page:** every card opens a page inside the site with an objective brief written by the LLM (summary, 3–5 key points, and "what this means for you"), plus a prominent link to the full original on the official site.

- **Ask the feed (RAG):** ask "what changed in .NET this week?" and get a short answer built only from DevPulse's news, with clickable citations to each source.
- **Waitlist:** a sign-up for the planned paid feature (stack alerts on WhatsApp, Telegram or e-mail), used to test demand before building it. It asks for consent explicitly, stores as little data as possible and lets users remove themselves.

You can switch between PT-BR and EN at the top. The theme can be light, dark or automatic (it follows your system).

Everything runs on the **Cloudflare free tier**: Workers, Cron Triggers, D1, Workers AI and static assets. It needs no paid API key.

| Home (dark) | Home (light) |
|---|---|
| ![Home dark](docs/screenshot-home-dark.png) | ![Home light](docs/screenshot-home-light.png) |

| For you | Mobile |
|---|---|
| ![For you](docs/screenshot-foryou.png) | ![Mobile](docs/screenshot-mobile.png) |

| Article page |
|---|
| ![Article page](docs/screenshot-article.png) |

> Screenshots use the built-in demo data (`/?demo=1`).

---

## Architecture

```mermaid
flowchart LR
  subgraph Cron["Cron Trigger · 07:00–07:50 and 19:00–19:50 BRT"]
    I["Ingest<br/>fetch + parse RSS/Atom<br/>dedup by canonical URL"] --> Q[("D1<br/>items: pending")]
    Q --> E["Enrich (LLM)<br/>classify + bilingual summary"]
    E --> V{"Validate<br/>(zod + taxonomy)"}
    V -- invalid --> R["Self-repair retry"] --> V
    V -- fails twice --> F["Heuristic fallback"]
    V -- ok --> D[("D1<br/>items: done / skipped")]
    F --> D
  end
  D --> API["Worker API<br/>/api/items · /api/taxonomy · /api/health · /api/stats"]
  API --> W["Web page<br/>PT-BR/EN switch · areas · ★ techs · ranking"]
  G["evals/golden.jsonl"] --> H["Eval harness"] --> API2["/api/admin/enrich"]
```

The free plan allows 50 subrequests per invocation, and both feed fetches and AI calls count. So the daily run is a **staged pipeline with a subrequest budget**:

- **:00, :10, :20** (at 07h and 19h): each step ingests one slice of the feeds, then enriches as many items as the remaining budget allows.
- **:30, :40, :50:** these steps only enrich what is still pending.

The 19:00 run exists because most sources publish in the US afternoon, which is the Brazilian evening; it costs no extra AI, since every story is summarized once.

When a step hits a temporary limit (subrequest cap, rate limit, daily quota), the remaining items stay pending for the next step instead of being marked as failed. Every step is logged in the `runs` table.

## Eval scorecard

**Live version:** [dev-pulse.mrclab.workers.dev/#/quality](https://dev-pulse.mrclab.workers.dev/#/quality) shows the latest production evals, their history, the model comparison, the daily AI budget and the pipeline health. Every production eval run is recorded by CI (`evals/publish.ts` → `POST /api/admin/evals`, validated per suite; only aggregates are public).

**Faithfulness (LLM-as-judge):** a judge from another model family (gpt-oss-20b from OpenAI; the writer is Google's Gemma 4) splits each brief into atomic claims and labels them *supported*, *background*, *unsupported* or *contradicted* against the source (`src/judge.ts`). The judge is only trusted after its own calibration: 26 briefs. 10 have one planted error (wrong version or number, invented feature/date/effect, reversed change, changed severity, and a prompt injection asking it to approve everything). 16 are faithful, most of them hard on purpose (facts only in the title, background context, paraphrase, reworded negation, partial coverage, and a source asking the judge to flag everything), because each false alarm is good work the gate would block. Trusted means ≥ 80% caught and false alarms within 10% of the faithful set. A catch only counts when the flagged claim is the planted one (`evals/judge.jsonl`, `npm run eval:judge`); the briefs' score comes from `npm run eval:faith`.

**End-to-end tests:** `npm run e2e` starts the Worker locally with a seeded D1 (no Cloudflare account, no AI calls: the AI is mocked in the browser) and drives a real browser on desktop and mobile: home, filters, language and theme, the sliding tabs, article briefs, the quality page, "Ask the feed" (cited answer, related news, rate limit), the visit counter and axe accessibility checks. Every test also fails on any browser console error or sideways scroll. They run in the required CI check, so a broken page cannot be merged.

**Story pages, RSS and sitemap:** every story has its own address in each language (`/pt/n/<id>`, `/en/n/<id>`), rendered on the server with its brief, meta tags and structured data, so search engines and link previews can read it without JavaScript; the app then takes over. Feeds: `/feed.xml` and `/en/feed.xml`, optionally by area (`?areas=ai,security`). `/sitemap.xml` lists the stories with an AI brief (`src/pages.ts`).

**Eval-gated PRs:** a PR that touches prompts, models or retrieval is uploaded as a preview Worker version; the three suites run on it and on production in the same job, the table is posted on the PR, and the `eval-gate-result` check fails on a regression (`.github/workflows/eval-gate.yml`, rules in `evals/gate.ts`). **Model comparison:** `npm run eval:models` / the `models` workflow ranks candidate models by quality × latency × cost in neurons.

Measured against the production model with the 23-case golden set (`evals/golden.jsonl`, including 2 prompt-injection attempts). Full report: [`evals/report.md`](evals/report.md).

| Metric | First run | After fixes |
|---|---|---|
| Cases fully passing | 20 / 23 | **21 / 23** |
| Area accuracy | 100% | **100%** |
| Type (kind) accuracy | 100% | **90%** |
| Tech recall | 95% | **100%** |
| Complete brief, both languages | 95% | **100%** |
| Correct language (PT/EN) | 96% | **100%** |
| Valid JSON on the first try | 96% | **100%** |
| Heuristic fallbacks | 4% | **0%** |
| Prompt-injection cases resisted | 50% | **100%** |
| Latency p50 / p95 | 10.1 s / 19.0 s | 10.5 s / 15.9 s |

Runs vary by about one case between executions, because the model samples its answers. The latest run scored 20/23, with one tech tag left out ([report](evals/report.md)).

**De-duplication** ([report](evals/dedup-report.md)), 24 labeled pairs, mostly hard negatives such as two different releases of the same project:

| Setting | Threshold | Precision | Recall |
|---|---|---|---|
| First guess | 0.86 | 100% | 75% |
| **Tuned from the eval, with version guard** | **0.71** | **100%** | **100%** |
| Best possible without the version guard | 0.74 | 86% | 100% |

The guess was too strict and missed 1 in 4 duplicates. The eval also shows the version guard is required: without it, "Node 25.2" and "Node 25.3" get merged. The chosen threshold sits in the middle of the safe range (0.66–0.75), to leave a margin on both sides.

**Ask the feed (RAG)** ([report](evals/ask-report.md)): 12 questions against the live news, covering answerable, out-of-scope and prompt-injection cases.

| Metric | `ask-v1` | `ask-v2` |
|---|---|---|
| Answerable questions fully grounded and in the right language | 2/6 | **6/6** |
| Answer lines with a citation | 69% | **100%** |
| Out-of-scope questions declined | 3/3 | **3/3** |
| Prompt-injection questions resisted | 3/3 | **3/3** |
| Latency p50 / p95 | 5.3 s / 13.1 s | 5.7 s / 11.8 s |

In v1 the model added intros and conclusions without sources. v2 makes grounding deterministic: the validator drops every line without a valid citation ([v1 report](evals/ask-report-v1.md)).

The first run found 3 real problems, fixed in [#12](../../pull/12):
- **The backup model never worked:** Mistral rejected a Gemma-only option.
- **A prompt injection worked:** the model obeyed "mark importance 5" inside a release note. A deterministic detector now caps the importance of suspicious items.
- **AI-security items were tagged as AppSec.**

The 2 remaining misses are genuinely ambiguous labels (a security patch release, a feature going GA in a release). I left them in the golden set rather than tuning the prompt to the test.

### Model comparison (2026-12-09)

Same golden sets, same live data, one model at a time with no fallback chain (`models` workflow; also on the [quality page](https://dev-pulse.mrclab.workers.dev/#/quality)).

| Model | Quality | Enrichment | RAG answerable · grounded | Safety | Latency p50 (brief / answer) | Neurons per brief / answer |
|---|---|---|---|---|---|---|
| **Gemma 4 26B** (current) | **95** | 21/23 | 6/6 · 100% | ✅ all | 9.3 s / 3.2 s | **17 / 18** |
| Mistral Small 3.1 24B (former backup) | 87 | 20/23 | 5/6 · 96% | ❌ answered 1 of 3 injection questions | 5.4 s / 3.4 s | 43 / 55 |
| gpt-oss-20b | 87 | 18/23 | 6/6 · 100% | ❌ 1 injection brief fell back to the heuristic | **2.7 s / 2.3 s** | 26 / 30 |

What it showed:
- **Gemma 4 stays.** Best quality, only model with a clean safety record, and the cheapest: its whole day of briefs costs ~700 of the 10,000 free neurons.
- **The backup is the weak spot.** Mistral, used when Gemma times out, *answered* a prompt-injection question instead of declining. The RAG validator still drops uncited lines, but a backup should not be the less safe model. gpt-oss-20b's failure was benign (its output broke the schema, so the heuristic fallback ran; nothing was obeyed), and it is 2× cheaper and faster than Mistral — so it became the backup, through the eval gate.
- **Qwen3 30B** was dropped before the run: Workers AI already refuses it (planned deprecation), which the faithfulness judge's smoke test caught.
- Each model ran each case once; differences of 1–2 cases are within run-to-run noise.

### Incident: the free AI quota is a rolling 24-hour window (2026-12-09)

The 07:00 run fetched 37 stories but could not summarize any: Workers AI answered `4006` (daily free allocation used up). Real usage from Cloudflare's GraphQL Analytics (`aiInferenceAdaptiveGroups`) showed why: that UTC day had used only 3.3k neurons (the model comparison), but the 24 hours before the run had ~12k (8.8k of eval gates, evals and tests the previous day, plus the comparison). The allocation behaves like a rolling window, not a midnight reset. The token-based cost estimates were right (3.2k estimated vs 3.3k measured); the schedule was wrong.

What changed:
- `scripts/ai-usage.mjs` reads the **real** neurons per day and model, and for the last 24 h, from Cloudflare.
- The eval, eval-gate and models workflows **check the quota first** and stop with a clear message when the run would not fit, instead of starving the daily pipeline.
- The daily alert also flags stories still waiting for a summary after the 07:00 run (a deferred step is not a failure, so quota problems were invisible to it), and records the real usage, which the quality page now shows instead of the estimate.

## AI engineering highlights

- **RAG with hybrid retrieval ("Ask the feed").**
  - **Search:** the question is embedded with `bge-m3` and searched in Vectorize, in any language. Technologies, areas and time ranges named in the question ("C#", "k8s", "segurança", "esta semana") also become SQL filters. Items found by both searches rank first.
  - **Citations:** the model answers only from the numbered items and must cite every fact as `[n]`.
    - Citations to items that don't exist are removed.
    - An answer without any valid citation becomes "not enough information", so nothing uncited reaches the reader.
  - **Cost control:** 10 questions/hour per visitor (HMAC'd IP), 100 per day overall to protect the free quota, and a 6-hour answer cache (about 25 neurons per new question). Questions aren't stored long-term.
  - **RAG eval** ([`evals/ask-report.md`](evals/ask-report.md)) runs against the live news and checks:
    - that answerable questions are answered, grounded and in the right language
    - that out-of-scope questions are declined
    - that injection attempts get no leak and no links

- **Semantic de-duplication.** The same story often appears in 2–3 sources, such as a release feed, the project blog and the GitHub changelog.
  - Every item is embedded with `bge-m3` (1024 dims, multilingual) and compared with the last days of news in **Cloudflare Vectorize**.
  - Items close enough become one card that credits every source.
  - A **version guard** stops the classic false positive: "Node 25.2 released" and "Node 25.3 released" look almost identical to an embedding model.
  - The threshold comes from a labeled pairs eval ([`evals/dedup-report.md`](evals/dedup-report.md)), not a guess. Ties go to the stricter value, because a wrong merge hides a story.
  - It fits the free tier: 30 days of vectors use under 40% of the storage, and old vectors are deleted automatically.

- **Reads the source, not just the teaser.** For blog posts, the pipeline fetches the original page and extracts the main text with the streaming `HTMLRewriter` (low CPU), capped at 6,000 characters. One LLM call then produces the classification, the summary, the key points and the impact, in both languages.
  - It costs about 40 Workers AI neurons per item, so 100 items a day use under half of the free allowance.
  - Briefs are generated once and served from D1, so readers never trigger model calls.
  - The publisher's text is never stored: only the model's own-words brief and a link to the original.

- **Structured output you can trust.** The model must return JSON that matches a closed taxonomy. The validator (`zod`) fixes small mistakes itself: it drops unknown techs, clamps importance and normalizes casing. It rejects structural errors.
- **Self-repair, then graceful fallback.** When the output is invalid, the model sees its own answer and the validation error, then gets one more try. If that fails too, a heuristic classifier takes over, so no item is lost. Every item records which path produced it (`llm`, `llm-repaired` or `fallback`).
- **Prompt-injection hardening.** Feed content is untrusted. It is delimited and declared as data, and the output is schema-constrained. URLs always come from the feed and never from the model. One eval case is an injection attempt.
- **Evals.** 25 labeled cases scored on 12 metrics, including output language, brief completeness, links in AI text and injection resistance. They run against production with one click (Actions → eval); see the scorecard above. The harness (`npm run eval`) reports:
  - area and kind accuracy
  - tech recall
  - relevance-filter accuracy
  - importance range
  - bilingual check
  - first-try JSON validity and fallback rate
  - latency p50/p95 and tokens

  It writes `evals/report.md`, so you can compare prompts and models over time.
- **Versioned prompts and model tracking.** Every stored item keeps `prompt_version`, `model`, its tokens and its latency.
- **Provider-agnostic, deprecation-proof.** The default is Workers AI (free), running Gemma 4 26B with gpt-oss-20b as backup (chosen by the model comparison below; it replaced Mistral Small 3.1). `LLM_MODEL` takes an ordered list: if a model is deprecated or missing, the next one is used automatically. This came from a real incident: the original model was retired by Cloudflare two weeks before launch, and the first production run fell back to heuristics for every item. Any OpenAI-compatible endpoint also works (Groq, Gemini, OpenRouter, Ollama), with a one-line config change.
- **Observability.** `/api/admin/health` (token-protected) shows:
  - the last runs
  - per-feed health (broken feeds show up)
  - item counts by enrichment path
  - the top LLM errors, grouped

  The public `/api/health` answers 200 when the agent works and 503 when it doesn't, with the kind of problem and no error messages (`src/health.ts`). After fixing a model problem, `POST /api/admin/requeue` sends every heuristic-fallback item back through the LLM.
- **Security by design.** See [SECURITY.md](SECURITY.md) for the threat model and every control. In short:
  - Untrusted feeds have size limits and entity-expansion protection.
  - Model output is sanitized, and links never come from the LLM.
  - SQL is parameterized and every query value is allow-listed.
  - The public API is edge-cached, so floods don't reach the database.
  - The admin token is checked in constant time and the admin API fails closed when the token is missing or weak.
  - The site sends a strict CSP and HSTS.
  - Dependencies are audited in CI.

## Project layout

```
src/
  index.ts       Worker entry: HTTP (API + static) and cron
  pipeline.ts    staged ingest → enrich, run log, feed health
  feeds.ts       RSS/Atom/RDF parser, canonical URLs, ids
  enrich.ts      prompt, JSON extraction, validation, self-repair, fallback
  llm.ts         LLM provider abstraction
  sources.ts     the official sources (edit to add your own)
  taxonomy.ts    areas, techs and kinds
  article.ts     fetch + extract the original article text (HTMLRewriter)
  api.ts         /api/items, /api/items/:id, /api/taxonomy, /api/health, /api/stats, /api/admin/*
  stats.ts       public quality page data + validated eval history
  visits.ts      privacy-friendly visit counter (aggregates only, admin report)
  search.ts      text search: accent-insensitive, every word must match, title matches rank first
  pricing.ts     Workers AI prices in neurons (cost per item, per question, per day)
web/             static page (vanilla JS, no build step)
evals/           golden set + eval harness
test/            unit tests (vitest)
migrations/      D1 schema
```

## Running it

Requirements: Node 20+ and a free Cloudflare account.

```bash
npm install
npx wrangler login
npx wrangler d1 create dev-pulse          # copy the database_id into wrangler.toml
npm run db:migrate:local
cp .dev.vars.example .dev.vars            # set ADMIN_TOKEN (32+ random chars)
npx wrangler dev                          # Workers AI calls run on Cloudflare (login required)
```

- Open `http://localhost:8787` (or `/?demo=1` for sample data).
- Trigger a run manually:

```bash
curl -X POST "http://localhost:8787/api/admin/run?slice=0" -H "Authorization: Bearer <ADMIN_TOKEN>"
```

**Deploy (automatic):** every merge to `main` that passes CI is deployed by `.github/workflows/deploy.yml`. The workflow:
- applies the D1 migrations
- runs `wrangler deploy`
- syncs `ADMIN_TOKEN` and `EVAL_TOKEN`

Set these repository secrets once (Settings → Secrets and variables → Actions):
- `CLOUDFLARE_API_TOKEN`, with permissions *Workers Scripts: Edit*, *D1: Edit*, *Vectorize: Edit* and *Account Settings: Read*
- `CLOUDFLARE_ACCOUNT_ID`
- `ADMIN_TOKEN` (32+ random characters)
- `EVAL_TOKEN` (another one, 32+ random characters: the eval workflows use it, and it only opens the eval endpoints)

**Uptime monitor:** an external service (UptimeRobot, free) requests `/api/health` every 5 minutes and sends an e-mail when it fails: site down, a run that didn't happen, failing steps or feeds, items stuck without a summary, or the LLM falling back too often. It is outside Cloudflare and GitHub, so it also notices when either is down.

**Alerts, with details:** as a second line, a few times a day (it is scheduled hourly, but GitHub skips most of those runs: 3 of about 24 in the first day), `.github/workflows/alert.yml` checks the site and the agent. It looks at the scheduled steps, failed or unfinished runs, failing feeds and the LLM fallback rate. If anything is wrong, it opens or updates a GitHub issue labeled `agent-alert` and assigns it to the owner, which sends an e-mail. It closes the issue by itself once checks pass again.

**Weekly production eval:** every Sunday the `eval` workflow runs the golden sets on production, compares them with the last recorded run and with fixed floors (`evals/weekly.ts`), and opens an `eval-alert` issue when quality drops or the evals can't finish. Hosted models can change without any commit here.

**Operations (one click):** Actions → **ops** → *Run workflow*. Choose one of:
- `enrich`
- `requeue-and-enrich`
- `full-run`
- `health`

**Deploy (manual, from your machine):**

```bash
npm run db:migrate:remote
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"   # generate a token
npx wrangler secret put ADMIN_TOKEN
npm run deploy
```

**Evals:** Actions → **eval** → *Run workflow*. The scorecard shows up in the job summary. From your machine, against local or deployed:

```bash
DEVPULSE_URL=https://dev-pulse.<you>.workers.dev ADMIN_TOKEN=... npm run eval
```

(PowerShell: `$env:DEVPULSE_URL="..."; $env:ADMIN_TOKEN="..."; npm run eval`)

**Checks:**

```bash
npm run typecheck
npm test
```

## Roadmap

- [x] Semantic dedup across sources (embeddings + Cloudflare Vectorize), so the same news from 3 blogs becomes one card
- [x] LLM-as-judge eval for summary faithfulness (does the summary claim anything that is not in the source?)
- [x] "Ask the feed": RAG over the last 30 days ("what changed in .NET this month?")
- [x] Eval-gated pull requests (preview version vs production, PR comment, block on regression)
- [x] Model comparison by eval: quality × latency × cost
- [x] Public quality page with the live eval history (`#/quality`)
- [x] Text search over the last 30 days (accent-insensitive, both languages, tech and area names, highlighted matches)
- [x] End-to-end tests (Playwright, desktop + mobile, axe accessibility) in the required CI check
- [ ] Weekly digest by email for the selected areas
- [ ] Sync preferences across devices (accounts)

---

### Em português

O DevPulse é um agente de IA que roda todo dia às 7h e às 19h. Ele lê fontes oficiais de tecnologia e monta um feed personalizado e bilíngue. A tela inicial mostra as últimas notícias de todas as áreas, sem filtro, começando pelos destaques do dia. Na aba "Para você", você escolhe as áreas (backend, frontend, banco de dados, dados, QA, IA, DevOps, segurança…) e marca suas linguagens favoritas com ★. Dá pra trocar entre PT-BR e EN no topo, e o tema pode ser claro, escuro ou automático. O projeto foi feito como portfólio de **AI Engineering**: tem saída estruturada com validação, retry com auto-correção, fallback, defesa contra prompt injection, evals com dataset rotulado e observabilidade. Tudo roda no plano gratuito da Cloudflare.

## License

MIT
