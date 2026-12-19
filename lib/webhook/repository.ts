/**
 * Data access for the webhook dispatch system (migration 007).
 *
 * Thin, hand-written SQL over the shared pg pool — consistent with the rest of
 * the codebase (no ORM). Takes a `Pool` so callers and tests control the
 * connection.
 */

import type { Pool } from 'pg';
import type { DeliveryStatus, WebhookDeliveryRow, WebhookSubscriptionRow } from './types';

/** Active, non-deleted subscriptions that want the given event type. */
export async function getActiveSubscriptionsForEvent(
  pool: Pool,
  eventType: string
): Promise<WebhookSubscriptionRow[]> {
  // event_types = '{}' means "all events"; otherwise the type must be a member.
  const { rows } = await pool.query<WebhookSubscriptionRow>(
    `SELECT *
       FROM webhook_subscriptions
      WHERE is_active = TRUE
        AND deleted_at IS NULL
        AND (cardinality(event_types) = 0 OR $1 = ANY (event_types))`,
    [eventType]
  );
  return rows;
}

/** Insert a fresh delivery row (status 'pending', no attempts yet). */
export async function insertDelivery(
  pool: Pool,
  params: {
    subscriptionId: number;
    eventType: string;
    payload: Record<string, unknown>;
    maxAttempts: number;
  }
): Promise<WebhookDeliveryRow> {
  const { rows } = await pool.query<WebhookDeliveryRow>(
    `INSERT INTO webhook_deliveries
       (subscription_id, event_type, payload, max_attempts)
     VALUES ($1, $2, $3, $4)
     RETURNING *`,
    [params.subscriptionId, params.eventType, JSON.stringify(params.payload), params.maxAttempts]
  );
  return rows[0];
}

