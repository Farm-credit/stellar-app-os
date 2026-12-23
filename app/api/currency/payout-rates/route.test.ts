import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';
import { FALLBACK_PAYOUT_RATES } from '@/lib/currency/payout-estimator';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET /api/currency/payout-rates', () => {
  it('returns live NGN/KES rates when the provider responds', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ rates: { NGN: 1610.5, KES: 130.25 } }),
        })
      )
    );

    const res = await GET();
    const body = await res.json();

    expect(body.success).toBe(true);
    expect(body.source).toBe('live');
    expect(body.rates).toEqual({ NGN: 1610.5, KES: 130.25 });
  });

  it('falls back to static rates when the provider fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('network down')))
    );

    const res = await GET();
    const body = await res.json();

    expect(body.source).toBe('fallback');
    expect(body.rates).toEqual(FALLBACK_PAYOUT_RATES);
  });

  it('falls back per-currency when a rate is missing or invalid', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ rates: { NGN: 1600, KES: 'oops' } }),
        })
      )
    );

    const res = await GET();
    const body = await res.json();

    expect(body.source).toBe('fallback');
    expect(body.rates.NGN).toBe(1600);
    expect(body.rates.KES).toBe(FALLBACK_PAYOUT_RATES.KES);
  });
});
