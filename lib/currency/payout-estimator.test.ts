import { describe, expect, it } from 'vitest';
import {
  FALLBACK_PAYOUT_RATES,
  estimatePayout,
  formatPayoutAmount,
  resolvePayoutRate,
} from './payout-estimator';

describe('estimatePayout', () => {
  it('converts USD-denominated credits to NGN at the given rate', () => {
    const est = estimatePayout({ credits: 50, currency: 'NGN', ratePerUsd: 1600 });
    expect(est.grossUsd).toBe(50);
    expect(est.feeUsd).toBe(0);
    expect(est.netUsd).toBe(50);
    expect(est.localAmount).toBe(80000);
  });

  it('converts to KES and applies the off-ramp fee before conversion', () => {
    const est = estimatePayout({
      credits: 100,
      currency: 'KES',
      ratePerUsd: 130,
      feePercent: 2,
    });
    expect(est.feeUsd).toBe(2);
    expect(est.netUsd).toBe(98);
    expect(est.localAmount).toBe(12740);
  });

  it('supports a non-1 USD credit value and rounds to 2dp', () => {
    const est = estimatePayout({
      credits: 3,
      creditUsdValue: 0.333,
      currency: 'NGN',
      ratePerUsd: 1550.5,
    });
    expect(est.grossUsd).toBe(1);
    expect(est.localAmount).toBe(1548.95);
  });

  it('handles zero credits as a zero estimate', () => {
    const est = estimatePayout({ credits: 0, currency: 'KES', ratePerUsd: 129 });
    expect(est.localAmount).toBe(0);
  });

  it.each([
    [{ credits: -1, currency: 'NGN', ratePerUsd: 1500 } as const, 'credits'],
    [{ credits: Number.NaN, currency: 'NGN', ratePerUsd: 1500 } as const, 'credits'],
    [{ credits: 1, currency: 'NGN', ratePerUsd: 0 } as const, 'ratePerUsd'],
    [{ credits: 1, currency: 'KES', ratePerUsd: -5 } as const, 'ratePerUsd'],
    [{ credits: 1, currency: 'KES', ratePerUsd: 129, feePercent: 101 } as const, 'feePercent'],
    [
      { credits: 1, currency: 'KES', ratePerUsd: 129, creditUsdValue: -1 } as const,
      'creditUsdValue',
    ],
  ])('rejects invalid input %o', (input, field) => {
    expect(() => estimatePayout(input)).toThrow(field);
  });
});

describe('resolvePayoutRate', () => {
  it('prefers a sane live rate', () => {
    expect(resolvePayoutRate('NGN', { NGN: 1610.25 })).toEqual({
      currency: 'NGN',
      ratePerUsd: 1610.25,
      source: 'live',
    });
  });

  it.each([undefined, null, {}, { NGN: 0 }, { NGN: -1 }, { NGN: '1600' }, { NGN: Number.NaN }])(
    'falls back when live rate is unusable: %o',
    (live) => {
      const resolved = resolvePayoutRate(
        'NGN',
        live as Partial<Record<'NGN', unknown>> | null | undefined
      );
      expect(resolved.source).toBe('fallback');
      expect(resolved.ratePerUsd).toBe(FALLBACK_PAYOUT_RATES.NGN);
    }
  );
});

describe('formatPayoutAmount', () => {
  it('formats NGN and KES with their currency codes/symbols', () => {
    expect(formatPayoutAmount(80000, 'NGN')).toContain('80,000.00');
    expect(formatPayoutAmount(12740, 'KES')).toContain('12,740.00');
  });
});
