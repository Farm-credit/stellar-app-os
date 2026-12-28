import type { CreditHolding, OwnedCredit } from '@/lib/types/credits';

/**
 * Fractional impact-certificate shares (issue #2015).
 *
 * A micro-benefactor buys a fraction (e.g. 1/10) of an impact certificate. The
 * Soroban contracts (`impact-certificate-fractionalization` and
 * `carbon-fractionalization`) track the fractions on-chain; this module turns
 * the raw share holdings into the buyer-facing portfolio view-model, including
 * the proportional CO2 offset and whether the holder has assembled a full
 * share that can be recombined to redeem the underlying NFT certificate.
 */

/** A single fractional share holding as read from the Stellar wallet. */
export interface FractionalShareHolding {
  /** Underlying impact certificate / NFT identifier. */
  certificateId: string;
  /** Project the certificate belongs to. */
  projectId: string;
  /** Fraction of the certificate owned, expressed in basis points (1..10000). */
  fractionBps: number;
  /** Price paid for this fraction, in USD. */
  purchasePrice: number;
  /** ISO date the fraction was acquired. */
  acquiredAt: string;
  /** Optional human-readable label for the certificate. */
  certificateName?: string;
}

/** Plot metadata used to derive the proportional CO2 offset of a fraction. */
export interface PlotMetadata {
  /** Total CO2 offset (tonnes) represented by the whole certificate. */
  totalCo2OffsetTons: number;
  /** Number of trees represented by the whole certificate. */
  treeCount?: number;
  /** Human-readable project name. */
  projectName?: string;
}

/** Static plot metadata keyed by certificate id. */
export const PLOT_METADATA: Record<string, PlotMetadata> = {
  'CERT-001': { totalCo2OffsetTons: 120, treeCount: 400, projectName: 'Amazon Reforestation' },
  'CERT-002': { totalCo2OffsetTons: 80, treeCount: 250, projectName: 'Kenya Agroforestry' },
  'CERT-003': { totalCo2OffsetTons: 200, treeCount: 600, projectName: 'Mangrove Restoration' },
};

/** Basis points in a whole share. */
export const FULL_SHARE_BPS = 10_000;

/** Aggregated fractional position for one certificate. */
export interface AggregatedFraction {
  certificateId: string;
  projectId: string;
  certificateName?: string;
  /** Sum of all fractions held for this certificate, in basis points. */
  totalFractionBps: number;
  /** Fraction as a decimal (0..1). */
  fraction: number;
  /** Total USD spent on this certificate's fractions. */
  totalCost: number;
  /** Proportional CO2 offset (tonnes) for the held fraction. */
  co2OffsetTons: number;
  /** Proportional tree count for the held fraction, when known. */
  treeCount: number | null;
  /** True when the holder has assembled a full share (>= 10000 bps). */
  isFullShare: boolean;
  /** Number of individual share lots aggregated into this position. */
  lotCount: number;
  /** Earliest acquisition date across the aggregated lots. */
  firstAcquiredAt: string;
}

