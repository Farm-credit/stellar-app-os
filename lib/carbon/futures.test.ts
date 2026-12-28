import { describe, expect, it } from 'vitest';
import { computeCollateralHealth, quoteFuturesOrder, validateFuturesOrder } from './futures';

describe('carbon futures quotes', () => {
  it('locks a transparent forward price for a future delivery year', () => {
    expect(
      quoteFuturesOrder({
        projectId: 'proj-001',
        quantity: 100,
        spotPricePerTon: 45.5,
        deliveryYear: 2028,
        currentYear: 2026,
      })
    ).toMatchObject({
      spotPricePerTon: 45.5,
      yearsToDelivery: 2,
      lockedPricePerTon: 50.05,
      notionalValue: 5005,
    });
  });

  it('rejects past delivery and invalid quantities', () => {
    expect(
      validateFuturesOrder({
        projectId: 'proj-001',
        quantity: 0,
        spotPricePerTon: 45,
        deliveryYear: 2025,
        currentYear: 2026,
      })
    ).toBe('Quantity must be greater than zero.');
    expect(
      validateFuturesOrder({
        projectId: 'proj-001',
        quantity: 1,
        spotPricePerTon: 45,
        deliveryYear: 2026,
        currentYear: 2026,
      })
    ).toBe('Delivery must be a future calendar year.');
  });

  it('uses the contract health bands for collateral cover', () => {
    const base = {
      side: 'long' as const,
      quantity: 100,
      entryPricePerTon: 50,
    };
    expect(computeCollateralHealth({ ...base, collateral: 6_000 }, 50)).toMatchObject({
      healthRatioBps: 12_000,
      liquidatable: false,
      warning: true,
    });
    expect(computeCollateralHealth({ ...base, collateral: 5_999 }, 50)).toMatchObject({
      liquidatable: true,
      warning: false,
    });
    expect(computeCollateralHealth({ ...base, collateral: 7_500 }, 50)).toMatchObject({
      healthRatioBps: 15_000,
      liquidatable: false,
      warning: false,
    });
  });
});
