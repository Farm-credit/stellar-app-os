import { describe, expect, it, vi } from 'vitest';

import {
  computeHistoricalAnalytics,
  earliestHistoryDay,
  getHistoricalAnalytics,
  periodStart,
  type HistoricalAnalyticsQuery,
  type MarketActivity,
} from '../historical-analytics';

const NOW = new Date('2026-12-18T12:00:00Z');
const BASE: HistoricalAnalyticsQuery = {
  from: '2026-07-01',
  to: '2026-09-30',
  granularity: 'monthly',
};

const ACTIVITY: MarketActivity = {
  rows: [
    // PROJ-002 = Renewable Energy, africa; PROJ-001 = Reforestation, latin-america
    {
      day: '2026-07-03',
      buyer: 'GBUYER_A',
      projectId: 'PROJ-002',
      projectType: null,
      purchased: 10,
      retired: 0,
    },
    {
      day: '2026-07-20',
      buyer: 'GBUYER_B',
      projectId: 'PROJ-001',
      projectType: null,
      purchased: 5,
      retired: 0,
    },
    {
      day: '2026-08-02',
      buyer: 'GBUYER_A',
      projectId: 'PROJ-002',
      projectType: null,
      purchased: 0,
      retired: 4,
    },
    // Not in the catalog: classified by the receipt's project type only.
    {
      day: '2026-09-09',
      buyer: 'GBUYER_C',
      projectId: 'EXT-9',
      projectType: 'reforestation',
      purchased: 0,
      retired: 2,
    },
  ],
  firstSeen: [
    { buyer: 'GBUYER_A', projectId: 'PROJ-002', projectType: null, firstDay: '2026-03-01' },
    { buyer: 'GBUYER_B', projectId: 'PROJ-001', projectType: null, firstDay: '2026-07-20' },
    { buyer: 'GBUYER_C', projectId: 'EXT-9', projectType: 'reforestation', firstDay: '2026-09-09' },
  ],
};

describe('historical carbon analytics (#1285)', () => {
  it('buckets days into every granularity', () => {
    expect(periodStart('2026-08-19', 'daily')).toBe('2026-08-19');
    expect(periodStart('2026-08-19', 'weekly')).toBe('2026-08-17'); // Monday
    expect(periodStart('2026-08-17', 'weekly')).toBe('2026-08-17');
    expect(periodStart('2026-08-19', 'monthly')).toBe('2026-08-01');
    expect(periodStart('2026-08-19', 'quarterly')).toBe('2026-07-01');
    expect(periodStart('2026-12-31', 'quarterly')).toBe('2026-10-01');
    expect(periodStart('2026-08-19', 'yearly')).toBe('2026-01-01');
  });

  it('limits history to the last 730 days', () => {
    expect(earliestHistoryDay('2026-12-18')).toBe('2024-12-19');
  });

  it('returns a volume-weighted price per period in range', () => {
    const result = computeHistoricalAnalytics(BASE, null, NOW);
    expect(result.priceSeries.map((p) => p.timestamp)).toEqual([
      '2026-07-01',
      '2026-08-01',
      '2026-09-01',
    ]);
    for (const point of result.priceSeries) {
      expect(point.price).toBeGreaterThan(0);
      expect(point.volume).toBeGreaterThan(0);
    }
    const quarterly = computeHistoricalAnalytics({ ...BASE, granularity: 'quarterly' }, null, NOW);
    expect(quarterly.priceSeries).toHaveLength(1);
  });

  it('reports the same price for a date whatever range is requested', () => {
    const day = '2026-08-15';
    const narrow = computeHistoricalAnalytics(
      { from: day, to: day, granularity: 'daily' },
      null,
      NOW
    );
    const wide = computeHistoricalAnalytics(
      { from: '2026-01-01', to: '2026-11-30', granularity: 'daily' },
      null,
      NOW
    );
    expect(wide.priceSeries.find((p) => p.timestamp === day)).toEqual(narrow.priceSeries[0]);
  });

  it('filters by region and project type', () => {
    const africa = computeHistoricalAnalytics({ ...BASE, regions: ['africa'] }, null, NOW);
    expect(africa.projects.map((p) => p.projectId).sort()).toEqual(['PROJ-002', 'PROJ-007']);
    expect(africa.breakdowns.region.map((b) => b.key)).toEqual(['africa']);

    const reforestation = computeHistoricalAnalytics(
      { ...BASE, projectTypes: ['Reforestation'] },
      null,
      NOW
    );
    expect(new Set(reforestation.projects.map((p) => p.projectType))).toEqual(
      new Set(['Reforestation'])
    );
    expect(Object.keys(reforestation.priceSeriesByProjectType)).toEqual(['Reforestation']);
  });

  it('summarises project price performance', () => {
    const [project] = computeHistoricalAnalytics(
      { ...BASE, regions: ['oceania'] },
      null,
      NOW
    ).projects;
    expect(project.projectId).toBe('PROJ-005');
    expect(project.priceChangePercent).toBeCloseTo(
      ((project.lastPrice - project.firstPrice) / project.firstPrice) * 100,
      1
    );
  });

  it('computes buyer trends, new buyers and retirements', () => {
    const result = computeHistoricalAnalytics(BASE, ACTIVITY, NOW);
    expect(result.sources.marketActivity).toBe('database');
    expect(result.buyerTrends).toEqual([
      { timestamp: '2026-07-01', buyers: 2, newBuyers: 1, volume: 15 }, // A is not new (March)
      { timestamp: '2026-08-01', buyers: 1, newBuyers: 0, volume: 0 },
      { timestamp: '2026-09-01', buyers: 1, newBuyers: 1, volume: 0 },
    ]);
    expect(result.projectPerformance.map((p) => p.creditsRetired)).toEqual([0, 4, 2]);
    const kenya = result.projects.find((p) => p.projectId === 'PROJ-002')!;
    expect(kenya).toMatchObject({ creditsPurchased: 10, creditsRetired: 4 });
    const byType = Object.fromEntries(result.breakdowns.projectType.map((b) => [b.key, b]));
    expect(byType.Reforestation).toMatchObject({
      creditsPurchased: 5,
      creditsRetired: 2,
      buyers: 2,
    });
  });

  it('applies filters to market activity, including unlisted projects', () => {
    const africa = computeHistoricalAnalytics({ ...BASE, regions: ['africa'] }, ACTIVITY, NOW);
    expect(africa.buyerTrends.map((p) => p.buyers)).toEqual([1, 1, 0]);
    // Unlisted projects have no region, so a region filter excludes them.
    expect(africa.breakdowns.region.map((b) => b.key)).toEqual(['africa']);

    const reforestation = computeHistoricalAnalytics(
      { ...BASE, projectTypes: ['Reforestation'] },
      ACTIVITY,
      NOW
    );
    expect(reforestation.buyerTrends.map((p) => p.buyers)).toEqual([1, 0, 1]);
  });

  it('never exposes buyer identities', () => {
    const json = JSON.stringify(computeHistoricalAnalytics(BASE, ACTIVITY, NOW));
    expect(json).not.toContain('GBUYER');
  });

  it('degrades to price-only analytics when market activity is unavailable', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const result = await getHistoricalAnalytics(
      BASE,
      { load: () => Promise.reject(new Error('db down')) },
      NOW
    );
    expect(result.sources.marketActivity).toBe('unavailable');
    expect(result.buyerTrends).toEqual([]);
    expect(result.priceSeries.length).toBeGreaterThan(0);
    error.mockRestore();

    const none = await getHistoricalAnalytics(BASE, null, NOW);
    expect(none.sources.marketActivity).toBe('unavailable');
  });
});
