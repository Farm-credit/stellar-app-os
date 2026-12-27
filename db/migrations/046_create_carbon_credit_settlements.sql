-- Migration 046: CarbonCredits sponsor payment settlement records (#1990)
-- Persists Stripe payment -> Soroban settlement state and the retry queue.

CREATE TABLE IF NOT EXISTS carbon_credit_settlements (
  id BIGSERIAL PRIMARY KEY,
  sponsor TEXT NOT NULL,
  payment_id TEXT NOT NULL,
  amount BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  tx_hash TEXT,
  retry_attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  next_retry_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (sponsor, payment_id)
);

CREATE INDEX IF NOT EXISTS idx_carbon_credit_settlements_status
  ON carbon_credit_settlements (status);

CREATE INDEX IF NOT EXISTS idx_carbon_credit_settlements_next_retry
  ON carbon_credit_settlements (next_retry_at);
