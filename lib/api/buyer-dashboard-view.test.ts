/**
 * Unit tests for the corporate buyer dashboard view-model — Issue #1413 UI.
 *
 * Verifies that the live `/api/v2/buyer-analytics` summary maps onto the
 * dashboard's render shape (totals, cost per ton, co-benefits, supply chain
 * custody stages, trend points) and that the demo fallback produces the same
 * shape from the mock feed.
 */

import { describe, expect, it } from 'vitest';
import {
  buildDemoDashboardView,
  buildLiveDashboardView,
  platformLabel,
} from '@/lib/api/buyer-dashboard-view';
import type { BuyerAnalyticsSummary } from '@/lib/api/buyer-analytics';

function liveSummary(): BuyerAnalyticsSummary {
  return {
    buyerId: 'acme-corp',
    account: null,
    generatedAt: '2026-01-15T00:00:00.000Z',
    filters: {
      platforms: null,
      projectIds: null,
      status: 'all',
      from: null,
      to: null,
      interval: 'month',
    },
    totals: {
      purchaseCount: 3,
      projectCount: 2,
      totalTonnes: 1_200,
      creditTonnes: 700,
      sequestrationTonnes: 500,
      activeTonnes: 900,
      retiredTonnes: 300,
      totalCostUsd: 42_000,
      pricedTonnes: 1_200,
      costPerTonUsd: 35,
      minCostPerTonUsd: 30,
      maxCostPerTonUsd: 40,
      retirementCount: 1,
    },
    coBenefits: [
      { name: 'Biodiversity', projectCount: 2, tonnes: 1_000, sharePercentage: 83.33 },
      { name: 'Job Creation', projectCount: 1, tonnes: 200, sharePercentage: 16.67 },
    ],
    supplyChain: [
      {
        projectId: 'proj-001',
        projectName: 'Amazon Rainforest Restoration',
        platform: 'verra',
        assetType: 'credit',
        projectType: 'REDD+',
        location: 'Brazil, Amazon Basin',
        vintages: [2024],
        coBenefits: ['Biodiversity'],
        purchaseCount: 2,
        tonnes: 1_000,
        retiredTonnes: 300,
        costUsd: 30_000,
        costPerTonUsd: 30,
        firstPurchasedAt: '2025-11-01T00:00:00.000Z',
        lastPurchasedAt: '2026-01-10T00:00:00.000Z',
        stages: [
          { stage: 'origination', status: 'complete', detail: 'REDD+ · Brazil' },
          { stage: 'verification', status: 'complete', detail: 'Verified by verra' },
          {
            stage: 'issuance',
            status: 'complete',
            at: '2024-01-01T00:00:00.000Z',
            detail: 'Vintage 2024',
          },
          {
            stage: 'purchase',
            status: 'complete',
            at: '2025-11-01T00:00:00.000Z',
            detail: '2 purchases',
          },
          { stage: 'retirement', status: 'pending', detail: '300 t retired, remainder active' },
        ],
      },
      {
        projectId: 'proj-002',
        projectName: 'Kenya Agroforestry',
        platform: 'tree-registry',
        assetType: 'sequestration',
        projectType: null,
        location: null,
        vintages: [],
        coBenefits: ['Job Creation'],
        purchaseCount: 1,
        tonnes: 200,
        retiredTonnes: 0,
        costUsd: 12_000,
        costPerTonUsd: 60,
        firstPurchasedAt: '2026-01-05T00:00:00.000Z',
        lastPurchasedAt: '2026-01-05T00:00:00.000Z',
        stages: [
          { stage: 'origination', status: 'complete', detail: 'Sequestration' },
          {
            stage: 'retirement',
            status: 'not-applicable',
            detail: 'Sequestration positions are not retired',
          },
        ],
      },
    ],
    trends: {
      interval: 'month',
      direction: 'up',
      tonnesChangePercentage: 25,
      costPerTonChangePercentage: -4.5,
      points: [
        {
          period: '2025-12',
          label: 'Dec 2025',
          purchaseCount: 1,
          tonnes: 400,
          costUsd: 12_000,
          costPerTonUsd: 30,
        },
        {
          period: '2026-01',
          label: 'Jan 2026',
          purchaseCount: 2,
          tonnes: 500,
          costUsd: 17_500,
          costPerTonUsd: 35,
        },
      ],
    },
    sourceStatuses: [],
    invalidPositionCount: 0,
  };
}

