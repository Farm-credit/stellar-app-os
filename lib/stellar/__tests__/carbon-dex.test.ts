import { describe, it, expect } from 'vitest';
import {
  DEFAULT_FEE_BPS,
  DEFAULT_SLIPPAGE_BPS,
  MAX_SLIPPAGE_BPS,
  PAIR_MINIMUM_LIQUIDITY,
  assertSlippageGuardrail,
  calculateAddLiquidity,
  calculatePoolSharePct,
  calculateRemoveLiquidity,
  calculateSwapQuote,
  validateSlippageBps,
} from '../carbon-dex';

describe('carbon-dex AMM math & slippage guardrails', () => {
  describe('calculateSwapQuote', () => {
    it('computes constant-product xy=k output with 0.30% fee', () => {
      const quote = calculateSwapQuote({
        amountIn: 100,
        reserveIn: 10_000,
        reserveOut: 25_000,
        feeBps: DEFAULT_FEE_BPS,
        slippageBps: DEFAULT_SLIPPAGE_BPS,
      });

      // fee = 100 * 30 / 10_000 = 0.3
      // amountAfterFee = 99.7
      // amountOut = (25_000 * 99.7) / (10_000 + 99.7) = 246.789508...
      expect(quote.feeAmount).toBeCloseTo(0.3, 6);
      expect(quote.amountOut).toBeCloseTo(246.789509, 5);
      expect(quote.minAmountOut).toBeCloseTo(quote.amountOut * 0.995, 6);
      expect(quote.spotPrice).toBeCloseTo(2.5, 6);
      expect(quote.executionPrice).toBeLessThan(quote.spotPrice);
      expect(quote.priceImpactPct).toBeGreaterThan(0);
      expect(quote.highPriceImpact).toBe(false);
    });

    it('flags high price impact when trade size is large relative to pool reserves', () => {
      const quote = calculateSwapQuote({
        amountIn: 2_000,
        reserveIn: 10_000,
        reserveOut: 25_000,
      });

      expect(quote.priceImpactPct).toBeGreaterThan(5);
      expect(quote.highPriceImpact).toBe(true);
    });

    it('rejects non-positive input amounts and empty reserves', () => {
      expect(() =>
        calculateSwapQuote({ amountIn: 0, reserveIn: 10_000, reserveOut: 25_000 })
      ).toThrow('Swap input amount must be positive');

      expect(() =>
        calculateSwapQuote({ amountIn: -5, reserveIn: 10_000, reserveOut: 25_000 })
      ).toThrow('Swap input amount must be positive');

      expect(() =>
        calculateSwapQuote({ amountIn: 10, reserveIn: 0, reserveOut: 25_000 })
      ).toThrow('Insufficient pool liquidity');
    });
  });

  describe('slippage guardrails', () => {
    it('accepts valid slippage bounds and rejects out-of-range values', () => {
      expect(() => validateSlippageBps(0)).not.toThrow();
      expect(() => validateSlippageBps(50)).not.toThrow();
      expect(() => validateSlippageBps(MAX_SLIPPAGE_BPS)).not.toThrow();

      expect(() => validateSlippageBps(-1)).toThrow('Slippage tolerance must be between 0% and 10%');
      expect(() => validateSlippageBps(MAX_SLIPPAGE_BPS + 1)).toThrow(
        'Slippage tolerance must be between 0% and 10%'
      );
      expect(() => validateSlippageBps(Number.NaN)).toThrow();
    });

    it('enforces minimum output guardrail', () => {
      expect(() => assertSlippageGuardrail(246.0, 245.5)).not.toThrow();
      expect(() => assertSlippageGuardrail(245.5, 245.5)).not.toThrow();
      expect(() => assertSlippageGuardrail(244.0, 245.5)).toThrow('Slippage exceeded');
    });
  });

  describe('liquidity math & fee attribution', () => {
    it('mints initial LP shares minus PAIR_MINIMUM_LIQUIDITY', () => {
      const result = calculateAddLiquidity({
        amountA: 10_000,
        amountB: 10_000,
        reserveA: 0,
        reserveB: 0,
        totalLpShares: 0,
      });

      expect(result.sharesMinted).toBe(10_000 - PAIR_MINIMUM_LIQUIDITY);
      expect(result.newTotalShares).toBe(10_000);
      expect(result.poolSharePct).toBeCloseTo(90, 4);
    });

    it('rejects initial deposit below minimum liquidity', () => {
      expect(() =>
        calculateAddLiquidity({
          amountA: 500,
          amountB: 500,
          reserveA: 0,
          reserveB: 0,
          totalLpShares: 0,
        })
      ).toThrow('Initial deposit is below minimum liquidity threshold');
    });

    it('mints proportional shares for subsequent deposits', () => {
      const result = calculateAddLiquidity({
        amountA: 1_000,
        amountB: 2_500,
        reserveA: 10_000,
        reserveB: 25_000,
        totalLpShares: 15_000,
      });

      expect(result.sharesMinted).toBeCloseTo(1_500, 6);
      expect(result.poolSharePct).toBeCloseTo((1_500 / 16_500) * 100, 4);
    });

    it('computes proportional withdrawal and accrued LP fees', () => {
      const result = calculateRemoveLiquidity({
        shares: 1_500,
        reserveA: 10_000,
        reserveB: 25_000,
        totalLpShares: 15_000,
        totalAccruedFeesA: 120,
        totalAccruedFeesB: 300,
      });

      expect(result.amountA).toBeCloseTo(1_000, 6);
      expect(result.amountB).toBeCloseTo(2_500, 6);
      expect(result.poolSharePct).toBeCloseTo(10, 6);
      expect(result.accruedFeesA).toBeCloseTo(12, 6);
      expect(result.accruedFeesB).toBeCloseTo(30, 6);
    });

    it('computes pool share percentage safely', () => {
      expect(calculatePoolSharePct(0, 10_000)).toBe(0);
      expect(calculatePoolSharePct(500, 0)).toBe(0);
      expect(calculatePoolSharePct(2_500, 10_000)).toBeCloseTo(25, 6);
    });
  });
});
