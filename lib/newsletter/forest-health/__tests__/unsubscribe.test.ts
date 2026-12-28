import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildUnsubscribeUrl, verifyUnsubscribeToken } from '../unsubscribe';

const params = (url: string) => new URL(url).searchParams;

describe('newsletter unsubscribe tokens (#1703)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('round-trips a signed link for the same wallet only', () => {
    const query = params(buildUnsubscribeUrl('https://farmcredit.app/', 'GABC')!);
    expect(query.get('wallet')).toBe('GABC');
    expect(verifyUnsubscribeToken('GABC', query.get('token')!)).toBe(true);
    expect(verifyUnsubscribeToken('GXYZ', query.get('token')!)).toBe(false);
    expect(verifyUnsubscribeToken('GABC', '')).toBe(false);
  });

  it('refuses to sign or verify in production without a secret', () => {
    const token = params(buildUnsubscribeUrl('https://farmcredit.app', 'GABC')!).get('token')!;
    vi.stubEnv('NEWSLETTER_UNSUBSCRIBE_SECRET', '');
    vi.stubEnv('NODE_ENV', 'production');
    expect(buildUnsubscribeUrl('https://farmcredit.app', 'GABC')).toBeNull();
    expect(verifyUnsubscribeToken('GABC', token)).toBe(false);
  });
});
