/**
 * View-model layer for the corporate buyer dashboard.
 *
 * The dashboard UI renders one stable shape (`BuyerDashboardView`). It can be
 * built from two places:
 *
 *   - `buildLiveDashboardView` — reshapes the `/api/v2/buyer-analytics`
 *     `BuyerAnalyticsSummary` (offset-aggregation backed) into that shape,
 *     including each project's chain-of-custody stages.
 *   - `buildDemoDashboardView` — derives the same shape from the illustrative
 *     mock purchases in `lib/api/mock/corporateBuyer.ts`, so the page still
 *     renders when the analytics API is unavailable.
 *
 * Both builders are pure functions, so the mapping is unit-testable without a
 * network or database.
 */

import type { BuyerAnalyticsSummary, SupplyChainStage } from '@/lib/api/buyer-analytics';
import type { OffsetPlatform } from '@/lib/api/offset-aggregation';
import {
  computeCoBenefits,
  computePortfolioSummary,
  computeProjectAllocations,
  mockMonthlyTrends,
  mockPurchases,
  type CoBenefitSummary,
  type MonthlyTrend,
  type OffsetPurchase,
  type ProjectAllocation,
} from '@/lib/api/mock/corporateBuyer';

/** Buyer scope used by the dashboard when no session-level buyer id exists yet. */
export const DEFAULT_BUYER_ID = 'acme-corp';

const PLATFORM_LABELS: Record<OffsetPlatform, string> = {
  stellar: 'Stellar Ledger',
  'tree-registry': 'Tree Registry',
  verra: 'Verra (VCS)',
  'gold-standard': 'Gold Standard',
  'climate-action-reserve': 'Climate Action Reserve',
  'plan-vivo': 'Plan Vivo',
  unverified: 'Unverified',
};

/** Human-readable registry/standard name for an aggregation platform id. */
export function platformLabel(platform: OffsetPlatform): string {
  return PLATFORM_LABELS[platform] ?? platform;
}

export interface BuyerDashboardAllocation extends ProjectAllocation {
  /** Chain-of-custody stages, present when the view is built from the API. */
  stages?: SupplyChainStage[];
  purchaseCount?: number;
  retiredTonnes?: number;
  firstPurchasedAt?: string;
  lastPurchasedAt?: string;
  /** Individual purchase records; only the mock feed carries these today. */
  purchases?: OffsetPurchase[];
}

export interface BuyerDashboardTrendDirection {
  direction: 'up' | 'down' | 'flat';
  tonnesChangePercentage: number;
  costPerTonChangePercentage: number;
}

export interface BuyerDashboardSummary {
  totalTons: number;
  retiredTons: number;
  totalSpend: number;
  avgCostPerTon: number;
  projectCount: number;
  countries: string[];
}

export interface BuyerDashboardView {
  source: 'live' | 'demo';
  buyerLabel: string;
  summary: BuyerDashboardSummary;
  allocations: BuyerDashboardAllocation[];
  coBenefits: CoBenefitSummary[];
  trends: MonthlyTrend[];
  trendDirection?: BuyerDashboardTrendDirection;
}

function countryFromLocation(location: string | null): string {
  return (location ?? '').split(',')[0]?.trim() || 'Unknown';
}

/** Maps a live analytics summary into the dashboard's render shape. */
export function buildLiveDashboardView(summary: BuyerAnalyticsSummary): BuyerDashboardView {
  const allocations: BuyerDashboardAllocation[] = summary.supplyChain.map((project) => ({
    projectId: project.projectId,
    projectName: project.projectName,
    projectType:
      project.projectType ??
      (project.assetType === 'sequestration' ? 'Sequestration' : 'Carbon Credit'),
    location: project.location ?? '—',
    country: countryFromLocation(project.location),
    tons: project.tonnes,
    spend: project.costUsd,
    avgPricePerTon: project.costPerTonUsd,
    coBenefits: project.coBenefits,
    verificationStandard: platformLabel(project.platform),
    vintage: project.vintages[0] ?? 0,
    stages: project.stages,
    purchaseCount: project.purchaseCount,
    retiredTonnes: project.retiredTonnes,
    firstPurchasedAt: project.firstPurchasedAt,
    lastPurchasedAt: project.lastPurchasedAt,
  }));

  const countries = [...new Set(allocations.map((a) => a.country))].filter((c) => c !== 'Unknown');

  return {
    source: 'live',
    buyerLabel: summary.buyerId,
    summary: {
      totalTons: summary.totals.totalTonnes,
      retiredTons: summary.totals.retiredTonnes,
      totalSpend: summary.totals.totalCostUsd,
      avgCostPerTon: summary.totals.costPerTonUsd,
      projectCount: summary.totals.projectCount,
      countries,
    },
    allocations: [...allocations].sort((a, b) => b.tons - a.tons),
    coBenefits: summary.coBenefits.map((cb) => ({
      label: cb.name,
      count: cb.projectCount,
      tons: cb.tonnes,
    })),
    trends: summary.trends.points.map((point) => ({
      month: point.label,
      tonsRetired: point.tonnes,
      spend: point.costUsd,
      avgPricePerTon: point.costPerTonUsd,
    })),
    trendDirection: {
      direction: summary.trends.direction,
      tonnesChangePercentage: summary.trends.tonnesChangePercentage,
      costPerTonChangePercentage: summary.trends.costPerTonChangePercentage,
    },
  };
}

/** Builds the fallback view from the illustrative mock purchase feed. */
export function buildDemoDashboardView(): BuyerDashboardView {
  const summary = computePortfolioSummary(mockPurchases);
  const allocations = computeProjectAllocations(mockPurchases).map((allocation) => ({
    ...allocation,
    purchases: mockPurchases.filter((p) => p.projectId === allocation.projectId),
  }));

  return {
    source: 'demo',
    buyerLabel: 'Acme Corp',
    summary: {
      totalTons: summary.totalTons,
      retiredTons: summary.retiredTons,
      totalSpend: summary.totalSpend,
      avgCostPerTon: summary.avgCostPerTon,
      projectCount: summary.projectCount,
      countries: [...new Set(mockPurchases.map((p) => p.country))],
    },
    allocations,
    coBenefits: computeCoBenefits(mockPurchases),
    trends: mockMonthlyTrends,
  };
}

/**
 * Fetches the live analytics summary for a buyer and maps it to the dashboard
 * view. Throws on any transport, HTTP, or parse failure so callers can fall
 * back to the demo view.
 */
export async function fetchBuyerDashboardView(
  buyerId: string = DEFAULT_BUYER_ID,
  signal?: AbortSignal
): Promise<BuyerDashboardView> {
  const response = await fetch(`/api/v2/buyer-analytics?buyerId=${encodeURIComponent(buyerId)}`, {
    signal,
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`buyer analytics request failed with status ${response.status}`);
  }

  return buildLiveDashboardView((await response.json()) as BuyerAnalyticsSummary);
}
