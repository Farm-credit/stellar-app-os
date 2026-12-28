/**
 * Signed one-click unsubscribe links for seasonal tree updates (#1628).
 * The token binds a sponsor email so a link can only unsubscribe its own
 * recipient.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

const DEV_SECRET = 'dev-only-seasonal-update-unsubscribe-secret';

function secret(): string | null {
  const configured = process.env.SEASONAL_UPDATE_UNSUBSCRIBE_SECRET;
  if (configured) return configured;
  return process.env.NODE_ENV === 'production' ? null : DEV_SECRET;
}

function normalizeEmail(sponsorEmail: string): string {
  return sponsorEmail.trim().toLowerCase();
}

function sign(sponsorEmail: string, key: string): string {
  return createHmac('sha256', key)
    .update(`seasonal-update-unsubscribe|${normalizeEmail(sponsorEmail)}`)
    .digest('base64url');
}

/** Absolute unsubscribe URL, or null when no signing secret is configured. */
export function buildSeasonalUpdateUnsubscribeUrl(
  siteUrl: string,
  sponsorEmail: string
): string | null {
  const key = secret();
  if (!key) return null;
  const query = new URLSearchParams({
    email: normalizeEmail(sponsorEmail),
    token: sign(sponsorEmail, key),
  });
  return `${siteUrl.replace(/\/$/, '')}/api/sponsor/seasonal-updates/unsubscribe?${query.toString()}`;
}

export function verifySeasonalUpdateUnsubscribeToken(sponsorEmail: string, token: string): boolean {
  const key = secret();
  if (!key || !sponsorEmail || !token) return false;
  const expected = Buffer.from(sign(sponsorEmail, key));
  const given = Buffer.from(token);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
