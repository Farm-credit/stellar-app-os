import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildAnnualImpactImageUrl, verifyAnnualImpactImageQuery } from '../annual-impact-image';

const PARAMS = {
  name: 'Alice Johnson',
  year: 2026,
  trees: 3,
  co2Kg: 123.45,
  species: 2,
  milestones: 4,
};

function queryOf(url: string): URLSearchParams {
  return new URL(url).searchParams;
}

describe('Annual impact image signing (Issue #1712)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('round-trips signed parameters', () => {
    const url = buildAnnualImpactImageUrl('https://farmcredit.app/', PARAMS)!;
    expect(url.startsWith('https://farmcredit.app/api/sponsors/annual-impact/image?')).toBe(true);
    const result = verifyAnnualImpactImageQuery(queryOf(url));
    expect(result).toEqual({ ok: true, params: { ...PARAMS, co2Kg: 123.5 } });
  });

  it('rejects tampered values', () => {
    const query = queryOf(buildAnnualImpactImageUrl('https://farmcredit.app', PARAMS)!);
    query.set('trees', '3000');
    expect(verifyAnnualImpactImageQuery(query)).toEqual({ ok: false, reason: 'invalid' });

    const renamed = queryOf(buildAnnualImpactImageUrl('https://farmcredit.app', PARAMS)!);
    renamed.set('name', 'Someone Else');
    expect(verifyAnnualImpactImageQuery(renamed)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects missing signatures and non-numeric values', () => {
    expect(verifyAnnualImpactImageQuery(new URLSearchParams({ name: 'x' }))).toEqual({
      ok: false,
      reason: 'invalid',
    });
    const query = queryOf(buildAnnualImpactImageUrl('https://farmcredit.app', PARAMS)!);
    query.set('co2', 'NaN');
    expect(verifyAnnualImpactImageQuery(query).ok).toBe(false);
  });

  it('uses the configured secret and refuses to sign in production without one', () => {
    vi.stubEnv('ANNUAL_IMPACT_IMAGE_SECRET', 'secret-a');
    const signedA = queryOf(buildAnnualImpactImageUrl('https://farmcredit.app', PARAMS)!);
    vi.stubEnv('ANNUAL_IMPACT_IMAGE_SECRET', 'secret-b');
    expect(verifyAnnualImpactImageQuery(signedA).ok).toBe(false);

    vi.stubEnv('ANNUAL_IMPACT_IMAGE_SECRET', '');
    vi.stubEnv('NODE_ENV', 'production');
    expect(buildAnnualImpactImageUrl('https://farmcredit.app', PARAMS)).toBeUndefined();
    expect(verifyAnnualImpactImageQuery(signedA)).toEqual({ ok: false, reason: 'unconfigured' });
  });
});
