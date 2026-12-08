-- Allow the faithfulness suites ('faith' = briefs judged, 'judge' = judge calibration).
-- SQLite cannot change a CHECK constraint in place, so the table is rebuilt.
CREATE TABLE eval_runs_new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  suite      TEXT NOT NULL CHECK (suite IN ('enrich', 'dedup', 'ask', 'models', 'faith', 'judge')),
  created_at TEXT NOT NULL,
  model      TEXT,
  version    TEXT,
  summary    TEXT NOT NULL
);
INSERT INTO eval_runs_new (id, suite, created_at, model, version, summary)
  SELECT id, suite, created_at, model, version, summary FROM eval_runs;
DROP TABLE eval_runs;
ALTER TABLE eval_runs_new RENAME TO eval_runs;
CREATE INDEX IF NOT EXISTS idx_eval_runs_suite ON eval_runs(suite, created_at DESC);
