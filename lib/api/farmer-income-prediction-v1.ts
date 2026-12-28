import { z } from 'zod';
import { getHistoricalCarbonData } from '@/lib/api/historical-carbon-data';

/**
 * Sequestration yield (tCO2e per hectare per year) by practice type.
 * Conservative mid-range figures used for v1 estimates.
 */
export const YIELD_PER_HECTARE: Record<string, number> = {
  reforestation: 8.5,
  afforestation: 7.5,
  agroforestry: 4.2,
  soil_carbon: 2.1,
  regenerative_agriculture: 1.8,
  biochar: 3.0,
  mangrove_restoration: 9.0,
};

export const PRACTICE_TYPES = Object.keys(YIELD_PER_HECTARE);

/** Confidence band half-width (in standard deviations) for low/high estimates. */
export const CONFIDENCE_Z = 1.28; // ~80% confidence interval

export const DEFAULT_PROJECT_DURATION_YEARS = 10;

const durationYearsSchema = z
  .number({ invalid_type_error: 'projectDurationYears must be a number' })
  .finite('projectDurationYears must be finite')
  .positive('projectDurationYears must be greater than 0')
  .max(50, 'projectDurationYears must be 50 or less')
  .optional();

function canonicalPracticeType(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

export const incomePredictionSchema = z.object({
  landSizeHectares: z
    .number({ invalid_type_error: 'landSizeHectares must be a number' })
    .finite('landSizeHectares must be finite')
    .positive('landSizeHectares must be greater than 0'),
  location: z
    .string({ invalid_type_error: 'location must be a string' })
    .trim()
    .min(1, 'location is required'),
  practiceType: z
    .string({ invalid_type_error: 'practiceType must be a string' })
    .trim()
    .min(1, 'practiceType is required')
    .transform(canonicalPracticeType)
    .refine((value) => PRACTICE_TYPES.includes(value), {
      message: `practiceType must be one of: ${PRACTICE_TYPES.join(', ')}`,
    }),
  projectDurationYears: durationYearsSchema,
  durationYears: durationYearsSchema,
});

export type IncomePredictionInput = z.infer<typeof incomePredictionSchema>;

export interface PriceBasis {
  source: string;
  sampleSize: number;
  averagePrice: number;
  minPrice: number;
  maxPrice: number;
  volatility: number;
  currency: string;
  unit: string;
}

export interface IncomeEstimate {
  low: number;
  expected: number;
  high: number;
}

export interface IncomePredictionResult {
  prediction: {
    annualIncome: IncomeEstimate;
    totalIncome: IncomeEstimate;
    projectDurationYears: number;
    annualYieldTonnes: number;
    currency: string;
  };
  priceBasis: PriceBasis;
  assumptions: string[];
}

export interface IncomePredictionMetadata {
  version: 'v1';
  inputs: {
    required: string[];
    optional: string[];
  };
  practiceTypes: string[];
  yieldPerHectare: Record<string, number>;
  defaultProjectDurationYears: number;
  example: {
    landSizeHectares: number;
    location: string;
    practiceType: string;
    projectDurationYears: number;
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Derives the price basis from the same historical carbon price catalog used by
 * the public historical data API, covering the trailing 24 months.
 */
export function computePriceBasis(now: Date = new Date()): PriceBasis {
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const from = new Date(to.getTime() - 730 * 86_400_000);
  const history = getHistoricalCarbonData(
    {
      from: from.toISOString().slice(0, 10),
      to: to.toISOString().slice(0, 10),
      interval: 'month',
    },
    now
  );

  const prices = history.priceHistory
    .map((point) => point.averagePricePerTon)
    .filter(
      (price): price is number => typeof price === 'number' && Number.isFinite(price) && price > 0
    );

  if (prices.length === 0) {
    throw new Error('No historical carbon price data available');
  }

  const averagePrice = prices.reduce((sum, price) => sum + price, 0) / prices.length;
  const variance =
    prices.reduce((sum, price) => sum + (price - averagePrice) ** 2, 0) / prices.length;
  const volatility = Math.sqrt(variance);

  return {
    source: 'historicalCarbonDataService',
    sampleSize: prices.length,
    averagePrice: round2(averagePrice),
    minPrice: round2(Math.min(...prices)),
    maxPrice: round2(Math.max(...prices)),
    volatility: round2(volatility),
    currency: 'USD',
    unit: 'per tCO2e',
  };
}

export function predictIncomePrediction(
  input: IncomePredictionInput,
  now: Date = new Date()
): IncomePredictionResult {
  const priceBasis = computePriceBasis(now);
  const duration =
    input.projectDurationYears ?? input.durationYears ?? DEFAULT_PROJECT_DURATION_YEARS;
  const yieldPerHectare = YIELD_PER_HECTARE[input.practiceType];
  const annualYieldTonnes = input.landSizeHectares * yieldPerHectare;

  const expectedAnnual = annualYieldTonnes * priceBasis.averagePrice;
  // Uncertainty combines price volatility and a 15% yield estimation margin.
  const priceSpread = priceBasis.volatility * CONFIDENCE_Z;
  const yieldMargin = yieldPerHectare * 0.15 * CONFIDENCE_Z;
  const annualSpread =
    annualYieldTonnes * priceSpread +
    input.landSizeHectares * yieldMargin * priceBasis.averagePrice;

  const annualIncome: IncomeEstimate = {
    low: round2(Math.max(0, expectedAnnual - annualSpread)),
    expected: round2(expectedAnnual),
    high: round2(expectedAnnual + annualSpread),
  };

  const totalIncome: IncomeEstimate = {
    low: round2(annualIncome.low * duration),
    expected: round2(annualIncome.expected * duration),
    high: round2(annualIncome.high * duration),
  };

  const assumptions = [
    `Yield of ${yieldPerHectare} tCO2e per hectare per year assumed for practice type "${input.practiceType}".`,
    `Price basis derived from ${priceBasis.sampleSize} historical carbon price observations (average ${priceBasis.averagePrice} ${priceBasis.currency}/${priceBasis.unit}, volatility ${priceBasis.volatility}).`,
    `Confidence band uses a ${CONFIDENCE_Z}σ price spread plus a 15% yield estimation margin.`,
    `Project duration assumed to be ${duration} year(s).`,
    `Location "${input.location}" is recorded for reference; v1 does not apply regional price adjustments.`,
  ];

  return {
    prediction: {
      annualIncome,
      totalIncome,
      projectDurationYears: duration,
      annualYieldTonnes: round2(annualYieldTonnes),
      currency: priceBasis.currency,
    },
    priceBasis,
    assumptions,
  };
}

export function getIncomePredictionMetadata(): IncomePredictionMetadata {
  return {
    version: 'v1',
    inputs: {
      required: ['landSizeHectares', 'location', 'practiceType'],
      optional: ['projectDurationYears'],
    },
    practiceTypes: PRACTICE_TYPES,
    yieldPerHectare: YIELD_PER_HECTARE,
    defaultProjectDurationYears: DEFAULT_PROJECT_DURATION_YEARS,
    example: {
      landSizeHectares: 12.5,
      location: 'Nakuru, Kenya',
      practiceType: 'agroforestry',
      projectDurationYears: 10,
    },
  };
}
