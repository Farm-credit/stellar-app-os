-- Migration: 037_create_planter_blacklist_appeals.sql
--
-- Issue #2022 — Planter Blacklist Status Check & Appeals Workflow.
--
-- Off-chain mirror of `contracts/planter-blacklist` entries plus the appeals
-- workflow: flagged planters can submit an appeal with supporting evidence,
-- and admin/governance reviewers reinstate or uphold the flag with an on-chain
-- transaction proof hash.

CREATE TABLE IF NOT EXISTS planter_blacklist_flags (
  id                 TEXT PRIMARY KEY,
  stellar_address    TEXT NOT NULL,
  reason_code        TEXT NOT NULL CHECK (reason_code IN (
                       'FRAUD_OR_FALSE_CERTIFICATE',
                       'REPEATED_SLASHING',
                       'UPHELD_DISPUTE',
                       'IDENTITY_MISUSE',
                       'SANCTIONS_OR_AML',
                       'OTHER_GOVERNANCE'
                     )),
  reason_details     TEXT,
  reason_hash        TEXT,
  status             TEXT NOT NULL DEFAULT 'active'
                     CHECK (status IN ('active', 'reinstated')),
  blacklisted_by     TEXT,
  blacklisted_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  onchain_tx_hash    TEXT,
  source             TEXT NOT NULL DEFAULT 'governance'
                     CHECK (source IN ('governance', 'onchain', 'admin')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Only one active flag per address; historical reinstated rows are retained.
CREATE UNIQUE INDEX IF NOT EXISTS uq_planter_blacklist_active_address
  ON planter_blacklist_flags (stellar_address)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_planter_blacklist_flags_address
  ON planter_blacklist_flags (stellar_address, status);

CREATE TABLE IF NOT EXISTS planter_blacklist_appeals (
  id                TEXT PRIMARY KEY,
  flag_id           TEXT NOT NULL REFERENCES planter_blacklist_flags (id) ON DELETE CASCADE,
  stellar_address   TEXT NOT NULL,
  reason_code       TEXT NOT NULL,
  statement         TEXT NOT NULL,
  evidence          JSONB NOT NULL DEFAULT '[]'::jsonb,
  status            TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'under_review', 'reinstated', 'upheld', 'withdrawn')),
  reviewer_address  TEXT,
  review_notes      TEXT,
  decision_tx_hash  TEXT,
  decided_at        TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_planter_blacklist_appeals_flag
  ON planter_blacklist_appeals (flag_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_planter_blacklist_appeals_status
  ON planter_blacklist_appeals (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_planter_blacklist_appeals_address
  ON planter_blacklist_appeals (stellar_address, created_at DESC);

-- Prevent duplicate open appeals for the same flag.
CREATE UNIQUE INDEX IF NOT EXISTS uq_planter_blacklist_open_appeal
  ON planter_blacklist_appeals (flag_id)
  WHERE status IN ('pending', 'under_review');

CREATE TABLE IF NOT EXISTS planter_blacklist_evidence (
  id            TEXT PRIMARY KEY,
  appeal_id     TEXT REFERENCES planter_blacklist_appeals (id) ON DELETE CASCADE,
  filename      TEXT NOT NULL,
  content_type  TEXT NOT NULL,
  size_bytes    INTEGER NOT NULL CHECK (size_bytes > 0),
  sha256        TEXT NOT NULL,
  content       BYTEA NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_planter_blacklist_evidence_appeal
  ON planter_blacklist_evidence (appeal_id);
