-- Migration: 031_create_seed_distribution_module.sql
-- Issue #1709: Native plant seed distribution tracking module.
--
-- Extends the seed tables introduced in 002_create_species_catalogue.sql with
-- batch codes, provenance events, distribution statuses, and tree-profile
-- links so a seed batch can be traced from collection to planting.

-- Seed banks operated by partner organisations
ALTER TABLE seed_banks
  ADD COLUMN IF NOT EXISTS region TEXT,
  ADD COLUMN IF NOT EXISTS used_kg NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';

CREATE INDEX IF NOT EXISTS idx_sb_status ON seed_banks (status);

-- Seed batches tracked from collection through to planting
ALTER TABLE seed_batches
  ADD COLUMN IF NOT EXISTS batch_code TEXT,
  ADD COLUMN IF NOT EXISTS species TEXT,
  ADD COLUMN IF NOT EXISTS scientific_name TEXT,
  ADD COLUMN IF NOT EXISTS collected_by TEXT,
  ADD COLUMN IF NOT EXISTS tree_profile_id TEXT,
  ADD COLUMN IF NOT EXISTS provenance_notes TEXT,
  ADD COLUMN IF NOT EXISTS germination_rate NUMERIC(5, 2),
  ADD COLUMN IF NOT EXISTS quantity_remaining_kg NUMERIC(12, 3);

UPDATE seed_batches
SET batch_code = 'SB-' || id
WHERE batch_code IS NULL;

UPDATE seed_batches
SET species = species_slug
WHERE species IS NULL;

UPDATE seed_batches
SET quantity_remaining_kg = quantity_kg
WHERE quantity_remaining_kg IS NULL;

ALTER TABLE seed_batches
  ALTER COLUMN batch_code SET NOT NULL,
  ALTER COLUMN quantity_remaining_kg SET NOT NULL,
  ALTER COLUMN quantity_remaining_kg SET DEFAULT 0,
  ALTER COLUMN species_slug DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_sbat_batch_code ON seed_batches (batch_code);
CREATE INDEX IF NOT EXISTS idx_sbat_tree_profile ON seed_batches (tree_profile_id);

-- Immutable provenance events for each seed batch
CREATE TABLE IF NOT EXISTS seed_provenance_events (
  id            BIGSERIAL   PRIMARY KEY,
  batch_id      BIGINT      NOT NULL REFERENCES seed_batches (id) ON DELETE CASCADE,
  stage         TEXT        NOT NULL
                CHECK (stage IN ('collection', 'storage', 'distribution', 'planting')),
  occurred_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  location      TEXT,
  actor         TEXT,
  notes         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_spe_batch_occurred
  ON seed_provenance_events (batch_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_spe_stage ON seed_provenance_events (stage);

-- Distribution of seed batches from seed banks to nurseries / planting sites
ALTER TABLE seed_distributions
  ADD COLUMN IF NOT EXISTS nursery_id TEXT,
  ADD COLUMN IF NOT EXISTS planting_site_id TEXT,
  ADD COLUMN IF NOT EXISTS tree_profile_id TEXT,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'in_transit', 'received', 'planted', 'cancelled')),
  ADD COLUMN IF NOT EXISTS received_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS notes TEXT;

CREATE INDEX IF NOT EXISTS idx_sd_status ON seed_distributions (status);
CREATE INDEX IF NOT EXISTS idx_sd_tree_profile ON seed_distributions (tree_profile_id);
