/**
 * Postgres persistence for seller payout configurations (#2007).
 * Tables: db/migrations/045_create_seller_payout_configs.sql
 * Audit: admin_audit_log (action = 'payout_wallet_config_update')
 */
import type { Pool } from 'pg';
import type { PayoutConfiguration } from './schema';

type Queryable = Pick<Pool, 'query'>;

export const PAYOUT_AUDIT_ACTION = 'payout_wallet_config_update';

interface PayoutConfigRow {
  owner_wallet: string;
  mode: PayoutConfiguration['mode'];
  destinations: PayoutConfiguration['destinations'];
  multisig: PayoutConfiguration['multisig'];
  updated_at: Date;
}

export interface PayoutConfigRecord extends PayoutConfiguration {
  ownerWallet: string;
  updatedAt: string | null;
}

function mapRow(row: PayoutConfigRow): PayoutConfigRecord {
  return {
    ownerWallet: row.owner_wallet,
    mode: row.mode,
    destinations: row.destinations,
    multisig: row.multisig ?? null,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

export async function getPayoutConfiguration(
  db: Queryable,
  ownerWallet: string
): Promise<PayoutConfigRecord | null> {
  const { rows } = await db.query<PayoutConfigRow>(
    `SELECT owner_wallet, mode, destinations, multisig, updated_at
       FROM seller_payout_configs
      WHERE owner_wallet = $1`,
    [ownerWallet]
  );
  return rows[0] ? mapRow(rows[0]) : null;
}

/**
 * Upsert the payout configuration for an owner and append an audit record.
 * Both writes happen in a single SQL statement so a config change is never
 * saved without its audit entry.
 */
export async function savePayoutConfiguration(
  db: Queryable,
  ownerWallet: string,
  config: PayoutConfiguration,
  audience: { ip?: string | null; userAgent?: string | null } = {}
): Promise<PayoutConfigRecord> {
  const details = {
    mode: config.mode,
    destinations: config.destinations,
    multisig: config.multisig ?? null,
    ...(audience.ip ? { ip: audience.ip } : {}),
    ...(audience.userAgent ? { userAgent: audience.userAgent } : {}),
  };

  const { rows } = await db.query<PayoutConfigRow>(
    `WITH upserted AS (
       INSERT INTO seller_payout_configs (owner_wallet, mode, destinations, multisig, updated_at)
       VALUES ($1, $2, $3::jsonb, $4::jsonb, NOW())
       ON CONFLICT (owner_wallet) DO UPDATE
         SET mode = EXCLUDED.mode,
             destinations = EXCLUDED.destinations,
             multisig = EXCLUDED.multisig,
             updated_at = NOW()
       RETURNING owner_wallet, mode, destinations, multisig, updated_at
     ),
     audited AS (
       INSERT INTO admin_audit_log (actor_id, action, resource, details, created_at)
       VALUES ($1, $5, $1, $6::jsonb, NOW())
     )
     SELECT owner_wallet, mode, destinations, multisig, updated_at FROM upserted`,
    [
      ownerWallet,
      config.mode,
      JSON.stringify(config.destinations),
      config.multisig ? JSON.stringify(config.multisig) : null,
      PAYOUT_AUDIT_ACTION,
      JSON.stringify(details),
    ]
  );

  const row = rows[0];
  if (!row) throw new Error('[payout-wallets] upsert returned no row');
  return mapRow(row);
}
