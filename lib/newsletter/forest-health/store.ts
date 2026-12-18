/**
 * Postgres persistence for the monthly forest health newsletter (#1703).
 * Tables: db/migrations/039_create_forest_health_newsletter.sql
 */
import type { Pool } from 'pg';
import type {
  ForestHealthNewsletter,
  NewsletterAction,
  NewsletterContent,
  NewsletterPreferences,
  NewsletterStatus,
  SponsorTreeSummary,
  SponsorTreeUpdate,
} from './schema';
import { DEFAULT_NEWSLETTER_PREFERENCES } from './schema';

type Queryable = Pick<Pool, 'query'>;

/** Thrown for requests that conflict with the edition's current state. */
export class NewsletterConflictError extends Error {}

interface NewsletterRow {
  id: string;
  edition: string;
  subject: string;
  platform_news: string;
  featured_story: string;
  species_spotlight: string;
  conservation_tip: string;
  status: NewsletterStatus;
  scheduled_for: Date | null;
  sent_at: Date | null;
  recipient_count: number;
  sent_count: number;
  failed_count: number;
  created_at: Date;
  updated_at: Date;
}

const NEWSLETTER_COLUMNS = `id, edition, subject, platform_news, featured_story, species_spotlight,
  conservation_tip, status, scheduled_for, sent_at, recipient_count, sent_count, failed_count,
  created_at, updated_at`;

const iso = (value: Date | null): string | null => (value ? new Date(value).toISOString() : null);

function mapNewsletter(row: NewsletterRow): ForestHealthNewsletter {
  return {
    id: row.id,
    edition: row.edition,
    subject: row.subject,
    platformNews: row.platform_news,
    featuredStory: row.featured_story,
    speciesSpotlight: row.species_spotlight,
    conservationTip: row.conservation_tip,
    status: row.status,
    scheduledFor: iso(row.scheduled_for),
    sentAt: iso(row.sent_at),
    recipientCount: Number(row.recipient_count),
    sentCount: Number(row.sent_count),
    failedCount: Number(row.failed_count),
    createdAt: iso(row.created_at) ?? '',
    updatedAt: iso(row.updated_at) ?? '',
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === '23505';
}

export async function listNewsletters(db: Queryable): Promise<ForestHealthNewsletter[]> {
  const { rows } = await db.query<NewsletterRow>(
    `SELECT ${NEWSLETTER_COLUMNS} FROM forest_health_newsletters ORDER BY edition DESC LIMIT 120`
  );
  return rows.map(mapNewsletter);
}

export async function getNewsletter(
  db: Queryable,
  id: string
): Promise<ForestHealthNewsletter | null> {
  const { rows } = await db.query<NewsletterRow>(
    `SELECT ${NEWSLETTER_COLUMNS} FROM forest_health_newsletters WHERE id = $1`,
    [id]
  );
  return rows[0] ? mapNewsletter(rows[0]) : null;
}

export async function createNewsletter(
  db: Queryable,
  content: NewsletterContent
): Promise<ForestHealthNewsletter> {
  try {
    const { rows } = await db.query<NewsletterRow>(
      `INSERT INTO forest_health_newsletters
         (edition, subject, platform_news, featured_story, species_spotlight, conservation_tip)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${NEWSLETTER_COLUMNS}`,
      [
        content.edition,
        content.subject,
        content.platformNews,
        content.featuredStory,
        content.speciesSpotlight,
        content.conservationTip,
      ]
    );
    return mapNewsletter(rows[0]);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new NewsletterConflictError(`An edition for ${content.edition} already exists.`);
    }
    throw error;
  }
}

/** Edit content. Only drafts and scheduled editions can change. */
export async function updateNewsletter(
  db: Queryable,
  id: string,
  content: NewsletterContent
): Promise<ForestHealthNewsletter | null> {
  try {
    const { rows } = await db.query<NewsletterRow>(
      `UPDATE forest_health_newsletters
          SET edition = $2, subject = $3, platform_news = $4, featured_story = $5,
              species_spotlight = $6, conservation_tip = $7, updated_at = NOW()
        WHERE id = $1 AND status IN ('draft', 'scheduled')
        RETURNING ${NEWSLETTER_COLUMNS}`,
      [
        id,
        content.edition,
        content.subject,
        content.platformNews,
        content.featuredStory,
        content.speciesSpotlight,
        content.conservationTip,
      ]
    );
    if (rows[0]) return mapNewsletter(rows[0]);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new NewsletterConflictError(`An edition for ${content.edition} already exists.`);
    }
    throw error;
  }
  return assertEditable(db, id);
}

/** Delete a draft or scheduled edition. */
export async function deleteNewsletter(db: Queryable, id: string): Promise<boolean> {
  const { rowCount } = await db.query(
    `DELETE FROM forest_health_newsletters WHERE id = $1 AND status IN ('draft', 'scheduled')`,
    [id]
  );
  if ((rowCount ?? 0) > 0) return true;
  return (await assertEditable(db, id)) !== null;
}

async function assertEditable(db: Queryable, id: string): Promise<null> {
  const existing = await getNewsletter(db, id);
  if (existing) {
    throw new NewsletterConflictError(`This edition is already ${existing.status}.`);
  }
  return null;
}

