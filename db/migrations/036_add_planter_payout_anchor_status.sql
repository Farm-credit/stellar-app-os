-- Migration: 036_add_planter_payout_anchor_status.sql
--
-- Issue #2026 — Multi-Currency Off-Ramp Status Tracker & SEP-24/SEP-31
-- Callback Handler.
--
-- Extends the planter_payouts table created in migration 009 so that anchor
-- callbacks (NGN, KES, GHS) can be persisted and tracked idempotently.

ALTER TABLE planter_payouts
  ADD COLUMN IF NOT EXISTS anchor_transaction_id    TEXT,
  ADD COLUMN IF NOT EXISTS external_transaction_id  TEXT,
  ADD COLUMN IF NOT EXISTS stellar_transaction_id   TEXT,
  ADD COLUMN IF NOT EXISTS offramp_currency         TEXT,
  ADD COLUMN IF NOT EXISTS offramp_status           TEXT,
  ADD COLUMN IF NOT EXISTS anchor_status            TEXT,
  ADD COLUMN IF NOT EXISTS status_message           TEXT,
  ADD COLUMN IF NOT EXISTS failure_code             TEXT,
  ADD COLUMN IF NOT EXISTS retry_count              INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS status_history           JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS last_callback_at         TIMESTAMPTZ,
  -- Anchor callbacks can arrive before the on-chain transfer is indexed and
  -- before a planter row exists. Keep FKs but allow those fields to be NULL.
  ALTER COLUMN tx_hash DROP NOT NULL,
  ALTER COLUMN planter_id DROP NOT NULL,
  ALTER COLUMN paid_at DROP NOT NULL,
  ALTER COLUMN tax_year DROP NOT NULL;

-- One payout row per anchor transaction — guarantees idempotent upserts.
CREATE UNIQUE INDEX IF NOT EXISTS uq_pp_anchor_transaction
  ON planter_payouts (anchor_transaction_id)
  WHERE anchor_transaction_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_pp_offramp_status
  ON planter_payouts (offramp_status, last_callback_at DESC);
