-- Rollback for 036_add_planter_payout_anchor_status.sql
-- NOTE: restoring NOT NULL on tx_hash / planter_id / paid_at / tax_year is only
-- safe after back-filling anchor-created payout rows.

DROP INDEX IF EXISTS idx_pp_offramp_status;
DROP INDEX IF EXISTS uq_pp_anchor_transaction;

ALTER TABLE planter_payouts
  DROP COLUMN IF EXISTS last_callback_at,
  DROP COLUMN IF EXISTS status_history,
  DROP COLUMN IF EXISTS retry_count,
  DROP COLUMN IF EXISTS failure_code,
  DROP COLUMN IF EXISTS status_message,
  DROP COLUMN IF EXISTS anchor_status,
  DROP COLUMN IF EXISTS offramp_status,
  DROP COLUMN IF EXISTS offramp_currency,
  DROP COLUMN IF EXISTS stellar_transaction_id,
  DROP COLUMN IF EXISTS external_transaction_id,
  DROP COLUMN IF EXISTS anchor_transaction_id;
