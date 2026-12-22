-- #1632: hosted checkout plans and one funded tree entitlement per paid period.
-- Separate from the legacy subscription API, which accepts caller-supplied wallets.
CREATE TABLE IF NOT EXISTS recurring_tree_plans (
  id UUID PRIMARY KEY,
  wallet TEXT NOT NULL,
  cadence TEXT NOT NULL CHECK (cadence IN ('month', 'year')),
  stripe_price_id TEXT NOT NULL,
  stripe_checkout_id TEXT UNIQUE,
  stripe_subscription_id TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS recurring_tree_plans_wallet_idx ON recurring_tree_plans(wallet);
CREATE TABLE IF NOT EXISTS recurring_tree_funding (
  id BIGSERIAL PRIMARY KEY,
  plan_id UUID NOT NULL REFERENCES recurring_tree_plans(id),
  stripe_invoice_id TEXT NOT NULL UNIQUE,
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  paid_at TIMESTAMPTZ NOT NULL,
  tree_ref TEXT UNIQUE REFERENCES trees(tree_ref),
  UNIQUE (plan_id, period_start),
  CHECK (period_end > period_start)
);
