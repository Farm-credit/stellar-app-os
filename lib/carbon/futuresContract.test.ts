import { describe, expect, it } from 'vitest';
import {
  buildOpenPositionArgs,
  buildSettlePositionArgs,
  computeCollateralHealth,
  isPositionExpired,
  LIQUIDATION_THRESHOLD,
  LIQUIDATION_WARNING_THRESHOLD,
  type FuturesPosition,
} from './futuresContract';

function position(overrides: Partial<FuturesPosition> = {}): FuturesPosition {
  return {
    id: 'pos-1',
    projectId: 'proj-001',
    side: 'long',
    quantity: 100,
    deliveryYear: 2028,
    entryPricePerTon: 50,
    collateral: 8_000,
    markPricePerTon: 50,
    settled: false,
    ...overrides,
  };
}

describe('futures contract argument builders', () => {
  it('normalizes and validates open position arguments using the spot price', () => {
    expect(
      buildOpenPositionArgs({
        projectId: '  proj-001  ',
        side: 'short',
        quantity: 100,
        deliveryYear: 2028,
        spotPricePerTon: 45.5,
        collateral: 6_000,
        currentYear: 2026,
      })
    ).toEqual({
      projectId: 'proj-001',
      side: 'short',
      quantity: 100,
      deliveryYear: 2028,
      currentYear: 2026,
      spotPricePerTon: 45.5,
      collateral: 6_000,
    });
  });

  it('rejects invalid open position inputs before invoking the contract', () => {
    const valid = {
      projectId: 'proj-001',
      side: 'long' as const,
      quantity: 100,
      deliveryYear: 2028,
      spotPricePerTon: 45.5,
      collateral: 6_000,
      currentYear: 2026,
    };
    expect(() => buildOpenPositionArgs({ ...valid, projectId: '   ' })).toThrow(
      'Select a carbon project.'
    );
    expect(() => buildOpenPositionArgs({ ...valid, quantity: 0 })).toThrow(
      'Quantity must be greater than zero.'
    );
    expect(() => buildOpenPositionArgs({ ...valid, quantity: 1_000_001 })).toThrow(
      'Quantity cannot exceed 1,000,000 tonnes.'
    );
    expect(() => buildOpenPositionArgs({ ...valid, spotPricePerTon: 0 })).toThrow(
      'The spot price must be greater than zero.'
    );
    expect(() => buildOpenPositionArgs({ ...valid, collateral: -1 })).toThrow(
      'Collateral must be greater than zero.'
    );
    expect(() => buildOpenPositionArgs({ ...valid, deliveryYear: 2028.5 })).toThrow(
      'Delivery year must be a positive calendar year.'
    );
    expect(() => buildOpenPositionArgs({ ...valid, deliveryYear: 2026 })).toThrow(
      'Delivery must be a future calendar year.'
    );
  });

  it('enforces the contract minimum collateral of 100% of notional', () => {
    const input = {
      projectId: 'proj-001',
      side: 'long' as const,
      quantity: 100,
      deliveryYear: 2028,
      spotPricePerTon: 45.5,
      currentYear: 2026,
    };
    // Two years of 5% carry: locked $50.05, notional $5,005.
    expect(() => buildOpenPositionArgs({ ...input, collateral: 5_004.99 })).toThrow(
      'Collateral must cover at least the full notional value of $5,005.00.'
    );
    expect(buildOpenPositionArgs({ ...input, collateral: 5_005 }).collateral).toBe(5_005);
  });

  it('builds settle arguments once, at expiry, and refuses already settled positions', () => {
    expect(buildSettlePositionArgs(position(), 2028)).toEqual({
      positionId: 'pos-1',
      projectId: 'proj-001',
      side: 'long',
      quantity: 100,
      deliveryYear: 2028,
    });
    expect(() => buildSettlePositionArgs(position(), 2027)).toThrow(
      'Position has not reached delivery expiry.'
    );
    expect(() => buildSettlePositionArgs(position({ settled: true }), 2028)).toThrow(
      'Position is already settled.'
    );
    expect(() => buildSettlePositionArgs(position({ id: ' ' }), 2028)).toThrow(
      'Position id is required.'
    );
  });
});

describe('futures collateral health and expiry', () => {
  it('matches the contract health ratio and 120%/150% bands', () => {
    expect(LIQUIDATION_THRESHOLD).toBe(1.2);
    expect(LIQUIDATION_WARNING_THRESHOLD).toBe(1.5);

    const healthy = computeCollateralHealth(position({ collateral: 8_000 }));
    expect(healthy).toMatchObject({
      notionalValue: 5_000,
      unrealizedPnl: 0,
      equity: 8_000,
      ratio: 1.6,
      healthRatioBps: 16_000,
      liquidatable: false,
      warning: false,
    });

    const warning = computeCollateralHealth(position({ collateral: 7_000 }));
    expect(warning).toMatchObject({
      ratio: 1.4,
      healthRatioBps: 14_000,
      liquidatable: false,
      warning: true,
    });

    // 120% is still healthy on-chain; one dollar below is liquidatable.
    const threshold = computeCollateralHealth(position({ collateral: 6_000 }));
    expect(threshold).toMatchObject({
      ratio: 1.2,
      healthRatioBps: 12_000,
      liquidatable: false,
      warning: true,
    });
    const belowThreshold = computeCollateralHealth(position({ collateral: 5_999 }));
    expect(belowThreshold).toMatchObject({
      healthRatioBps: 11_998,
      liquidatable: true,
      warning: false,
    });
  });

  it('computes long and short PnL and wiped-out collateral like the contract', () => {
    const profitableLong = computeCollateralHealth(
      position({ collateral: 6_000, markPricePerTon: 55 })
    );
    expect(profitableLong.unrealizedPnl).toBe(500);
    expect(profitableLong.equity).toBe(6_500);
    expect(profitableLong.healthRatioBps).toBe(13_000);
    expect(profitableLong.warning).toBe(true);

    const losingShort = computeCollateralHealth(
      position({ side: 'short', collateral: 6_000, markPricePerTon: 55 })
    );
    expect(losingShort.unrealizedPnl).toBe(-500);
    expect(losingShort.equity).toBe(5_500);
    expect(losingShort.healthRatioBps).toBe(11_000);
    expect(losingShort.liquidatable).toBe(true);

    const wipedOut = computeCollateralHealth(position({ collateral: 1_000, markPricePerTon: 20 }));
    expect(wipedOut.equity).toBeLessThanOrEqual(0);
    expect(wipedOut.ratio).toBe(0);
    expect(wipedOut.healthRatioBps).toBe(0);
    expect(wipedOut.liquidatable).toBe(true);
  });

  it('treats positions whose delivery year has arrived as expired', () => {
    expect(isPositionExpired({ deliveryYear: 2025 }, 2026)).toBe(true);
    expect(isPositionExpired({ deliveryYear: 2026 }, 2026)).toBe(true);
    expect(isPositionExpired({ deliveryYear: 2027 }, 2026)).toBe(false);
  });
});
