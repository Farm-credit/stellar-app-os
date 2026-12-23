-- Persist complete cooperative aggregates while the API domain model evolves.
-- The relational 042 tables remain available for analytics and downstream queries.
CREATE TABLE IF NOT EXISTS cooperative_documents (
  cooperative_id TEXT PRIMARY KEY REFERENCES cooperatives(id) ON DELETE CASCADE,
  payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cooperative_documents_updated
  ON cooperative_documents(updated_at DESC);
