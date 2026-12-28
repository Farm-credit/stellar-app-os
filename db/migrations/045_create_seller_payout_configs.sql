-- Migration 045: Seller payout wallet configuration (#2007)
-- Stores split or M-of-N multi-sig Stellar payout configuration for sellers
-- (project owners and farming cooperatives). Every change is appended to
-- admin_audit_log in the same statement as the upsert.

CREATE TABLE IF NOT EXISTS seller_payout_configs (
  owner_wallet   TEXT PRIMARY KEY,
  mode           TEXT NOT NULL CHECK (mode IN ('split', 'multisig')),
  destinations   JSONB NOT NULL,
  multisig       JSONB,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_seller_payout_configs_updated_at
  ON seller_payout_configs (updated_at DESC);
