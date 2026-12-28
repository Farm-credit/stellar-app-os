/**
 * Fan-out of scheduled forest health newsletters (#1703).
 *
 * 1. Due editions (status 'scheduled', scheduled_for <= now) move to
 *    'sending' and get one delivery row per opted-in sponsor.
 * 2. Pending deliveries are claimed in batches (SKIP LOCKED, so several
 *    workers can run), personalised with the sponsor's own trees and sent.
 *    Sponsors who opted out after the edition started are skipped.
 * 3. Editions with no deliveries left in flight are marked 'sent'.
 */
import type { Pool } from 'pg';
import { buildForestHealthNewsletterEmail, type NewsletterEmailContent } from './email';
import type { NewsletterContent, SponsorTreeSummary } from './schema';
import { getSponsorTreeSummary } from './store';
import { buildUnsubscribeUrl } from './unsubscribe';

/** Attempts before a delivery is left as failed. */
export const MAX_DELIVERY_ATTEMPTS = 3;
/** A claim older than this is assumed abandoned by a crashed worker. */
const STALE_CLAIM_INTERVAL = '15 minutes';

export interface ClaimedDelivery {
  id: number;
  wallet: string;
  email: string;
  attempts: number;
  /** Whether the sponsor is still opted in right now. */
  stillOptedIn: boolean;
  newsletterId: string;
  content: NewsletterContent;
}

export interface OutgoingNewsletter extends NewsletterEmailContent {
  to: string;
  unsubscribeUrl: string | null;
}

export interface DispatchDeps {
  startDueNewsletters(now: Date): Promise<string[]>;
  claimDeliveries(limit: number): Promise<ClaimedDelivery[]>;
  treeSummary(wallet: string, edition: string): Promise<SponsorTreeSummary>;
  markSent(id: number): Promise<void>;
  markFailed(id: number, error: string, retry: boolean): Promise<void>;
  markSkipped(id: number): Promise<void>;
  finalizeNewsletters(): Promise<void>;
  send(message: OutgoingNewsletter): Promise<boolean>;
}

export interface DispatchSummary {
  started: number;
  sent: number;
  failed: number;
  skipped: number;
}

const SITE_URL = () => process.env.NEXT_PUBLIC_APP_URL ?? 'https://farmcredit.app';

export async function runNewsletterDispatch(
  deps: DispatchDeps,
  options: { now?: Date; batchSize?: number } = {}
): Promise<DispatchSummary> {
  const now = options.now ?? new Date();
  const batchSize = Math.max(1, Math.min(options.batchSize ?? 50, 200));
  const started = await deps.startDueNewsletters(now);
  const summary: DispatchSummary = { started: started.length, sent: 0, failed: 0, skipped: 0 };

  const deliveries = await deps.claimDeliveries(batchSize);
  for (const delivery of deliveries) {
    if (!delivery.stillOptedIn) {
      await deps.markSkipped(delivery.id);
      summary.skipped += 1;
      continue;
    }
    try {
      const trees = await deps.treeSummary(delivery.wallet, delivery.content.edition);
      const unsubscribeUrl = buildUnsubscribeUrl(SITE_URL(), delivery.wallet);
      const email = buildForestHealthNewsletterEmail(delivery.content, trees, {
        dashboardUrl: `${SITE_URL()}/sponsor`,
        preferencesUrl: `${SITE_URL()}/settings`,
        unsubscribeUrl,
      });
      const accepted = await deps.send({ ...email, to: delivery.email, unsubscribeUrl });
      if (!accepted) throw new Error('Email provider is not configured');
      await deps.markSent(delivery.id);
      summary.sent += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await deps.markFailed(delivery.id, message, delivery.attempts + 1 < MAX_DELIVERY_ATTEMPTS);
      summary.failed += 1;
    }
  }

  await deps.finalizeNewsletters();
  return summary;
}

interface ClaimRow {
  id: number;
  wallet: string;
  email: string;
  attempts: number;
  still_opted_in: boolean | null;
  newsletter_id: string;
  edition: string;
  subject: string;
  platform_news: string;
  featured_story: string;
  species_spotlight: string;
  conservation_tip: string;
}

