-- Semantic de-duplication (see src/dedup.ts).
ALTER TABLE items ADD COLUMN cluster_id TEXT;         -- id of the cluster's primary item (= own id for a primary)
ALTER TABLE items ADD COLUMN similarity REAL;         -- cosine similarity to the matched item (duplicates only)
ALTER TABLE items ADD COLUMN embedded_at TEXT;        -- when the vector was stored in Vectorize
ALTER TABLE items ADD COLUMN vector_deleted_at TEXT;  -- when the vector was removed by retention
CREATE INDEX IF NOT EXISTS idx_items_cluster ON items(cluster_id);
