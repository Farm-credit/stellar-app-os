/**
 * Premium quoting and underwriting limits — Issue #2014
 *
 * Rates match `contracts/carbon-insurance/src/lib.rs`: the sponsor pays a 5%
 * premium and the pool reserves an 80% guaranteed payout at bind time. The
 * plot risk rating only limits how much coverage an underwriter will accept;
 * it never changes the on-chain premium or guarantee.
 */

import type { InsurancePlot, PlotRiskRating, PremiumQuote } from './types';

export const PREMIUM_BPS = 500;
export const GUARANTEED_PAYOUT_BPS = 8_000;
export const BPS_DENOM = 10_000;
export const POLICY_TERM_DAYS = 365;
export const QUOTE_TTL_MINUTES = 15;
export const MIN_COVERAGE_USD = 1_000;
export const MAX_COVERAGE_USD = 10_000_000;

/** Share of the plot's insurable value the underwriter will cover. */
export const RISK_COVERAGE_MULTIPLIER_BPS: Record<PlotRiskRating, number> = {
  Low: 9_000,
  Medium: 7_500,
  High: 6_000,
};

export function roundUsd(value: number): number {
  return Math.round(value * 100) / 100;
}

export function maxCoverageForPlot(plot: InsurancePlot): number {
  return roundUsd(
    (plot.insurableValueUsd * RISK_COVERAGE_MULTIPLIER_BPS[plot.riskRating]) / BPS_DENOM
  );
}

/** Returns a human-readable error, or `null` when the amount is acceptable. */
export function validateCoverageAmount(
  plot: InsurancePlot,
  coverageAmountUsd: number
): string | null {
  if (!Number.isFinite(coverageAmountUsd) || coverageAmountUsd <= 0) {
    return 'Coverage amount must be greater than zero.';
  }
  if (coverageAmountUsd < MIN_COVERAGE_USD) {
    return `Coverage must be at least $${MIN_COVERAGE_USD.toLocaleString()}.`;
  }
  const maximum = maxCoverageForPlot(plot);
  if (coverageAmountUsd > maximum) {
    return `Coverage cannot exceed $${maximum.toLocaleString()} for this ${plot.riskRating.toLowerCase()}-risk plot.`;
  }
  return null;
}

export interface QuoteOptions {
  /** Unreserved pool funds available for new guarantees. */
  availableReserveUsd?: number;
  now?: Date;
}

export function quotePremium(
  plot: InsurancePlot,
  coverageAmountUsd: number,
  options: QuoteOptions = {}
): PremiumQuote {
  const error = validateCoverageAmount(plot, coverageAmountUsd);
  if (error) throw new Error(error);

  const now = options.now ?? new Date();
  const availableReserveUsd = roundUsd(Math.max(0, options.availableReserveUsd ?? 0));
  const premiumAmountUsd = roundUsd((coverageAmountUsd * PREMIUM_BPS) / BPS_DENOM);
  const guaranteedPayoutUsd = roundUsd((coverageAmountUsd * GUARANTEED_PAYOUT_BPS) / BPS_DENOM);
  const reserveRequiredUsd = guaranteedPayoutUsd;
  const maxCoverageUsd = maxCoverageForPlot(plot);

  return {
    plotId: plot.id,
    plotName: plot.name,
    coverageAmountUsd: roundUsd(coverageAmountUsd),
    premiumBps: PREMIUM_BPS,
    premiumAmountUsd,
    guaranteedPayoutBps: GUARANTEED_PAYOUT_BPS,
    guaranteedPayoutUsd,
    reserveRequiredUsd,
    maxCoverageUsd,
    availableReserveUsd,
    canBind: reserveRequiredUsd <= availableReserveUsd,
    termDays: POLICY_TERM_DAYS,
    quotedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + QUOTE_TTL_MINUTES * 60_000).toISOString(),
  };
}
