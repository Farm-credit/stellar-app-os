import { Pool, types } from 'pg';

// Parse BIGINT (oid 20) as a plain JavaScript number rather than a string.
// All ids used in this app fit comfortably within Number.MAX_SAFE_INTEGER,
// and downstream code (route handlers, tests) expects numeric ids.  This
// must run before any Pool is constructed.
types.setTypeParser(20, (value: string) => Number.parseInt(value, 10));

// Singleton pool — reused across Next.js API routes and the indexer worker.
// Reads DATABASE_URL from the environment (postgres://user:pass@host:5432/db).
let pool: Pool | null = null;

export function getPool(): Pool {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL environment variable is not set');
    }
    pool = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });

    pool.on('error', (err) => {
      console.error('[db] unexpected pool error', err);
    });
  }
  return pool;
}

export async function query<T = Record<string, unknown>>(
  text: string,
  params?: unknown[]
): Promise<T[]> {
  const { rows } = await getPool().query(text, params);
  return rows as T[];
}

// ---------------------------------------------------------------------------
// CarbonCredits settlement records + retry queue
// ---------------------------------------------------------------------------

export type SettlementStatus = 'pending' | 'settled' | 'failed' | 'compensated';

export interface SettlementRecord {
  id: number;
  sponsor: string;
  paymentId: string;
  amount: number;
  status: SettlementStatus;
  txHash: string | null;
  retryAttempts: number;
  lastError: string | null;
  nextRetryAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UpsertSettlementInput {
  sponsor: string;
  paymentId: string;
  amount: number;
  status?: SettlementStatus;
  txHash?: string | null;
  lastError?: string | null;
  nextRetryAt?: Date | null;
}

const SETTLEMENT_TABLE = 'carbon_credit_settlements';

let schemaReady: Promise<void> | null = null;

/**
 * Ensures the settlement table exists. Safe to call repeatedly; the DDL is
 * idempotent and only executed once per process.
 */
export function ensureSettlementSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      const db = getPool();
      await db.query(`
        CREATE TABLE IF NOT EXISTS ${SETTLEMENT_TABLE} (
          id BIGSERIAL PRIMARY KEY,
          sponsor TEXT NOT NULL,
          payment_id TEXT NOT NULL,
          amount BIGINT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          tx_hash TEXT,
          retry_attempts INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          next_retry_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (sponsor, payment_id)
        )
      `);
      await db.query(
        `CREATE INDEX IF NOT EXISTS idx_${SETTLEMENT_TABLE}_status ON ${SETTLEMENT_TABLE} (status)`
      );
      await db.query(
        `CREATE INDEX IF NOT EXISTS idx_${SETTLEMENT_TABLE}_next_retry ON ${SETTLEMENT_TABLE} (next_retry_at)`
      );
    })().catch((err) => {
      // Allow a later call to retry schema creation if it failed.
      schemaReady = null;
      throw err;
    });
  }
  return schemaReady;
}

function mapSettlementRow(row: Record<string, unknown>): SettlementRecord {
  return {
    id: Number(row.id),
    sponsor: String(row.sponsor),
    paymentId: String(row.payment_id),
    amount: Number(row.amount),
    status: row.status as SettlementStatus,
    txHash: row.tx_hash === null || row.tx_hash === undefined ? null : String(row.tx_hash),
    retryAttempts: Number(row.retry_attempts ?? 0),
    lastError:
      row.last_error === null || row.last_error === undefined ? null : String(row.last_error),
    nextRetryAt: row.next_retry_at ? new Date(row.next_retry_at as string) : null,
    createdAt: new Date(row.created_at as string),
    updatedAt: new Date(row.updated_at as string),
  };
}

/**
 * Inserts a settlement record, or returns the existing one for the same
 * (sponsor, paymentId) pair. Used to make sponsor payment settlement
 * idempotent: a repeated request for the same payment never double-settles.
 */