export async function applyNewsletterAction(
  db: Queryable,
  id: string,
  action: NewsletterAction
): Promise<ForestHealthNewsletter | null> {
  const { rows } =
    action.action === 'schedule'
      ? await db.query<NewsletterRow>(
          `UPDATE forest_health_newsletters
              SET status = 'scheduled', scheduled_for = $2, updated_at = NOW()
            WHERE id = $1 AND status IN ('draft', 'scheduled')
            RETURNING ${NEWSLETTER_COLUMNS}`,
          [id, action.scheduledFor]
        )
      : await db.query<NewsletterRow>(
          `UPDATE forest_health_newsletters
              SET status = 'draft', scheduled_for = NULL, updated_at = NOW()
            WHERE id = $1 AND status = 'scheduled'
            RETURNING ${NEWSLETTER_COLUMNS}`,
          [id]
        );
  if (rows[0]) return mapNewsletter(rows[0]);
  const existing = await getNewsletter(db, id);
  if (!existing) return null;
  throw new NewsletterConflictError(
    action.action === 'schedule'
      ? `This edition is already ${existing.status}.`
      : 'Only scheduled editions can be unscheduled.'
  );
}

// ─── Sponsor preferences ─────────────────────────────────────────────────────

export async function getNewsletterPreferences(
  db: Queryable,
  wallet: string
): Promise<NewsletterPreferences> {
  const { rows } = await db.query<{ opted_in: boolean; email: string | null }>(
    `SELECT opted_in, email FROM sponsor_newsletter_preferences WHERE wallet = $1`,
    [wallet]
  );
  const row = rows[0];
  return row
    ? { optedIn: row.opted_in, email: row.email ?? '' }
    : { ...DEFAULT_NEWSLETTER_PREFERENCES };
}

export async function saveNewsletterPreferences(
  db: Queryable,
  wallet: string,
  preferences: NewsletterPreferences
): Promise<void> {
  await db.query(
    `INSERT INTO sponsor_newsletter_preferences (wallet, email, opted_in, updated_at)
     VALUES ($1, NULLIF($2, ''), $3, NOW())
     ON CONFLICT (wallet) DO UPDATE
       SET email = EXCLUDED.email, opted_in = EXCLUDED.opted_in, updated_at = NOW()`,
    [wallet, preferences.email.trim(), preferences.optedIn]
  );
}

/** Opt a wallet out (unsubscribe link). Keeps the email for re-subscribing. */
export async function optOutOfNewsletter(db: Queryable, wallet: string): Promise<void> {
  await db.query(
    `UPDATE sponsor_newsletter_preferences SET opted_in = FALSE, updated_at = NOW() WHERE wallet = $1`,
    [wallet]
  );
}

// ─── Personalised "Your trees" section ───────────────────────────────────────

export interface SponsorTreeRow {
  tree_ref: string;
  status: 'funded' | 'planted' | 'verified' | 'completed' | 'failed';
  region: string | null;
  species: string | null;
  planted_at: Date | null;
  verified_at: Date | null;
  checkin_month: Date | null;
  height_cm: string | number | null;
  image_url: string | null;
  total?: number;
}

/** Month window `[start, end)` for an edition `'YYYY-MM'`. */
export function editionWindow(edition: string): { start: Date; end: Date } {
  const [year, month] = edition.split('-').map(Number);
  return { start: new Date(Date.UTC(year, month - 1, 1)), end: new Date(Date.UTC(year, month, 1)) };
}

function inWindow(value: Date | null, start: Date, end: Date): boolean {
  if (!value) return false;
  const time = new Date(value).getTime();
  return time >= start.getTime() && time < end.getTime();
}

/** Turn a tree row into the headline shown in the personalised section. */
export function toTreeUpdate(row: SponsorTreeRow, edition: string): SponsorTreeUpdate {
  const { start, end } = editionWindow(edition);
  const height = row.height_cm === null ? null : Number(row.height_cm);
  let headline: string;
  if (row.status === 'failed') headline = 'Did not survive — our field team is following up';
  else if (inWindow(row.verified_at, start, end)) headline = 'Verified this month';
  else if (inWindow(row.planted_at, start, end)) headline = 'Planted this month';
  else if (inWindow(row.checkin_month, start, end)) headline = 'New field check-in this month';
  else if (row.status === 'funded') headline = 'Funded — waiting to be planted';
  else if (row.checkin_month) {
    const month = new Date(row.checkin_month).toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
    headline = `Growing — last checked in ${month}`;
  } else headline = 'Growing';

  return {
    treeRef: row.tree_ref,
    species: row.species,
    region: row.region,
    headline,
    heightCm: height !== null && Number.isFinite(height) ? height : null,
    photoUrl: row.image_url,
  };
}

/** Trees with news this month first, then the rest by reference. */
function updatePriority(update: SponsorTreeUpdate): number {
  return update.headline.endsWith('this month') ? 0 : 1;
}

export async function getSponsorTreeSummary(
  db: Queryable,
  wallet: string,
  edition: string
): Promise<SponsorTreeSummary> {
  const { end } = editionWindow(edition);
  const { rows } = await db.query<SponsorTreeRow>(
    `SELECT t.tree_ref, t.status, t.region, sc.common_name AS species,
            t.planted_at, t.verified_at, c.checkin_month, c.height_cm, c.image_url,
            count(*) OVER ()::int AS total
       FROM trees t
       LEFT JOIN species_catalogue sc ON sc.slug = t.species_slug
       LEFT JOIN LATERAL (
         SELECT checkin_month, height_cm, image_url
           FROM tree_monthly_checkins
          WHERE tree_id IN (t.id::text, t.tree_ref)
            AND verification_status = 'verified'
            AND checkin_month < $2
          ORDER BY checkin_month DESC
          LIMIT 1
       ) c ON TRUE
      WHERE t.sponsor_wallet = $1 AND t.deleted_at IS NULL AND t.created_at < $2
      ORDER BY t.tree_ref
      LIMIT 200`,
    [wallet, end.toISOString()]
  );
  const updates = rows
    .map((row) => toTreeUpdate(row, edition))
    .sort((a, b) => updatePriority(a) - updatePriority(b));
  return { totalTrees: rows.length ? Number(rows[0].total ?? rows.length) : 0, updates };
}
