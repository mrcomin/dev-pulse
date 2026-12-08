-- Waitlist for the paid "stack alerts" (validation before building it).
-- Minimal personal data: e-mail + preferences. No names, no raw IP addresses.
CREATE TABLE IF NOT EXISTS waitlist (
  email        TEXT PRIMARY KEY,           -- lower-cased
  channel      TEXT NOT NULL,              -- whatsapp | telegram | email
  audience     TEXT NOT NULL,              -- personal | team
  techs        TEXT NOT NULL DEFAULT '[]', -- JSON array of tech ids (from the user's favorites)
  lang         TEXT NOT NULL,              -- pt-BR | en
  source       TEXT NOT NULL,              -- where the form was opened: home | foryou | article
  consent_at   TEXT NOT NULL,              -- when the user accepted the privacy note
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

-- Rate limiting: one row per attempt, keyed by an HMAC of the IP (the IP itself is never stored).
CREATE TABLE IF NOT EXISTS form_attempts (
  ip_hash TEXT NOT NULL,
  at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_form_attempts ON form_attempts(ip_hash, at);
