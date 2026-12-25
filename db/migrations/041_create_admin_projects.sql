-- Migration 041: Admin Projects Management tables
-- Stores live project metadata, milestones, reward pool allocations, and admin audit logs.

CREATE TABLE IF NOT EXISTS admin_projects (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  project_type TEXT NOT NULL DEFAULT 'Reforestation',
  lifecycle_status TEXT NOT NULL DEFAULT 'Under Review',
  location TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT '',
  developer TEXT NOT NULL DEFAULT '',
  methodology TEXT NOT NULL DEFAULT '',
  registry TEXT NOT NULL DEFAULT '',
  registry_project_id TEXT NOT NULL DEFAULT '',
  vintage_year INTEGER NOT NULL DEFAULT EXTRACT(YEAR FROM NOW()),
  start_date TEXT NOT NULL DEFAULT '',
  expected_crediting_end_date TEXT NOT NULL DEFAULT '',
  price_per_ton_usd NUMERIC(12, 2) NOT NULL DEFAULT 0,
  available_supply_tons NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_issued_tons NUMERIC(14, 2) NOT NULL DEFAULT 0,
  buffer_pool_percent NUMERIC(5, 2) NOT NULL DEFAULT 0,
  estimated_annual_removal_tons NUMERIC(14, 2) NOT NULL DEFAULT 0,
  risk_rating TEXT NOT NULL DEFAULT 'Medium',
  co_benefits JSONB NOT NULL DEFAULT '[]'::jsonb,
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  verification_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  verification_notes TEXT NOT NULL DEFAULT '',
  revision_notes TEXT,
  reward_pool_allocation_usd NUMERIC(14, 2) NOT NULL DEFAULT 0,
  reward_pool_asset TEXT NOT NULL DEFAULT 'USDC',
  mrv_documents JSONB NOT NULL DEFAULT '[]'::jsonb,
  credit_issuance_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_updated_by TEXT NOT NULL DEFAULT 'System',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS admin_project_milestones (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES admin_projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  target_date TEXT,
  completed_at TIMESTAMPTZ,
  reward_allocation_usd NUMERIC(14, 2) NOT NULL DEFAULT 0,
  indexer_tx_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admin_project_activity_logs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES admin_projects(id) ON DELETE CASCADE,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_projects_status ON admin_projects (lifecycle_status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_admin_project_milestones_project ON admin_project_milestones (project_id);
CREATE INDEX IF NOT EXISTS idx_admin_project_activity_project ON admin_project_activity_logs (project_id, created_at DESC);
