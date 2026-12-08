-- "Ask the feed" (RAG). Questions are not kept long-term: only a short-lived answer cache and
-- anonymous usage counters (HMAC of the IP, deleted after a day) for rate limiting.
CREATE TABLE IF NOT EXISTS ask_cache (
  key        TEXT PRIMARY KEY,   -- sha256(lang + normalized question + day window)
  answer     TEXT NOT NULL,      -- JSON response
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ask_usage (
  ip_hash TEXT NOT NULL,
  at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ask_usage ON ask_usage(at, ip_hash);
