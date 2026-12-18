import { describe, it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route';
import {
  aggregateOracleTicksToOhlcv,
  ORACLE_PRICE_SCALE,
} from '@/lib/services/historicalCarbonDataService';

describe('GET /api/carbon/historical', () => {
  it.each(['24h', '7d', '30d', '1y'] as const)(
    'returns OHLCV candles and oracle metadata for timeframe=%s',
    async (timeframe) => {
      const req = new NextRequest(`http://localhost:3000/api/carbon/historical?timeframe=${timeframe}`);
      const res = await GET(req);
      expect(res.status).toBe(200);

      const body = await res.json();
      expect(body.timeframe).toBe(timeframe);
      expect(Array.isArray(body.ohlcv)).toBe(true);
      expect(body.ohlcv.length).toBeGreaterThan(0);
      expect(body.oracle.contract).toBe('carbon-price-oracle');
      expect(body.oracle.priceScale).toBe(ORACLE_PRICE_SCALE);

      const first = body.ohlcv[0];
      expect(first.high).toBeGreaterThanOrEqual(Math.max(first.open, first.close));
      expect(first.low).toBeLessThanOrEqual(Math.min(first.open, first.close));
      expect(first.volume).toBeGreaterThanOrEqual(0);
    },
  );

  it('rejects invalid timeframe with 400', async () => {
    const req = new NextRequest('http://localhost:3000/api/carbon/historical?timeframe=5m');
    const res = await GET(req);
    expect(res.status).toBe(400);
  });

  it('remains backwards compatible with startDate, endDate, and granularity', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/carbon/historical?startDate=2026-01-01&endDate=2026-06-01&granularity=monthly',
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.query.granularity).toBe('monthly');
  });
});

describe('aggregateOracleTicksToOhlcv', () => {
  it('returns empty array for empty ticks', () => {
    expect(aggregateOracleTicksToOhlcv([], 3600, '24h')).toEqual([]);
  });

  it('marks single-tick buckets as sparse and scales by ORACLE_PRICE_SCALE', () => {
    const candles = aggregateOracleTicksToOhlcv(
      [
        { priceScaled: 25_000_000, timestamp: 1700000100, volume: 120 },
        { priceScaled: 26_500_000, timestamp: 1700007300, volume: 80 },
      ],
      3600,
      '24h',
    );

    expect(candles).toHaveLength(2);
    expect(candles[0].open).toBe(25);
    expect(candles[0].close).toBe(25);
    expect(candles[0].isSparse).toBe(true);
    expect(candles[1].open).toBe(26.5);
    expect(candles[1].volume).toBe(80);
  });
});
