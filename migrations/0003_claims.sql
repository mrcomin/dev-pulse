-- Lease so two overlapping runs (cron + manual, or a slow cron step) never enrich the same item twice.
ALTER TABLE items ADD COLUMN claimed_at TEXT;
