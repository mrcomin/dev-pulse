-- Privacy-friendly visit counts (see src/visits.ts): no cookies, no IP addresses stored.
CREATE TABLE IF NOT EXISTS visits (
  day      TEXT NOT NULL,              -- YYYY-MM-DD (UTC)
  country  TEXT NOT NULL,              -- 2-letter code from Cloudflare, or 'XX'
  page     TEXT NOT NULL,              -- home | foryou | quality | item
  referrer TEXT NOT NULL,              -- linkedin | github | google | ... | direct | other
  views    INTEGER NOT NULL DEFAULT 0,
  visitors INTEGER NOT NULL DEFAULT 0, -- first view of the day by a visitor
  PRIMARY KEY (day, country, page, referrer)
);
-- Daily, salted visitor ids so a visitor is counted once a day. Unlinkable across days
-- (the salt changes daily) and deleted after 2 days.
CREATE TABLE IF NOT EXISTS visitor_days (
  day     TEXT NOT NULL,
  visitor TEXT NOT NULL,
  hits    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, visitor)
);
