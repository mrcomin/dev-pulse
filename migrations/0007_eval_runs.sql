-- History of eval runs on production (see evals/ and the /quality page).
CREATE TABLE IF NOT EXISTS eval_runs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  suite      TEXT NOT NULL CHECK (suite IN ('enrich', 'dedup', 'ask', 'models')),
  created_at TEXT NOT NULL,
  model      TEXT,
  version    TEXT,          -- prompt version used
  summary    TEXT NOT NULL  -- validated JSON (src/stats.ts)
);
CREATE INDEX IF NOT EXISTS idx_eval_runs_suite ON eval_runs(suite, created_at DESC);