export async function upsertSettlement(input: UpsertSettlementInput): Promise<SettlementRecord> {
  await ensureSettlementSchema();
  const db = getPool();
  const { rows } = await db.query(
    `INSERT INTO ${SETTLEMENT_TABLE}
       (sponsor, payment_id, amount, status, tx_hash, last_error, next_retry_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (sponsor, payment_id) DO UPDATE
       SET amount = CASE
             WHEN ${SETTLEMENT_TABLE}.status = 'settled' THEN ${SETTLEMENT_TABLE}.amount
             ELSE EXCLUDED.amount
           END,
           status = CASE
             WHEN ${SETTLEMENT_TABLE}.status = 'settled' THEN ${SETTLEMENT_TABLE}.status
             ELSE EXCLUDED.status
           END,
           tx_hash = COALESCE(EXCLUDED.tx_hash, ${SETTLEMENT_TABLE}.tx_hash),
           last_error = CASE
             WHEN ${SETTLEMENT_TABLE}.status = 'settled' THEN NULL
             ELSE EXCLUDED.last_error
           END,
           next_retry_at = CASE
             WHEN ${SETTLEMENT_TABLE}.status = 'settled' THEN NULL
             ELSE EXCLUDED.next_retry_at
           END,
           updated_at = NOW()
     RETURNING *`,
    [
      input.sponsor,
      input.paymentId,
      input.amount,
      input.status ?? 'pending',
      input.txHash ?? null,
      input.lastError ?? null,
      input.nextRetryAt ?? null,
    ]
  );
  return mapSettlementRow(rows[0]);
}

export async function getSettlement(
  sponsor: string,
  paymentId: string
): Promise<SettlementRecord | null> {
  await ensureSettlementSchema();
  const db = getPool();
  const { rows } = await db.query(
    `SELECT * FROM ${SETTLEMENT_TABLE} WHERE sponsor = $1 AND payment_id = $2`,
    [sponsor, paymentId]
  );
  return rows.length > 0 ? mapSettlementRow(rows[0]) : null;
}

export async function markSettlementSettled(
  sponsor: string,
  paymentId: string,
  txHash: string
): Promise<SettlementRecord | null> {
  await ensureSettlementSchema();
  const db = getPool();
  const { rows } = await db.query(
    `UPDATE ${SETTLEMENT_TABLE}
        SET status = 'settled',
            tx_hash = $3,
            last_error = NULL,
            next_retry_at = NULL,
            updated_at = NOW()
      WHERE sponsor = $1 AND payment_id = $2
      RETURNING *`,
    [sponsor, paymentId, txHash]
  );
  return rows.length > 0 ? mapSettlementRow(rows[0]) : null;
}

/**
 * Records a failed settlement attempt, increments the retry counter and
 * schedules the next retry using exponential backoff (capped at 1 hour).
 */
export async function markSettlementFailed(
  sponsor: string,
  paymentId: string,
  errorMessage: string,
  baseDelayMs = 30_000
): Promise<SettlementRecord | null> {
  await ensureSettlementSchema();
  const db = getPool();
  const { rows } = await db.query(
    `UPDATE ${SETTLEMENT_TABLE}
        SET status = 'failed',
            retry_attempts = retry_attempts + 1,
            last_error = $3,
            next_retry_at = NOW() + (LEAST(POWER(2, retry_attempts) * $4, 3600000) * INTERVAL '1 millisecond'),
            updated_at = NOW()
      WHERE sponsor = $1 AND payment_id = $2
      RETURNING *`,
    [sponsor, paymentId, errorMessage, baseDelayMs]
  );
  return rows.length > 0 ? mapSettlementRow(rows[0]) : null;
}

/**
 * Marks a settlement as compensated after a failed on-chain settlement so
 * downstream accounting can reconcile the payment without silent success.
 */
export async function markSettlementCompensated(
  sponsor: string,
  paymentId: string,
  reason: string
): Promise<SettlementRecord | null> {
  await ensureSettlementSchema();
  const db = getPool();
  const { rows } = await db.query(
    `UPDATE ${SETTLEMENT_TABLE}
        SET status = 'compensated',
            last_error = $3,
            next_retry_at = NULL,
            updated_at = NOW()
      WHERE sponsor = $1 AND payment_id = $2
      RETURNING *`,
    [sponsor, paymentId, reason]
  );
  return rows.length > 0 ? mapSettlementRow(rows[0]) : null;
}

/**
 * Returns settlements that are due for retry (failed and past next_retry_at,
 * or pending with no tx hash).
 */
export async function getDueSettlements(limit = 50): Promise<SettlementRecord[]> {
  await ensureSettlementSchema();
  const db = getPool();
  const { rows } = await db.query(
    `SELECT * FROM ${SETTLEMENT_TABLE}
      WHERE (status = 'failed' AND (next_retry_at IS NULL OR next_retry_at <= NOW()))
         OR (status = 'pending' AND tx_hash IS NULL)
      ORDER BY COALESCE(next_retry_at, created_at) ASC
      LIMIT $1`,
    [limit]
  );
  return rows.map(mapSettlementRow);
}