/** Register a new webhook subscription for an app or backend. */
export async function insertSubscription(
  pool: Pool,
  params: {
    planterId: number;
    url: string;
    secret: string;
    eventTypes: string[];
    isActive?: boolean;
  }
): Promise<WebhookSubscriptionRow> {
  const { rows } = await pool.query<WebhookSubscriptionRow>(
    `INSERT INTO webhook_subscriptions
       (planter_id, url, secret, event_types, is_active)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [params.planterId, params.url, params.secret, params.eventTypes, params.isActive ?? true]
  );
  return rows[0];
}

export async function listSubscriptions(
  pool: Pool,
  planterId?: number
): Promise<WebhookSubscriptionRow[]> {
  if (planterId !== undefined) {
    const { rows } = await pool.query<WebhookSubscriptionRow>(
      `SELECT *
         FROM webhook_subscriptions
        WHERE planter_id = $1
          AND deleted_at IS NULL
        ORDER BY created_at DESC`,
      [planterId]
    );
    return rows;
  }

  const { rows } = await pool.query<WebhookSubscriptionRow>(
    `SELECT *
       FROM webhook_subscriptions
      WHERE deleted_at IS NULL
      ORDER BY created_at DESC`
  );
  return rows;
}

export async function getDeliveryById(pool: Pool, id: number): Promise<WebhookDeliveryRow | null> {
  const { rows } = await pool.query<WebhookDeliveryRow>(
    `SELECT * FROM webhook_deliveries WHERE id = $1`,
    [id]
  );
  return rows[0] ?? null;
}

export interface WebhookDeliveryWithEndpointRow extends WebhookDeliveryRow {
  endpoint_url: string;
}

export interface ListDeliveriesParams {
  status?: DeliveryStatus;
  eventType?: string;
  limit?: number;
  offset?: number;
}

export interface ListDeliveriesResult {
  deliveries: WebhookDeliveryWithEndpointRow[];
  total: number;
}

/**
 * List webhook deliveries joined with their subscription endpoint URL,
 * supporting optional status and eventType filtering with pagination.
 */
export async function listDeliveries(
  pool: Pool,
  params: ListDeliveriesParams = {}
): Promise<ListDeliveriesResult> {
  const limit = Math.max(1, Math.min(params.limit ?? 50, 200));
  const offset = Math.max(0, params.offset ?? 0);

  const conditions: string[] = [];
  const filterValues: unknown[] = [];

  if (params.status) {
    filterValues.push(params.status);
    conditions.push(`d.status = $${filterValues.length}`);
  }

  if (params.eventType) {
    filterValues.push(params.eventType);
    conditions.push(`d.event_type = $${filterValues.length}`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const countResult = await pool.query<{ total: number }>(
    `SELECT COUNT(*)::int AS total
       FROM webhook_deliveries d
       ${whereClause}`,
    filterValues
  );

  const limitParam = filterValues.length + 1;
  const offsetParam = filterValues.length + 2;

  const { rows } = await pool.query<WebhookDeliveryWithEndpointRow>(
    `SELECT d.*, s.url AS endpoint_url
       FROM webhook_deliveries d
       INNER JOIN webhook_subscriptions s ON s.id = d.subscription_id
       ${whereClause}
      ORDER BY d.created_at DESC, d.id DESC
      LIMIT $${limitParam} OFFSET $${offsetParam}`,
    [...filterValues, limit, offset]
  );

  return {
    deliveries: rows,
    total: Number(countResult.rows[0]?.total ?? 0),
  };
}

export async function getSubscriptionById(
  pool: Pool,
  id: number
): Promise<WebhookSubscriptionRow | null> {
  const { rows } = await pool.query<WebhookSubscriptionRow>(
    `SELECT * FROM webhook_subscriptions WHERE id = $1`,
    [id]
  );
  return rows[0] ?? null;
}

/**
 * Deliveries whose scheduled retry time has arrived. Uses FOR UPDATE SKIP
 * LOCKED so multiple processor invocations can run concurrently without
 * double-dispatching the same row.
 */
export async function claimDueDeliveries(
  pool: Pool,
  limit: number,
  now: Date = new Date(),
  leaseMs = 60_000
): Promise<WebhookDeliveryRow[]> {
  const leaseUntil = new Date(now.getTime() + leaseMs);
  const { rows } = await pool.query<WebhookDeliveryRow>(
    `WITH due AS (
       SELECT id
         FROM webhook_deliveries
        WHERE status = 'retrying'
          AND next_attempt_at IS NOT NULL
          AND next_attempt_at <= $1
          AND attempt_count < max_attempts
        ORDER BY next_attempt_at ASC
        LIMIT $2
        FOR UPDATE SKIP LOCKED
     )
     UPDATE webhook_deliveries AS delivery
        SET next_attempt_at = $3,
            updated_at = NOW()
       FROM due
      WHERE delivery.id = due.id
      RETURNING delivery.*`,
    [now, limit, leaseUntil]
  );
  return rows;
}

export interface RecordAttemptParams {
  deliveryId: number;
  status: DeliveryStatus;
  attemptCount: number;
  httpStatus: number | null;
  responseBody: string | null;
  errorMessage: string | null;
  /** Set when scheduling another retry; null for terminal states. */
  nextAttemptAt: Date | null;
  /** Set on first success. */
  deliveredAt: Date | null;
}

/** Persist the outcome of an attempt and advance the delivery's state. */
export async function recordAttemptResult(
  pool: Pool,
  params: RecordAttemptParams
): Promise<WebhookDeliveryRow> {
  const { rows } = await pool.query<WebhookDeliveryRow>(
    `UPDATE webhook_deliveries
        SET status          = $2,
            attempt_count   = $3,
            http_status     = $4,
            response_body   = $5,
            error_message   = $6,
            next_attempt_at = $7,
            delivered_at    = COALESCE(delivered_at, $8),
            updated_at      = NOW()
      WHERE id = $1
      RETURNING *`,
    [
      params.deliveryId,
      params.status,
      params.attemptCount,
      params.httpStatus,
      params.responseBody,
      params.errorMessage,
      params.nextAttemptAt,
      params.deliveredAt,
    ]
  );
  return rows[0];
}
