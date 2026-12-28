/**
 * Signed one-click unsubscribe links for the forest health newsletter (#1703).
 * The token binds a wallet so a link can only unsubscribe its own recipient.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

const DEV_SECRET = 'dev-only-newsletter-unsubscribe-secret';

function secret(): string | null {
  const configured = process.env.NEWSLETTER_UNSUBSCRIBE_SECRET;
  if (configured) return configured;
  return process.env.NODE_ENV === 'production' ? null : DEV_SECRET;
}

function sign(wallet: string, key: string): string {
  return createHmac('sha256', key).update(`newsletter-unsubscribe|${wallet}`).digest('base64url');
}

/** Absolute unsubscribe URL, or null when no signing secret is configured. */
export function buildUnsubscribeUrl(siteUrl: string, wallet: string): string | null {
  const key = secret();
  if (!key) return null;
  const query = new URLSearchParams({ wallet, token: sign(wallet, key) });
  return `${siteUrl.replace(/\/$/, '')}/api/newsletter/unsubscribe?${query.toString()}`;
}

export function verifyUnsubscribeToken(wallet: string, token: string): boolean {
  const key = secret();
  if (!key || !wallet || !token) return false;
  const expected = Buffer.from(sign(wallet, key));
  const given = Buffer.from(token);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