export function createPgDispatchDeps(pool: Pool, send: DispatchDeps['send']): DispatchDeps {
  return {
    async startDueNewsletters(now) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const due = await client.query<{ id: string }>(
          `UPDATE forest_health_newsletters
              SET status = 'sending', started_at = NOW(), updated_at = NOW()
            WHERE id IN (
              SELECT id FROM forest_health_newsletters
               WHERE status = 'scheduled' AND scheduled_for <= $1
               FOR UPDATE SKIP LOCKED)
            RETURNING id`,
          [now.toISOString()]
        );
        for (const { id } of due.rows) {
          const queued = await client.query(
            `INSERT INTO forest_health_newsletter_deliveries (newsletter_id, wallet, email)
             SELECT $1, wallet, email FROM sponsor_newsletter_preferences
              WHERE opted_in = TRUE AND email IS NOT NULL
             ON CONFLICT (newsletter_id, wallet) DO NOTHING`,
            [id]
          );
          await client.query(
            `UPDATE forest_health_newsletters SET recipient_count = $2 WHERE id = $1`,
            [id, queued.rowCount ?? 0]
          );
        }
        await client.query('COMMIT');
        return due.rows.map((row) => row.id);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },

    async claimDeliveries(limit) {
      // Claim and mark in one statement so a crash between select and send
      // cannot leave rows invisible; stale claims are retried.
      const { rows } = await pool.query<ClaimRow>(
        `WITH claimed AS (
           UPDATE forest_health_newsletter_deliveries d
              SET status = 'sending', claimed_at = NOW()
            WHERE d.id IN (
              SELECT d2.id FROM forest_health_newsletter_deliveries d2
                JOIN forest_health_newsletters n ON n.id = d2.newsletter_id
               WHERE n.status = 'sending'
                 AND (d2.status = 'pending'
                      OR (d2.status = 'sending' AND d2.claimed_at < NOW() - INTERVAL '${STALE_CLAIM_INTERVAL}'))
               ORDER BY d2.id
               LIMIT $1
               FOR UPDATE OF d2 SKIP LOCKED)
            RETURNING d.id, d.wallet, d.email, d.attempts, d.newsletter_id
         )
         SELECT c.id, c.wallet, c.email, c.attempts, c.newsletter_id,
                p.opted_in AS still_opted_in,
                n.edition, n.subject, n.platform_news, n.featured_story,
                n.species_spotlight, n.conservation_tip
           FROM claimed c
           JOIN forest_health_newsletters n ON n.id = c.newsletter_id
           LEFT JOIN sponsor_newsletter_preferences p ON p.wallet = c.wallet
          ORDER BY c.id`,
        [limit]
      );
      return rows.map((row) => ({
        id: Number(row.id),
        wallet: row.wallet,
        email: row.email,
        attempts: Number(row.attempts),
        stillOptedIn: row.still_opted_in === true,
        newsletterId: row.newsletter_id,
        content: {
          edition: row.edition,
          subject: row.subject,
          platformNews: row.platform_news,
          featuredStory: row.featured_story,
          speciesSpotlight: row.species_spotlight,
          conservationTip: row.conservation_tip,
        },
      }));
    },

    treeSummary: (wallet, edition) => getSponsorTreeSummary(pool, wallet, edition),

    async markSent(id) {
      await pool.query(
        `UPDATE forest_health_newsletter_deliveries
            SET status = 'sent', attempts = attempts + 1, sent_at = NOW(), last_error = NULL
          WHERE id = $1`,
        [id]
      );
    },

    async markFailed(id, error, retry) {
      await pool.query(
        `UPDATE forest_health_newsletter_deliveries
            SET status = $3, attempts = attempts + 1, last_error = $2, claimed_at = NULL
          WHERE id = $1`,
        [id, error.slice(0, 1000), retry ? 'pending' : 'failed']
      );
    },

    async markSkipped(id) {
      await pool.query(
        `UPDATE forest_health_newsletter_deliveries SET status = 'skipped' WHERE id = $1`,
        [id]
      );
    },

    async finalizeNewsletters() {
      await pool.query(
        `WITH counts AS (
           SELECT newsletter_id,
                  count(*) FILTER (WHERE status = 'sent') AS sent,
                  count(*) FILTER (WHERE status = 'failed') AS failed,
                  count(*) FILTER (WHERE status IN ('pending', 'sending')) AS open
             FROM forest_health_newsletter_deliveries
            GROUP BY newsletter_id
         )
         UPDATE forest_health_newsletters n
            SET sent_count = COALESCE(c.sent, 0),
                failed_count = COALESCE(c.failed, 0),
                status = CASE WHEN COALESCE(c.open, 0) = 0 THEN 'sent' ELSE n.status END,
                sent_at = CASE WHEN COALESCE(c.open, 0) = 0 THEN NOW() ELSE n.sent_at END,
                updated_at = NOW()
           FROM forest_health_newsletters n2
           LEFT JOIN counts c ON c.newsletter_id = n2.id
          WHERE n.id = n2.id AND n.status = 'sending'`
      );
    },

    send,
  };
}
