-- Items found in feeds. Raw fields come from the feed; enriched fields from the LLM.
CREATE TABLE IF NOT EXISTS items (
  id             TEXT PRIMARY KEY,            -- sha256(canonical url), 32 hex chars
  url            TEXT NOT NULL,
  source_id      TEXT NOT NULL,
  source_name    TEXT NOT NULL,
  title_raw      TEXT NOT NULL,
  snippet_raw    TEXT NOT NULL DEFAULT '',
  hint_area      TEXT NOT NULL,
  hint_techs     TEXT NOT NULL DEFAULT '[]',  -- JSON array
  published_at   TEXT,                        -- ISO 8601 (from the feed)
  fetched_at     TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'pending', -- pending | done | skipped | refresh (published, waiting to be re-enriched)
  attempts       INTEGER NOT NULL DEFAULT 0,

  relevant       INTEGER,
  area           TEXT,
  techs          TEXT,                        -- JSON array
  kind           TEXT,
  importance     INTEGER,
  title_pt       TEXT,
  title_en       TEXT,
  summary_pt     TEXT,
  summary_en     TEXT,

  enrich_source  TEXT,                        -- llm | llm-repaired | fallback
  model          TEXT,
  prompt_version TEXT,
  input_tokens   INTEGER,
  output_tokens  INTEGER,
  latency_ms     INTEGER,
  error          TEXT,
  enriched_at    TEXT
);

CREATE INDEX IF NOT EXISTS idx_items_status ON items(status, fetched_at);
CREATE INDEX IF NOT EXISTS idx_items_feed ON items(status, area, published_at DESC);

-- Last result for each source, so broken feeds are visible.
CREATE TABLE IF NOT EXISTS feed_health (
  source_id    TEXT PRIMARY KEY,
  last_run_at  TEXT NOT NULL,
  last_ok_at   TEXT,
  last_status  TEXT NOT NULL,                 -- ok | error
  last_error   TEXT,
  entries_seen INTEGER NOT NULL DEFAULT 0
);

-- One row per cron step: the agent's run log.
CREATE TABLE IF NOT EXISTS runs (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at      TEXT NOT NULL,
  finished_at     TEXT,
  step            TEXT NOT NULL,              -- e.g. ingest:0+enrich, enrich, manual
  feeds_ok        INTEGER NOT NULL DEFAULT 0,
  feeds_failed    INTEGER NOT NULL DEFAULT 0,
  items_new       INTEGER NOT NULL DEFAULT 0,
  items_enriched  INTEGER NOT NULL DEFAULT 0,
  items_fallback  INTEGER NOT NULL DEFAULT 0,
  items_skipped   INTEGER NOT NULL DEFAULT 0,
  input_tokens    INTEGER NOT NULL DEFAULT 0,
  output_tokens   INTEGER NOT NULL DEFAULT 0,
  error           TEXT
);
