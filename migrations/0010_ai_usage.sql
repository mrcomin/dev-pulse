-- Real Workers AI usage as measured by Cloudflare (posted by CI from the GraphQL Analytics API).
CREATE TABLE IF NOT EXISTS ai_usage (
  day           TEXT NOT NULL,  -- YYYY-MM-DD (UTC)
  model         TEXT NOT NULL,
  calls         INTEGER NOT NULL,
  neurons       INTEGER NOT NULL,
  input_tokens  INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, model)
);
-- Single row: the trailing-24-hour total at the last measurement.
CREATE TABLE IF NOT EXISTS ai_usage_window (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  measured_at TEXT NOT NULL,
  last24h     INTEGER NOT NULL
);
