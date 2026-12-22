import { describe, expect, it } from 'vitest';
import { getInsurablePlot, listInsurablePlots } from '../plots';
import {
  GUARANTEED_PAYOUT_BPS,
  PREMIUM_BPS,
  maxCoverageForPlot,
  quotePremium,
  validateCoverageAmount,
} from '../pricing';

const NOW = new Date('2026-05-01T12:00:00.000Z');

function plot(id = 'plot-amazon-001') {
  const found = getInsurablePlot(id);
  if (!found) throw new Error(`missing test plot ${id}`);
  return found;
}

describe('carbon insurance pricing (#2014)', () => {
  it('lists only active reforestation plots', () => {
    expect(listInsurablePlots().length).toBeGreaterThan(0);
    expect(listInsurablePlots().every((item) => item.status === 'active')).toBe(true);
  });

  it('applies the contract premium and guaranteed payout rates', () => {
    const quote = quotePremium(plot(), 100_000, { availableReserveUsd: 500_000, now: NOW });

    expect(PREMIUM_BPS).toBe(500);
    expect(GUARANTEED_PAYOUT_BPS).toBe(8_000);
    expect(quote.premiumAmountUsd).toBe(5_000);
    expect(quote.guaranteedPayoutUsd).toBe(80_000);
    expect(quote.reserveRequiredUsd).toBe(80_000);
    expect(quote.canBind).toBe(true);
    expect(quote.termDays).toBe(365);
    expect(quote.expiresAt).toBe('2026-05-01T12:15:00.000Z');
  });

  it('marks the quote unbindable when the pool reserve is short', () => {
    const quote = quotePremium(plot(), 100_000, { availableReserveUsd: 79_999, now: NOW });
    expect(quote.canBind).toBe(false);
  });

  it('caps coverage by the plot risk rating', () => {
    const medium = plot();
    expect(maxCoverageForPlot(medium)).toBe(937_500);
    expect(validateCoverageAmount(medium, 937_500)).toBeNull();
    expect(validateCoverageAmount(medium, 937_501)).toMatch(/cannot exceed/i);
  });

  it('rejects coverage that is too small to produce a premium', () => {
    expect(validateCoverageAmount(plot(), 999)).toMatch(/at least/i);
    expect(() => quotePremium(plot(), 0)).toThrow(/greater than zero/i);
  });
});
