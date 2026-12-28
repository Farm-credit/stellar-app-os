import { describe, expect, it } from 'vitest';
import {
  computeHistoricalPriceStats,
  farmerIncomePredictionRequestSchema,
  predictFarmerIncome,
} from '@/lib/api/farmer-income-prediction';

describe('farmer income prediction v1 compatibility exports (#1359)', () => {
  it('computes historical price statistics and handles empty input', () => {
    expect(computeHistoricalPriceStats([])).toBeNull();
    const stats = computeHistoricalPriceStats([10, 20, 30]);
    expect(stats).toMatchObject({
      sampleSize: 3,
      mean: 20,
      min: 10,
      max: 30,
    });
    expect(stats?.standardDeviation).toBeCloseTo(8.16, 2);
  });

  it('validates v1 request payloads', () => {
    expect(
      farmerIncomePredictionRequestSchema.safeParse({
        landSizeHectares: 0,
        location: 'Kenya',
        practiceType: 'agroforestry',
      }).success
    ).toBe(true);

    expect(
      farmerIncomePredictionRequestSchema.safeParse({
        landSizeHectares: -2,
        location: 'K',
        practiceType: 'agroforestry',
      }).success
    ).toBe(false);
  });

  it('predicts v1 income from explicit historical prices with known practice/location flags', () => {
    const result = predictFarmerIncome({
      landSizeHectares: 10,
      location: 'africa',
      practiceType: 'agroforestry',
      historicalPrices: [20, 25, 30],
      durationYears: 5,
    });

    expect(result.knownPracticeType).toBe(true);
    expect(result.knownLocation).toBe(true);
    expect(result.assumptions.priceSampleSize).toBe(3);
    expect(result.annualIncome.expected).toBeGreaterThan(0);
    expect(result.totalIncome.expected).toBeCloseTo(result.annualIncome.expected * 5, 1);
    expect(result.confidenceInterval.lower).toBeLessThanOrEqual(result.confidenceInterval.upper);
  });

  it('falls back safely for unknown practice types and zero land size', () => {
    const unknown = predictFarmerIncome({
      landSizeHectares: 10,
      location: 'unknown-place',
      practiceType: 'unknown-practice',
      historicalPrices: [20, 25, 30],
    });
    expect(unknown.knownPracticeType).toBe(false);
    expect(unknown.knownLocation).toBe(false);
    expect(unknown.annualIncome.expected).toBeGreaterThan(0);

    const zero = predictFarmerIncome({
      landSizeHectares: 0,
      location: 'africa',
      practiceType: 'agroforestry',
      historicalPrices: [20, 25, 30],
    });
    expect(zero.annualIncome.expected).toBe(0);
    expect(zero.totalIncome.expected).toBe(0);
  });
});