export interface FractionalPortfolioSummary {
  positions: AggregatedFraction[];
  totalFractionBps: number;
  totalCost: number;
  totalCo2OffsetTons: number;
  totalTreeCount: number;
  /** Certificates for which the holder can redeem the underlying NFT. */
  redeemableCertificateIds: string[];
  /** Number of distinct certificates held. */
  certificateCount: number;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/** Plot metadata for a certificate id (undefined when unknown). */
export function plotMetadataFor(certificateId: string): PlotMetadata | undefined {
  return PLOT_METADATA[certificateId];
}

/**
 * Aggregate fractional share holdings per certificate. Lots for the same
 * certificate are summed; the result is sorted by certificate id for stable
 * rendering.
 */
export function aggregateFractionalShares(
  holdings: FractionalShareHolding[],
): AggregatedFraction[] {
  const byCertificate = new Map<string, FractionalShareHolding[]>();
  for (const holding of holdings) {
    const lots = byCertificate.get(holding.certificateId);
    if (lots) {
      lots.push(holding);
    } else {
      byCertificate.set(holding.certificateId, [holding]);
    }
  }

  const positions: AggregatedFraction[] = [];
  for (const [certificateId, lots] of byCertificate) {
    const totalFractionBps = lots.reduce((sum, lot) => sum + lot.fractionBps, 0);
    const fraction = totalFractionBps / FULL_SHARE_BPS;
    const metadata = plotMetadataFor(certificateId);
    const totalCost = round2(lots.reduce((sum, lot) => sum + lot.purchasePrice, 0));
    const firstAcquiredAt = lots
      .map((lot) => lot.acquiredAt)
      .sort((a, b) => a.localeCompare(b))[0];

    positions.push({
      certificateId,
      projectId: lots[0].projectId,
      certificateName: lots.find((lot) => lot.certificateName)?.certificateName,
      totalFractionBps,
      fraction: round4(fraction),
      totalCost,
      co2OffsetTons: metadata ? round4(metadata.totalCo2OffsetTons * fraction) : 0,
      treeCount: metadata?.treeCount != null ? round4(metadata.treeCount * fraction) : null,
      isFullShare: totalFractionBps >= FULL_SHARE_BPS,
      lotCount: lots.length,
      firstAcquiredAt,
    });
  }

  return positions.sort((a, b) => a.certificateId.localeCompare(b.certificateId));
}

/**
 * Whether the given holdings (or an already-aggregated position) amount to a
 * full share that can be recombined to redeem the underlying NFT certificate.
 */
export function canRecombine(
  input: FractionalShareHolding[] | AggregatedFraction,
): boolean {
  if (Array.isArray(input)) {
    const total = input.reduce((sum, lot) => sum + lot.fractionBps, 0);
    return total >= FULL_SHARE_BPS;
  }
  return input.totalFractionBps >= FULL_SHARE_BPS;
}

/** Build the fractional portfolio summary view-model. */
export function buildFractionalPortfolio(
  holdings: FractionalShareHolding[],
): FractionalPortfolioSummary {
  const positions = aggregateFractionalShares(holdings);
  return {
    positions,
    totalFractionBps: positions.reduce((sum, position) => sum + position.totalFractionBps, 0),
    totalCost: round2(positions.reduce((sum, position) => sum + position.totalCost, 0)),
    totalCo2OffsetTons: round4(
      positions.reduce((sum, position) => sum + position.co2OffsetTons, 0),
    ),
    totalTreeCount: round4(
      positions.reduce((sum, position) => sum + (position.treeCount ?? 0), 0),
    ),
    redeemableCertificateIds: positions
      .filter((position) => position.isFullShare)
      .map((position) => position.certificateId),
    certificateCount: positions.length,
  };
}

/**
 * Buyer portfolio view-model (issue #1385).
 *
 * `useCreditPortfolio` reads Stellar balances, which carry the project, vintage
 * quantity and a price — but not the *cost*, *retirement date*, or *co-benefits*
 * a buyer sees in their portfolio. This module is the single place that enriches
 * a raw `CreditHolding` into the buyer-facing shape so the dashboard and any
 * other consumer render identical data.
 */

export interface ProjectMetadata {
  /** Human-readable co-benefits (biodiversity, soil health, …). */
  coBenefits: string[];
}

/**
 * Static project metadata. In production this would be sourced from the
 * project registry; kept local here so the portfolio renders without an
 * additional round-trip and can be overridden by metadata carried on the
 * holding itself.
 */
export const PROJECT_METADATA: Record<string, ProjectMetadata> = {
  'PROJ-001': { coBenefits: ['biodiversity', 'community employment'] },
  'PROJ-002': { coBenefits: ['renewable energy', 'grid stability'] },
  'PROJ-003': { coBenefits: ['renewable energy', 'air quality'] },
  'PROJ-004': { coBenefits: ['biodiversity', 'coastal protection', 'soil health'] },
  'PROJ-005': { coBenefits: ['soil health', 'water efficiency'] },
};

/**
 * The buyer-facing holding shape lives with the other credit types so the hook,
 * the view and the API all agree on it; re-exported here for convenience.
 */
export type { OwnedCredit } from '@/lib/types/credits';

export interface OwnedCreditsSummary {
  credits: OwnedCredit[];
  totalCredits: number;
  totalCost: number;
  activeCredits: number;
  retiredCredits: number;
}

/** Co-benefits for a project id (empty when the project is unknown). */
export function coBenefitsFor(projectId: string): string[] {
  return PROJECT_METADATA[projectId]?.coBenefits ?? [];
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Enrich a single holding. Fields already present on the holding win over the
 * registry defaults so a contract-provided value is never overwritten.
 */
export function enrichHolding(holding: CreditHolding): OwnedCredit {
  const purchaseCost =
    typeof holding.purchaseCost === 'number'
      ? holding.purchaseCost
      : round2(holding.quantity * holding.pricePerTon);

  return {
    ...holding,
    purchaseCost,
    retirementDate: holding.retirementDate ?? null,
    coBenefits: holding.coBenefits ?? coBenefitsFor(holding.projectId),
  };
}

/** Build the full buyer portfolio view (list + totals). */
export function buildOwnedCreditsView(holdings: CreditHolding[]): OwnedCreditsSummary {
  const credits = holdings.map(enrichHolding);
  return {
    credits,
    totalCredits: round2(credits.reduce((sum, credit) => sum + credit.quantity, 0)),
    totalCost: round2(credits.reduce((sum, credit) => sum + credit.purchaseCost, 0)),
    activeCredits: credits.filter((credit) => credit.status === 'active').length,
    retiredCredits: credits.filter((credit) => credit.status === 'retired').length,
  };
}

/** Distinct co-benefits across a portfolio, sorted for stable rendering. */
export function portfolioCoBenefits(summary: OwnedCreditsSummary): string[] {
  return Array.from(new Set(summary.credits.flatMap((credit) => credit.coBenefits))).sort();
}

/**
 * Portfolio rows for the buyer dashboard, sorted by retirement date (retired
 * credits first, most recent first), then by project id for stable ordering.
 */
export function portfolioRows(summary: OwnedCreditsSummary): OwnedCredit[] {
  return [...summary.credits].sort((a, b) => {
    if (a.retirementDate && b.retirementDate) {
      const diff = b.retirementDate.localeCompare(a.retirementDate);
      if (diff !== 0) return diff;
    } else if (a.retirementDate) {
      return -1;
    } else if (b.retirementDate) {
      return 1;
    }
    return a.projectId.localeCompare(b.projectId);
  });
}
