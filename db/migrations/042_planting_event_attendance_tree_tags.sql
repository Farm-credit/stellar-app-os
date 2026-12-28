-- QR attendance passes and tree asset tagging for community planting events.
--
-- 1. Every RSVP gets a unique attendance pass token that is rendered as a QR
--    code in the volunteer's account and scanned by the event coordinator.
-- 2. Coordinators tag each tree planted during the workday with a unique asset
--    identifier, QR payload, and optional off-chain metadata.
-- 3. On-chain registration with the Soroban tree registry is tracked per tag
--    so failed registrations can be retried without losing the local record.

CREATE TABLE planting_event_attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES planting_events(id) ON DELETE CASCADE,
  volunteer_id uuid NOT NULL UNIQUE REFERENCES planting_event_volunteers(id) ON DELETE CASCADE,
  wallet text NOT NULL,
  qr_token text NOT NULL UNIQUE CHECK (length(qr_token) BETWEEN 16 AND 128),
  checked_in_at timestamptz,
  checked_in_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, volunteer_id)
);
CREATE INDEX planting_event_attendance_event_idx
  ON planting_event_attendance(event_id, created_at, id);

-- Existing RSVPs receive a pass immediately so no volunteer is left without
-- an attendance QR code after deployment.
INSERT INTO planting_event_attendance (event_id, volunteer_id, wallet, qr_token)
SELECT event_id, id, wallet, gen_random_uuid()::text
FROM planting_event_volunteers
ON CONFLICT DO NOTHING;

CREATE TABLE planting_event_tree_tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES planting_events(id) ON DELETE CASCADE,
  asset_id text NOT NULL UNIQUE CHECK (length(asset_id) BETWEEN 8 AND 120),
  species text NOT NULL CHECK (length(species) BETWEEN 1 AND 100),
  qr_payload text NOT NULL UNIQUE CHECK (length(qr_payload) BETWEEN 1 AND 500),
  volunteer_id uuid REFERENCES planting_event_volunteers(id) ON DELETE SET NULL,
  planter_wallet text NOT NULL,
  latitude double precision CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90)),
  longitude double precision CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180)),
  notes text CHECK (notes IS NULL OR length(notes) <= 500),
  created_by_wallet text NOT NULL,
  chain_network text NOT NULL CHECK (chain_network IN ('testnet', 'mainnet')),
  chain_status text NOT NULL DEFAULT 'pending'
    CHECK (chain_status IN ('pending', 'confirmed', 'failed')),
  tree_registry_id bigint CHECK (tree_registry_id IS NULL OR tree_registry_id >= 0),
  chain_tx_hash text,
  chain_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX planting_event_tree_tags_event_idx
  ON planting_event_tree_tags(event_id, created_at DESC, id);
CREATE INDEX planting_event_tree_tags_retry_idx
  ON planting_event_tree_tags(event_id)
  WHERE chain_status <> 'confirmed';

-- These tables are accessed only through the server's authenticated API.
REVOKE ALL ON planting_event_attendance, planting_event_tree_tags FROM PUBLIC;
