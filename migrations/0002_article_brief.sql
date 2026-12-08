-- Structured brief shown on the in-site article page.
ALTER TABLE items ADD COLUMN points_pt TEXT;       -- JSON array of key points (PT-BR)
ALTER TABLE items ADD COLUMN points_en TEXT;       -- JSON array of key points (EN)
ALTER TABLE items ADD COLUMN impact_pt TEXT;       -- who is affected / what to do (PT-BR)
ALTER TABLE items ADD COLUMN impact_en TEXT;       -- who is affected / what to do (EN)
ALTER TABLE items ADD COLUMN content_source TEXT;  -- page | feed: where the text the LLM read came from
ALTER TABLE items ADD COLUMN content_chars INTEGER; -- how much source text the LLM read (the text itself is not stored)
