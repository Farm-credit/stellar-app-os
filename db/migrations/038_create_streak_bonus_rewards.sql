-- Migration: 038_create_streak_bonus_rewards.sql
--
-- Issue #2024 — Farmer Streak Bonus & Milestone Reward Pool Claiming.
--
-- Records bonus-pool claims per farmer and reward epoch (quarter). The unique
-- constraint makes one-click claims idempotent and prevents double-claiming an
-- epoch even if two claim requests race.

CREATE TABLE IF NOT EXISTS farmer_streak_bonus_claims (
  id               TEXT PRIMARY KEY,
  stellar_address  TEXT NOT NULL,
  epoch            TEXT NOT NULL,
  period           INTEGER NOT NULL,
  tier_months      INTEGER NOT NULL,
  reward_xlm       NUMERIC(20, 7) NOT NULL,
  reward_carbon    NUMERIC(20, 7) NOT NULL,
  tx_hash          TEXT NOT NULL,
  contract_id      TEXT,
  contract_method  TEXT NOT NULL DEFAULT 'claim',
  settlement_mode  TEXT NOT NULL DEFAULT 'local'
                   CHECK (settlement_mode IN ('local', 'onchain')),
  claimed_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_farmer_streak_bonus_epoch UNIQUE (stellar_address, epoch)
);

CREATE INDEX IF NOT EXISTS idx_farmer_streak_bonus_address
  ON farmer_streak_bonus_claims (stellar_address, claimed_at DESC);

CREATE INDEX IF NOT EXISTS idx_farmer_streak_bonus_period
  ON farmer_streak_bonus_claims (period);
