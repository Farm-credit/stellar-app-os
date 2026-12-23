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
    collateral: 1_000,
    markPricePerTon: 50,
    settled: false,
    ...overrides,
  };
}

describe('futures contract argument builders', () => {
  it('normalizes and validates open position arguments', () => {
    expect(
      buildOpenPositionArgs({
        projectId: '  proj-001  ',
        side: 'short',
        quantity: 100,
        deliveryYear: 2028,
        lockedPricePerTon: 50.05,
        collateral: 500,
      })
    ).toEqual({
      projectId: 'proj-001',
      side: 'short',
      quantity: 100,
      deliveryYear: 2028,
      lockedPricePerTon: 50.05,
      collateral: 500,
    });
  });

  it('rejects invalid open position inputs before invoking the contract', () => {
    const valid = {
      projectId: 'proj-001',
      side: 'long' as const,
      quantity: 100,
      deliveryYear: 2028,
      lockedPricePerTon: 50,
      collateral: 500,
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
    expect(() => buildOpenPositionArgs({ ...valid, lockedPricePerTon: 0 })).toThrow(
      'The locked price must be greater than zero.'
    );
    expect(() => buildOpenPositionArgs({ ...valid, collateral: -1 })).toThrow(
      'Collateral must be greater than zero.'
    );
    expect(() => buildOpenPositionArgs({ ...valid, deliveryYear: 2028.5 })).toThrow(
      'Delivery year must be a positive calendar year.'
    );
  });

  it('builds settle arguments once and refuses already settled positions', () => {
    expect(buildSettlePositionArgs(position())).toEqual({
      positionId: 'pos-1',
      projectId: 'proj-001',
      side: 'long',
      quantity: 100,
      deliveryYear: 2028,
    });
    expect(() => buildSettlePositionArgs(position({ settled: true }))).toThrow(
      'Position is already settled.'
    );
    expect(() => buildSettlePositionArgs(position({ id: ' ' }))).toThrow(
      'Position id is required.'
    );
  });
});

describe('futures collateral health and expiry', () => {
  it('computes long and short PnL using the shared health ratio', () => {
    const healthy = computeCollateralHealth(position());
    expect(healthy).toMatchObject({
      notionalValue: 5_000,
      unrealizedPnl: 0,
      equity: 1_000,
      ratio: 2,
      liquidatable: false,
      warning: false,
    });

    const profitableLong = computeCollateralHealth(position({ markPricePerTon: 55 }));
    expect(profitableLong.unrealizedPnl).toBe(500);
    expect(profitableLong.equity).toBe(1_500);
    expect(profitableLong.ratio).toBe(3);

    const losingShort = computeCollateralHealth(position({ side: 'short', markPricePerTon: 55 }));
    expect(losingShort.unrealizedPnl).toBe(-500);
    expect(losingShort.equity).toBe(500);
    expect(losingShort.ratio).toBe(LIQUIDATION_THRESHOLD);
    expect(losingShort.liquidatable).toBe(true);
  });

  it('flags warning, liquidation, and wiped-out collateral at the health bands', () => {
    const warning = computeCollateralHealth(position({ collateral: 625 }));
    expect(warning.ratio).toBeCloseTo(LIQUIDATION_WARNING_THRESHOLD);
    expect(warning.liquidatable).toBe(false);
    expect(warning.warning).toBe(true);

    const near = computeCollateralHealth(position({ collateral: 550 }));
    expect(near.ratio).toBeCloseTo(1.1);
    expect(near.liquidatable).toBe(false);
    expect(near.warning).toBe(true);

    const liquidated = computeCollateralHealth(position({ collateral: 500 }));
    expect(liquidated.ratio).toBeCloseTo(LIQUIDATION_THRESHOLD);
    expect(liquidated.liquidatable).toBe(true);
    expect(liquidated.warning).toBe(false);

    const wipedOut = computeCollateralHealth(position({ collateral: 100, markPricePerTon: 20 }));
    expect(wipedOut.equity).toBeLessThanOrEqual(0);
    expect(wipedOut.ratio).toBe(0);
    expect(wipedOut.liquidatable).toBe(true);
  });

  it('treats positions whose delivery year has arrived as expired', () => {
    expect(isPositionExpired({ deliveryYear: 2025 }, 2026)).toBe(true);
    expect(isPositionExpired({ deliveryYear: 2026 }, 2026)).toBe(true);
    expect(isPositionExpired({ deliveryYear: 2027 }, 2026)).toBe(false);
  });
});