describe('platformLabel', () => {
  it('maps platform ids to registry names', () => {
    expect(platformLabel('verra')).toBe('Verra (VCS)');
    expect(platformLabel('gold-standard')).toBe('Gold Standard');
    expect(platformLabel('tree-registry')).toBe('Tree Registry');
  });
});

describe('buildLiveDashboardView', () => {
  const view = buildLiveDashboardView(liveSummary());

  it('carries the buyer label, live source, and portfolio totals', () => {
    expect(view.source).toBe('live');
    expect(view.buyerLabel).toBe('acme-corp');
    expect(view.summary.totalTons).toBe(1_200);
    expect(view.summary.retiredTons).toBe(300);
    expect(view.summary.totalSpend).toBe(42_000);
    expect(view.summary.avgCostPerTon).toBe(35);
    expect(view.summary.projectCount).toBe(2);
  });

  it('derives covered countries from project locations', () => {
    expect(view.summary.countries).toEqual(['Brazil']);
  });

  it('maps supply chain projects, sorted by tonnes, with custody stages', () => {
    expect(view.allocations.map((a) => a.projectId)).toEqual(['proj-001', 'proj-002']);

    const [amazon, kenya] = view.allocations;
    expect(amazon.verificationStandard).toBe('Verra (VCS)');
    expect(amazon.vintage).toBe(2024);
    expect(amazon.purchaseCount).toBe(2);
    expect(amazon.retiredTonnes).toBe(300);
    expect(amazon.stages?.map((s) => s.stage)).toEqual([
      'origination',
      'verification',
      'issuance',
      'purchase',
      'retirement',
    ]);

    // Project without registry metadata still renders a type and a location.
    expect(kenya.projectType).toBe('Sequestration');
    expect(kenya.verificationStandard).toBe('Tree Registry');
    expect(kenya.location).toBe('—');
    expect(kenya.country).toBe('Unknown');
    expect(kenya.stages).toHaveLength(2);
  });

  it('maps co-benefits and trend points onto the chart shapes', () => {
    expect(view.coBenefits[0]).toMatchObject({ label: 'Biodiversity', tons: 1_000, count: 2 });

    expect(view.trends).toEqual([
      { month: 'Dec 2025', tonsRetired: 400, spend: 12_000, avgPricePerTon: 30 },
      { month: 'Jan 2026', tonsRetired: 500, spend: 17_500, avgPricePerTon: 35 },
    ]);
    expect(view.trendDirection).toEqual({
      direction: 'up',
      tonnesChangePercentage: 25,
      costPerTonChangePercentage: -4.5,
    });
  });
});

describe('buildDemoDashboardView', () => {
  const view = buildDemoDashboardView();

  it('produces the same render shape from the mock feed', () => {
    expect(view.source).toBe('demo');
    expect(view.buyerLabel).toBe('Acme Corp');
    expect(view.summary.totalTons).toBeGreaterThan(0);
    expect(view.summary.countries.length).toBeGreaterThan(0);
    expect(view.trends.length).toBeGreaterThan(0);
    expect(view.coBenefits.length).toBeGreaterThan(0);
  });

  it('attaches per-project purchase rows so the drill-down still renders', () => {
    for (const allocation of view.allocations) {
      expect(allocation.purchases?.length).toBeGreaterThan(0);
      expect(allocation.purchases?.every((p) => p.projectId === allocation.projectId)).toBe(true);
    }
  });
});
