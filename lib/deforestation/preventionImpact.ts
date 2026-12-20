/**
 * Deforestation prevention impact per sponsored grove — Issue #1700
 *
 * Quantifies how much existing forest a reforestation project's protection
 * buffer zone shields from deforestation, and how much forest loss that
 * protection is estimated to avoid compared with an unprotected counterfactual.
 *
 * Methodology (peer-reviewed sources, see `PREVENTION_METHODOLOGY_REFERENCES`):
 *
 *  1. Protected forest area — the buffer zone area multiplied by the share of
 *     it under tree cover at designation, following the forest definition and
 *     baseline maps of Hansen et al. (2013).
 *  2. Counterfactual loss rate — the annual deforestation rate observed in
 *     comparable unprotected land around the project (matched controls), as in
 *     Andam et al. (2008) and Joppa & Pfaff (2011). Rates are compound
 *     (continuous) rates, standardised per Puyravaud (2003):
 *     r = (1 / (t2 − t1)) · ln(A1 / A2).
 *  3. Protection effectiveness — the share of counterfactual loss that
 *     protection prevents (1 − protected loss rate / control loss rate),
 *     the avoided-deforestation estimator of Andam et al. (2008).
 *
 *  Forest remaining after t years:
 *    without protection  F(t) = F0 · e^(−r·t)
 *    with protection     F(t) = F0 · e^(−r·(1 − e)·t)
 *  Avoided deforestation is the difference between the two.
 */

import type { BufferForestBaseline, ProjectBufferZone } from '@/lib/types/adminProject';

export interface MethodologyReference {
  citation: string;
  doi: string;
  usedFor: string;
}

export const PREVENTION_METHODOLOGY_REFERENCES: readonly MethodologyReference[] = [
  {
    citation:
      'Andam, K.S., Ferraro, P.J., Pfaff, A., Sanchez-Azofeifa, G.A. & Robalino, J.A. (2008). Measuring the effectiveness of protected area networks in reducing deforestation. PNAS 105(42), 16089–16094.',
    doi: '10.1073/pnas.0800437105',
    usedFor: 'Avoided-deforestation estimator against matched unprotected controls',
  },
  {
    citation:
      'Joppa, L.N. & Pfaff, A. (2011). Global protected area impacts. Proceedings of the Royal Society B 278(1712), 1633–1638.',
    doi: '10.1098/rspb.2010.1713',
    usedFor: 'Protection effectiveness relative to comparable unprotected land',
  },
  {
    citation:
      'Hansen, M.C. et al. (2013). High-resolution global maps of 21st-century forest cover change. Science 342(6160), 850–853.',
    doi: '10.1126/science.1244693',
    usedFor: 'Baseline forest cover and regional forest loss rates',
  },
  {
    citation:
      'Puyravaud, J.-P. (2003). Standardizing the calculation of the annual rate of deforestation. Forest Ecology and Management 177(1–3), 593–596.',
    doi: '10.1016/S0378-1127(02)00335-3',
    usedFor: 'Compound annual deforestation rate',
  },
];

export interface DeforestationPreventionImpact {
  /** Total buffer zone area, hectares. */
  bufferAreaHectares: number;
  /** Existing forest inside the buffer that is protected, hectares. */
  protectedForestHectares: number;
  /** Whether a forest cover / loss baseline has been assessed for this zone. */
  hasBaseline: boolean;
  /** Avoided forest loss in the current year, hectares per year. */
  avoidedLossHectaresPerYear: number;
  /** Cumulative avoided forest loss since protection began, hectares. */
  cumulativeAvoidedLossHectares: number;
  /** Whole and fractional years since protection began. */
  yearsProtected: number;
  baseline?: BufferForestBaseline;
}

const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;

const clampPercent = (value: number) =>
  Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Forest remaining after `years` at compound annual loss rate `ratePercent`. */
function forestRemaining(initialHa: number, ratePercent: number, years: number): number {
  return initialHa * Math.exp(-(ratePercent / 100) * years);
}

/**
 * Compute the deforestation prevention impact of a project's buffer zone.
 * Without an assessed baseline only the buffer area is reported; no avoided
 * loss is claimed.
 */
export function calculateDeforestationPreventionImpact(
  bufferZone: ProjectBufferZone,
  now: Date = new Date()
): DeforestationPreventionImpact {
  const bufferAreaHectares =
    Number.isFinite(bufferZone.areaHectares) && bufferZone.areaHectares > 0
      ? bufferZone.areaHectares
      : 0;
  const baseline = bufferZone.forestBaseline;

  if (!baseline) {
    return {
      bufferAreaHectares,
      protectedForestHectares: 0,
      hasBaseline: false,
      avoidedLossHectaresPerYear: 0,
      cumulativeAvoidedLossHectares: 0,
      yearsProtected: 0,
    };
  }

  const cover = clampPercent(baseline.forestCoverPercent);
  const rate = clampPercent(baseline.baselineAnnualLossPercent);
  const effectiveness = clampPercent(baseline.protectionEffectivenessPercent);
  const protectedRate = rate * (1 - effectiveness / 100);

  const protectedForestHectares = (bufferAreaHectares * cover) / 100;

  const since = new Date(baseline.protectedSince).getTime();
  const yearsProtected = Number.isFinite(since)
    ? Math.max(0, (now.getTime() - since) / MS_PER_YEAR)
    : 0;

  const withProtection = forestRemaining(protectedForestHectares, protectedRate, yearsProtected);
  const withoutProtection = forestRemaining(protectedForestHectares, rate, yearsProtected);

  // Instantaneous avoided loss this year: counterfactual loss − loss under protection.
  const avoidedLossHectaresPerYear =
    (withProtection * rate) / 100 - (withProtection * protectedRate) / 100;

  return {
    bufferAreaHectares,
    protectedForestHectares: round2(protectedForestHectares),
    hasBaseline: true,
    avoidedLossHectaresPerYear: round2(avoidedLossHectaresPerYear),
    cumulativeAvoidedLossHectares: round2(withProtection - withoutProtection),
    yearsProtected: round2(yearsProtected),
    baseline,
  };
}
