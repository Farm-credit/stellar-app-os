/**
 * Idempotent persistence for SEP-24 / SEP-31 anchor callback status updates.
 *
 * Rows live in `planter_payouts` (migration 009, extended by migration 036).
 * Duplicate callbacks (same anchor transaction, status, external reference and
 * message) are ignored, and terminal statuses are never overwritten by stale
 * in-flight callbacks.
 */

import type { Pool, PoolClient } from 'pg';
import { getPool } from '@/lib/db/client';
import type { AnchorCallbackPayload } from '@/lib/stellar/anchor-payout';
import {
  normalizeAnchorStatus,
  type OffRampTrackerStatus,
} from '@/lib/stellar/offramp-tracker';

export interface Queryable {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    params?: unknown[]
  ): Promise<{ rows: T[]; rowCount?: number | null }>;
}

interface Connectable extends Queryable {
  connect?: () => Promise<PoolClient>;
}

export interface ApplyAnchorCallbackOptions {
  db?: Connectable;
  now?: Date;
}

export interface AnchorPayoutUpdateResult {
  action: 'inserted' | 'updated' | 'unchanged';
  duplicate: boolean;
  planterPayoutId: number | null;
  anchorTransactionId: string;
  status: OffRampTrackerStatus;
  rawStatus: string;
}

export interface StatusHistoryEntry {
  callbackKey: string;
  status: OffRampTrackerStatus;
  rawStatus: string;
  message?: string;
  externalTransactionId?: string;
  recordedAt: string;
}

const STATUS_RANK: Record<OffRampTrackerStatus, number> = {
  pending_kyc: 0,
  pending_transfer: 1,
  processing: 2,
  settled: 3,
  failed: 3,
  refunded: 3,
};

export function isTerminalStatus(status: OffRampTrackerStatus): boolean {
  return status === 'settled' || status === 'failed' || status === 'refunded';
}

/**
 * A terminal payout status must not be replaced by a non-terminal update.
 */
export function shouldIgnoreStaleUpdate(
  existingStatus: string | null | undefined,
  incomingStatus: OffRampTrackerStatus
): boolean {
  if (!existingStatus) return false;
  const existing = normalizeAnchorStatus(existingStatus);
  if (!isTerminalStatus(existing)) return false;
  return !isTerminalStatus(incomingStatus);
}

export function buildCallbackKey(payload: AnchorCallbackPayload): string {
  return [
    payload.rawStatus,
    payload.externalTransactionId ?? '',
    payload.message ?? '',
  ].join('|');
}

export function buildHistoryEntry(
  payload: AnchorCallbackPayload,
  status: OffRampTrackerStatus,
  recordedAt: string
): StatusHistoryEntry {
  return {
    callbackKey: buildCallbackKey(payload),
    status,
    rawStatus: payload.rawStatus,
    message: payload.message,
    externalTransactionId: payload.externalTransactionId,
    recordedAt,
  };
}

