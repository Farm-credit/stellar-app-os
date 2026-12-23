-- Administrator-reviewed configuration. Never populate with sample credentials or badges.
CREATE TABLE IF NOT EXISTS planting_partner_funding_destinations (
  partner_org TEXT NOT NULL,
  network TEXT NOT NULL CHECK (network IN ('testnet', 'mainnet')),
  stellar_address TEXT NOT NULL,
  reviewed_by TEXT NOT NULL CHECK (btrim(reviewed_by) <> ''),
  reviewed_at TIMESTAMPTZ NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (partner_org, network)
);
CREATE TABLE IF NOT EXISTS planting_partner_external_certifications (
  partner_org TEXT NOT NULL,
  issuer TEXT NOT NULL CHECK (btrim(issuer) <> ''),
  certificate_id TEXT NOT NULL,
  evidence_url TEXT NOT NULL CHECK (evidence_url LIKE 'https://%'),
  reviewed_by TEXT NOT NULL CHECK (btrim(reviewed_by) <> ''),
  reviewed_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  PRIMARY KEY (partner_org, issuer, certificate_id)
);
