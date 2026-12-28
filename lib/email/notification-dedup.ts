import type { Pool } from 'pg';
import { getPool } from '@/lib/db/client';

export interface NotificationClaimParams {
  dedupKey: string;
  notificationType: string;
  treeId: string;
  recipientEmail: string;
  source?: string;
}

const inMemoryClaims = new Set<string>();

/**
 * Builds a deterministic, case-insensitive deduplication key for a tree
 * verification email notification.
 */
export function buildTreeVerifiedDedupKey(treeId: string, sponsorEmail: string): string {
  return `tree_verified:${treeId.trim()}:${sponsorEmail.trim().toLowerCase()}`;
}

function getPoolIfConfigured(poolOverride?: Pool | null): Pool | null {
  if (poolOverride !== undefined) {
    return poolOverride;
  }
  if (!process.env.DATABASE_URL) {
    return null;
  }
  try {
    return getPool();
  } catch {
    return null;
  }
}

/**
 * Atomically claims the right to send a notification for `dedupKey`.
 *
 * Returns `true` if this caller won the claim and should send the email,
 * or `false` if another path (e.g. a database trigger or webhook) already
 * claimed/sent it.
 */
export async function claimNotificationSend(
  params: NotificationClaimParams,
  poolOverride?: Pool | null
): Promise<boolean> {
  const { dedupKey, notificationType, treeId, recipientEmail, source = 'unknown' } = params;
  const normalizedEmail = recipientEmail.trim().toLowerCase();

  // Fast-path in-process guard to prevent concurrent races even before DB round-trip.
  if (inMemoryClaims.has(dedupKey)) {
    return false;
  }
  inMemoryClaims.add(dedupKey);

  const pool = getPoolIfConfigured(poolOverride);
  if (!pool) {
    return true;
  }

  try {
    const result = await pool.query<{ dedup_key: string }>(
      `INSERT INTO email_notification_dedup (
         dedup_key, notification_type, tree_id, recipient_email, source
       )
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (dedup_key) DO NOTHING
       RETURNING dedup_key`,
      [dedupKey, notificationType, treeId.trim(), normalizedEmail, source]
    );
    return result.rows.length > 0;
  } catch (err) {
    // If the dedup table is not yet migrated or DB is unreachable, keep the
    // in-memory claim active so duplicate calls in this process are still blocked.
    console.warn('[email/dedup] DB claim failed, using in-memory dedup:', err);
    return true;
  }
}

/**
 * Releases a previously acquired claim (e.g. when the email provider fails)
 * so that a subsequent retry can deliver the notification.
 */
export async function releaseNotificationClaim(
  dedupKey: string,
  poolOverride?: Pool | null
): Promise<void> {
  inMemoryClaims.delete(dedupKey);

  const pool = getPoolIfConfigured(poolOverride);
  if (!pool) {
    return;
  }

  try {
    await pool.query(`DELETE FROM email_notification_dedup WHERE dedup_key = $1`, [dedupKey]);
  } catch (err) {
    console.warn('[email/dedup] DB release failed:', err);
  }
}

/**
 * Clears the in-memory deduplication store. Intended for unit tests.
 */
export function resetInMemoryDedupStore(): void {
  inMemoryClaims.clear();
}
