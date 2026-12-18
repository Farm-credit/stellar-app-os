// @vitest-environment node
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route';
import {
  aggregateOracleTicksToOhlcv,
  ORACLE_PRICE_SCALE,
} from '@/lib/services/historicalCarbonDataService';

const call = (query: string) =>
  GET(new NextRequest(`http://localhost:3000/api/carbon/historical?${query}`));

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-18T12:00:00Z'));
  vi.stubEnv('DATABASE_URL', '');
});

afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('GET /api/carbon/historical', () => {
  it.each(['24h', '7d', '30d', '1y'] as const)(
    'returns OHLCV candles and oracle metadata for timeframe=%s',
    async (timeframe) => {
      const res = await call(`timeframe=${timeframe}`);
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
    }
  );

  it('rejects invalid timeframe with 400', async () => {
    expect((await call('timeframe=5m')).status).toBe(400);
  });

  it('honours startDate, endDate and granularity (Issue #1285)', async () => {
    const res = await call('startDate=2026-01-01&endDate=2026-06-30&granularity=monthly');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.query.granularity).toBe('monthly');
    expect(body.range).toEqual({ from: '2026-01-01', to: '2026-06-30', granularity: 'monthly' });
    expect(body.priceSeries.map((p: { timestamp: string }) => p.timestamp)).toEqual([
      '2026-01-01',
      '2026-02-01',
      '2026-03-01',
      '2026-04-01',
      '2026-05-01',
      '2026-06-01',
    ]);
    expect(body.projectPerformance).toHaveLength(6);
    expect(body.projects.length).toBeGreaterThan(0);
    expect(body.breakdowns.region.length).toBeGreaterThan(0);
    expect(body.breakdowns.projectType.length).toBeGreaterThan(0);
    // No database configured in this test: buyer activity is reported as unavailable.
    expect(body.sources).toEqual({ prices: 'catalog', marketActivity: 'unavailable' });
  });

  it('supports quarterly and yearly granularity', async () => {
    const quarterly = await (
      await call('startDate=2026-01-01&endDate=2026-12-01&granularity=quarterly')
    ).json();
    expect(quarterly.priceSeries).toHaveLength(4);
    const yearly = await (
      await call('startDate=2025-06-01&endDate=2026-06-01&granularity=yearly')
    ).json();
    expect(yearly.priceSeries.map((p: { timestamp: string }) => p.timestamp)).toEqual([
      '2025-01-01',
      '2026-01-01',
    ]);
  });

  it('filters by region and project type, case-insensitively', async () => {
    const body = await (
      await call('startDate=2026-06-01&endDate=2026-08-31&region=Africa&projectType=reforestation')
    ).json();
    expect(body.filters).toEqual({ regions: ['africa'], projectTypes: ['Reforestation'] });
    expect(body.projects.map((p: { projectId: string }) => p.projectId)).toEqual(['PROJ-007']);
  });

  it('rejects unknown filters', async () => {
    expect((await call('startDate=2026-06-01&endDate=2026-08-31&region=mars')).status).toBe(400);
    expect((await call('startDate=2026-06-01&endDate=2026-08-31&projectType=Oil')).status).toBe(
      400
    );
  });

  it('only reports the past', async () => {
    const body = await (
      await call('startDate=2026-12-01&endDate=2027-03-01&granularity=daily')
    ).json();
    expect(body.range.to).toBe('2026-12-18');
    expect((await call('startDate=2027-01-01&endDate=2027-02-01')).status).toBe(400);
    expect((await call('startDate=2020-01-01&endDate=2020-02-01')).status).toBe(400);
  });

  it('validates dates and granularity', async () => {
    expect((await call('startDate=nope&endDate=2026-02-01')).status).toBe(400);
    expect((await call('startDate=2026-03-01&endDate=2026-02-01')).status).toBe(400);
    expect((await call('startDate=2026-01-01&endDate=2026-02-01&granularity=hourly')).status).toBe(
      400
    );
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
      '24h'
    );

    expect(candles).toHaveLength(2);
    expect(candles[0].open).toBe(25);
    expect(candles[0].close).toBe(25);
    expect(candles[0].isSparse).toBe(true);
    expect(candles[1].open).toBe(26.5);
    expect(candles[1].volume).toBe(80);
  });
});
