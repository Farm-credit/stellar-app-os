-- Migration: 003_create_planting_waitlist.sql
-- Stores sponsor planting waitlist entries and zone-based sponsorship metadata.

CREATE TABLE IF NOT EXISTS planting_waitlist (
  id                   BIGSERIAL    PRIMARY KEY,
  sponsor_email        TEXT         NOT NULL,
  sponsor_name         TEXT         NOT NULL,
  tree_id              TEXT,
  species              TEXT,
  region               TEXT,
  status               TEXT         NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'assigned', 'cancelled')),
  estimated_wait_days  INT,
  assigned_planter_id  TEXT,
  assigned_at          TIMESTAMPTZ,
  sponsor_id           UUID,
  planting_location_id INT,
  position             INT,
  created_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- Prevent a sponsor from holding multiple active waitlist entries for the
-- same planting zone. Only 'waiting' rows are constrained so historical
-- (assigned/cancelled) entries are preserved.
CREATE UNIQUE INDEX IF NOT EXISTS idx_waitlist_sponsor_location_waiting
  ON planting_waitlist (sponsor_id, planting_location_id)
  WHERE status = 'waiting';

-- Support computing waitlist position per zone.
CREATE INDEX IF NOT EXISTS idx_waitlist_location_status
  ON planting_waitlist (planting_location_id, status, created_at);