function parseHistory(value: unknown): StatusHistoryEntry[] {
  if (Array.isArray(value)) return value as StatusHistoryEntry[];
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? (parsed as StatusHistoryEntry[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function toAmount(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Apply a verified anchor callback to `planter_payouts` idempotently.
 *
 * - Uses `SELECT ... FOR UPDATE` inside a transaction when the provided db is a
 *   pg Pool so concurrent duplicate callbacks are serialised.
 * - Returns `{ duplicate: true, action: 'unchanged' }` when the callback was
 *   already processed or is stale.
 */
export async function applyAnchorCallback(
  payload: AnchorCallbackPayload,
  options: ApplyAnchorCallbackOptions = {}
): Promise<AnchorPayoutUpdateResult> {
  const poolLike = (options.db ?? (getPool() as unknown as Connectable)) as Connectable;
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const status = normalizeAnchorStatus(payload.rawStatus);

  const client = typeof poolLike.connect === 'function' ? await poolLike.connect() : null;
  const db = (client ?? poolLike) as unknown as Queryable;

  try {
    if (client) await db.query('BEGIN');

    const existingResult = await db.query<{
      id: number;
      offramp_status: string | null;
      anchor_status: string | null;
      external_transaction_id: string | null;
      status_history: unknown;
      planter_id: number | null;
    }>(
      `SELECT id, offramp_status, anchor_status, external_transaction_id,
              status_history, planter_id
         FROM planter_payouts
        WHERE anchor_transaction_id = $1
        FOR UPDATE`,
      [payload.id]
    );

    const existing = existingResult.rows[0];

    if (existing) {
      const history = parseHistory(existing.status_history);
      const callbackKey = buildCallbackKey(payload);
      const alreadyRecorded = history.some((entry) => entry.callbackKey === callbackKey);

      if (
        alreadyRecorded ||
        shouldIgnoreStaleUpdate(existing.offramp_status ?? existing.anchor_status, status)
      ) {
        if (client) await db.query('COMMIT');
        return {
          action: 'unchanged',
          duplicate: true,
          planterPayoutId: existing.id,
          anchorTransactionId: payload.id,
          status: normalizeAnchorStatus(existing.offramp_status ?? existing.anchor_status ?? status),
          rawStatus: payload.rawStatus,
        };
      }

      const entry = buildHistoryEntry(payload, status, nowIso);
      const nextHistory = [...history, entry];
      const amount = toAmount(payload.amountOut ?? payload.amountIn);
      const failureCode =
        status === 'failed' ? payload.rawStatus : status === 'refunded' ? 'refunded' : null;

      await db.query(
        `UPDATE planter_payouts
            SET offramp_status         = $2,
                anchor_status          = $3,
                offramp_currency       = COALESCE($4, offramp_currency),
                status_message         = COALESCE($5, status_message),
                external_transaction_id = COALESCE($6, external_transaction_id),
                stellar_transaction_id = COALESCE($7, stellar_transaction_id),
                failure_code           = $8,
                paid_at                = CASE
                                           WHEN $2 = 'settled' AND paid_at IS NULL THEN $9::timestamptz
                                           ELSE paid_at
                                         END,
                amount                 = COALESCE($10::numeric, amount),
                asset_code             = COALESCE($4, asset_code),
                status_history         = $11::jsonb,
                last_callback_at       = $9::timestamptz,
                updated_at             = $9::timestamptz
          WHERE id = $1`,
        [
          existing.id,
          status,
          payload.rawStatus,
          payload.currency ?? null,
          payload.message ?? null,
          payload.externalTransactionId ?? null,
          payload.stellarTransactionId ?? null,
          failureCode,
          nowIso,
          amount,
          JSON.stringify(nextHistory),
        ]
      );

      if (client) await db.query('COMMIT');
      return {
        action: 'updated',
        duplicate: false,
        planterPayoutId: existing.id,
        anchorTransactionId: payload.id,
        status,
        rawStatus: payload.rawStatus,
      };
    }

    // Resolve an existing planter by Stellar address when available.
    let planterId: number | null = null;
    let stellarAddress = payload.account ?? null;
    if (payload.account) {
      const planterResult = await db.query<{ id: number; stellar_address: string }>(
        `SELECT id, stellar_address
           FROM planters
          WHERE stellar_address = $1
            AND deleted_at IS NULL
          LIMIT 1`,
        [payload.account]
      );
      const planter = planterResult.rows[0];
      if (planter) {
        planterId = planter.id;
        stellarAddress = planter.stellar_address;
      }
    }

    const history = [buildHistoryEntry(payload, status, nowIso)];
    const amount = toAmount(payload.amountOut ?? payload.amountIn) ?? 0;
    const failureCode =
      status === 'failed' ? payload.rawStatus : status === 'refunded' ? 'refunded' : null;

    const inserted = await db.query<{ id: number }>(
      `INSERT INTO planter_payouts (
         planter_id, tx_hash, stellar_address, paid_at, asset_code, asset_issuer,
         amount, payout_type, memo, anchor_transaction_id, external_transaction_id,
         stellar_transaction_id, offramp_currency, offramp_status, anchor_status,
         status_message, failure_code, status_history, last_callback_at,
         created_at, updated_at
       ) VALUES (
         $1, NULL, $2, $3::timestamptz, $4, NULL,
         $5::numeric, 'direct', $6, $7, $8,
         $9, $10, $11, $12,
         $13, $14, $15::jsonb, $16,
         $16, $16
       )
       ON CONFLICT (anchor_transaction_id) WHERE anchor_transaction_id IS NOT NULL
       DO NOTHING
       RETURNING id`,
      [
        planterId,
        stellarAddress ?? '',
        status === 'settled' ? nowIso : null,
        payload.currency ?? 'XLM',
        amount,
        payload.message ?? null,
        payload.id,
        payload.externalTransactionId ?? null,
        payload.stellarTransactionId ?? null,
        payload.currency ?? null,
        status,
        payload.rawStatus,
        payload.message ?? null,
        failureCode,
        JSON.stringify(history),
        nowIso,
      ]
    );

    if (client) await db.query('COMMIT');

    const insertedId = inserted.rows[0]?.id ?? null;
    if (insertedId === null) {
      // Lost a race with a concurrent duplicate insert — treat as duplicate.
      return {
        action: 'unchanged',
        duplicate: true,
        planterPayoutId: null,
        anchorTransactionId: payload.id,
        status,
        rawStatus: payload.rawStatus,
      };
    }

    return {
      action: 'inserted',
      duplicate: false,
      planterPayoutId: insertedId,
      anchorTransactionId: payload.id,
      status,
      rawStatus: payload.rawStatus,
    };
  } catch (error) {
    if (client) {
      try {
        await db.query('ROLLBACK');
      } catch {
        // ignore rollback failures
      }
    }
    throw error;
  } finally {
    if (client) client.release();
  }
}

/**
 * Fetch the latest persisted anchor status for a transaction id.
 */
export async function getAnchorPayoutByTransactionId(
  anchorTransactionId: string,
  db?: Queryable
): Promise<{
  id: number;
  anchorTransactionId: string;
  status: OffRampTrackerStatus;
  rawStatus: string | null;
  currency: string | null;
  message: string | null;
  retryCount: number;
  history: StatusHistoryEntry[];
} | null> {
  const runner = (db ?? getPool()) as unknown as Queryable;
  const result = await runner.query<{
    id: number;
    anchor_transaction_id: string;
    offramp_status: string | null;
    anchor_status: string | null;
    offramp_currency: string | null;
    status_message: string | null;
    retry_count: number;
    status_history: unknown;
  }>(
    `SELECT id, anchor_transaction_id, offramp_status, anchor_status,
            offramp_currency, status_message, retry_count, status_history
       FROM planter_payouts
      WHERE anchor_transaction_id = $1
      LIMIT 1`,
    [anchorTransactionId]
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    anchorTransactionId: row.anchor_transaction_id,
    status: normalizeAnchorStatus(row.offramp_status ?? row.anchor_status ?? 'processing'),
    rawStatus: row.anchor_status,
    currency: row.offramp_currency,
    message: row.status_message,
    retryCount: row.retry_count,
    history: parseHistory(row.status_history),
  };
}

export type { Pool };
