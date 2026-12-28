-- Durable records for farmer cooperatives and collective buyer negotiations.
-- Cooperative membership and pooled contributions are constrained at the database
-- boundary so concurrent API instances cannot create duplicate memberships.
CREATE TABLE IF NOT EXISTS cooperatives (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL,
  founder_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('forming', 'active', 'negotiating', 'suspended', 'completed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cooperative_members (
  cooperative_id TEXT NOT NULL REFERENCES cooperatives(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  wallet_address TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('founder', 'farmer', 'buyer', 'steward')),
  share_weight_percent NUMERIC(7,4) NOT NULL DEFAULT 0 CHECK (share_weight_percent >= 0 AND share_weight_percent <= 100),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (cooperative_id, member_id),
  UNIQUE (cooperative_id, wallet_address)
);

CREATE TABLE IF NOT EXISTS cooperative_pooled_projects (
  cooperative_id TEXT NOT NULL REFERENCES cooperatives(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  contribution_tons NUMERIC(18,4) NOT NULL CHECK (contribution_tons > 0),
  contributed_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pooled' CHECK (status IN ('pooled', 'reserved', 'settled', 'withdrawn')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (cooperative_id, project_id, contributed_by)
);

CREATE TABLE IF NOT EXISTS cooperative_bargaining_rounds (
  id TEXT PRIMARY KEY,
  cooperative_id TEXT NOT NULL REFERENCES cooperatives(id) ON DELETE CASCADE,
  target_quantity_tons NUMERIC(18,4) NOT NULL CHECK (target_quantity_tons > 0),
  floor_price_per_ton NUMERIC(18,6) NOT NULL CHECK (floor_price_per_ton > 0),
  deadline_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'accepted', 'rejected', 'expired', 'finalized')),
  buyer_id TEXT,
  offer_price_per_ton NUMERIC(18,6),
  offer_quantity_tons NUMERIC(18,4),
  offer_terms TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cooperative_bargaining_votes (
  round_id TEXT NOT NULL REFERENCES cooperative_bargaining_rounds(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  vote TEXT NOT NULL CHECK (vote IN ('accept', 'reject')),
  voted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (round_id, member_id)
);

CREATE TABLE IF NOT EXISTS cooperative_payouts (
  id BIGSERIAL PRIMARY KEY,
  cooperative_id TEXT NOT NULL REFERENCES cooperatives(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  recipient_id TEXT NOT NULL,
  amount NUMERIC(20,7) NOT NULL CHECK (amount >= 0),
  tx_hash TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'submitted', 'confirmed', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cooperative_members_member ON cooperative_members(member_id);
CREATE INDEX IF NOT EXISTS idx_cooperative_projects_project ON cooperative_pooled_projects(project_id);
CREATE INDEX IF NOT EXISTS idx_cooperative_rounds_coop_status ON cooperative_bargaining_rounds(cooperative_id, status, deadline_at);
CREATE INDEX IF NOT EXISTS idx_cooperative_payouts_coop_created ON cooperative_payouts(cooperative_id, created_at DESC);
