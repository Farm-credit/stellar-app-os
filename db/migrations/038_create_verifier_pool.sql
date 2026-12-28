-- Migration: 038_create_verifier_pool.sql
--
-- Issue #1928: Random Verifier Assignment Algorithm to Prevent Collusion.
--
-- Introduces a verifier_pool table that tracks all registered, active auditors
-- eligible for random assignment.  The dispatcher in lib/verifier/dispatcher.ts
-- draws from this pool, excluding the planter being audited and any verifier
-- who has already been assigned to the same tree, so planters can never choose
-- their own auditor and repeat assignments are avoided until the pool rotates.
--
-- Rollback: db/migrations/038_create_verifier_pool-rollback.sql

-- UP ─────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS verifier_pool (
  -- Stellar public key of the registered auditor (G… address)
  verifier_address   TEXT         NOT NULL PRIMARY KEY,

  -- Display name, used for admin UI and audit logs
  display_name       TEXT         NOT NULL DEFAULT '',

  -- Whether this verifier is currently accepting assignments
  is_active          BOOLEAN      NOT NULL DEFAULT TRUE,

  -- Optional region affinity.  When set, the dispatcher preferentially
  -- draws from verifiers whose region matches the planting site, falling
  -- back to the full active pool when no regional match is available.
  region             TEXT,

  -- Running count of assignments ever made to this verifier.  Used by the
  -- dispatcher to implement a weighted draw that evens out load distribution
  -- over time (lower count = slightly higher draw weight).
  assignment_count   INTEGER      NOT NULL DEFAULT 0,

  created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE verifier_pool IS
  'Registered auditors eligible for random assignment (issue #1928). '
  'The dispatcher draws from this table, excluding the planting owner and '
  'any verifier already assigned to the same tree.';

-- Fast lookup of active verifiers, optionally filtered by region.
CREATE INDEX IF NOT EXISTS idx_verifier_pool_active
  ON verifier_pool (is_active, region)
  WHERE is_active = TRUE;

-- Supports load-balanced weighted draws (order by assignment_count ASC).
CREATE INDEX IF NOT EXISTS idx_verifier_pool_load
  ON verifier_pool (assignment_count ASC)
  WHERE is_active = TRUE;
