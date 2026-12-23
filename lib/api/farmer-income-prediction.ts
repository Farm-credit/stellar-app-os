import { z } from 'zod';

/**
 * Farmer income prediction domain logic (v1).
 *
 * Predicts potential farmer income from a carbon project based on:
 *  - land size (hectares)
 *  - location (region / country)
 *  - practice type (e.g. agroforestry, cover cropping)
 *  - historical carbon prices
 */

// ---------------------------------------------------------------------------
// Zod schemas
// ---------------------------------------------------------------------------

export const landSizeHectaresSchema = z
  .number()
  .finite()
  .min(0, 'Land size must be zero or greater')
  .max(1_000_000, 'Land size is unrealistically large');

export const locationSchema = z
  .string()
  .trim()
  .min(2, 'Location must be at least 2 characters')
  .max(120, 'Location must be at most 120 characters');

export const practiceTypeSchema = z
  .string()
  .trim()
  .min(2, 'Practice type must be at least 2 characters')
  .max(80, 'Practice type must be at most 80 characters');

export const durationYearsSchema = z
  .number()
  .finite()
  .int('Duration must be a whole number of years')
  .min(1, 'Duration must be at least 1 year')
  .max(100, 'Duration must be at most 100 years');

export const farmerIncomePredictionRequestSchema = z.object({
  landSizeHectares: landSizeHectaresSchema,
  location: locationSchema,
  practiceType: practiceTypeSchema,
  durationYears: durationYearsSchema.optional(),
});

export type FarmerIncomePredictionRequest = z.infer<
  typeof farmerIncomePredictionRequestSchema
>;

// ---------------------------------------------------------------------------
// Practice-type yield assumptions
// ---------------------------------------------------------------------------

export interface PracticeTypeAssumption {
  /** Canonical key for the practice type. */
  key: string;
  /** Human-readable label. */
  label: string;
  /** Carbon sequestration yield in tonnes CO2e per hectare per year (expected). */
  tonnesCo2ePerHectarePerYear: number;
  /** Multiplier applied to the expected yield for the low projection. */
  lowMultiplier: number;
  /** Multiplier applied to the expected yield for the high projection. */
  highMultiplier: number;
  /** Relative confidence in the yield assumption (0-1). */
  confidence: number;
}

export const PRACTICE_TYPE_ASSUMPTIONS: Record<string, PracticeTypeAssumption> = {
  agroforestry: {
    key: 'agroforestry',
    label: 'Agroforestry',
    tonnesCo2ePerHectarePerYear: 4.5,
    lowMultiplier: 0.6,
    highMultiplier: 1.4,
    confidence: 0.8,
  },
  'cover-cropping': {
    key: 'cover-cropping',
    label: 'Cover Cropping',
    tonnesCo2ePerHectarePerYear: 1.2,
    lowMultiplier: 0.5,
    highMultiplier: 1.5,
    confidence: 0.7,
  },
  'no-till': {
    key: 'no-till',
    label: 'No-Till Farming',
    tonnesCo2ePerHectarePerYear: 1.5,
    lowMultiplier: 0.55,
    highMultiplier: 1.45,
    confidence: 0.75,
  },
  reforestation: {
    key: 'reforestation',
    label: 'Reforestation',
    tonnesCo2ePerHectarePerYear: 8.0,
    lowMultiplier: 0.55,
    highMultiplier: 1.5,
    confidence: 0.85,
  },
  'silvopasture': {
    key: 'silvopasture',
    label: 'Silvopasture',
    tonnesCo2ePerHectarePerYear: 3.5,
    lowMultiplier: 0.6,
    highMultiplier: 1.4,
    confidence: 0.75,
  },
  'biochar': {
    key: 'biochar',
    label: 'Biochar Application',
    tonnesCo2ePerHectarePerYear: 2.5,
    lowMultiplier: 0.5,
    highMultiplier: 1.5,
    confidence: 0.65,
  },
};

/** Fallback assumption used when the practice type is unknown. */
export const DEFAULT_PRACTICE_ASSUMPTION: PracticeTypeAssumption = {
  key: 'unknown',
  label: 'Unknown Practice',
  tonnesCo2ePerHectarePerYear: 1.0,
  lowMultiplier: 0.4,
  highMultiplier: 1.6,
  confidence: 0.3,
};

// ---------------------------------------------------------------------------
// Location adjustments
// ---------------------------------------------------------------------------

export interface LocationAdjustment {
  /** Multiplier applied to carbon yield based on regional factors. */
  yieldMultiplier: number;
  /** Multiplier applied to price based on regional market maturity. */
  priceMultiplier: number;
}

const LOCATION_ADJUSTMENTS: Record<string, LocationAdjustment> = {
  'north-america': { yieldMultiplier: 1.0, priceMultiplier: 1.1 },
  'south-america': { yieldMultiplier: 1.15, priceMultiplier: 0.9 },
  'europe': { yieldMultiplier: 0.95, priceMultiplier: 1.2 },
  'africa': { yieldMultiplier: 1.1, priceMultiplier: 0.85 },
  'asia': { yieldMultiplier: 1.05, priceMultiplier: 0.95 },
  'oceania': { yieldMultiplier: 0.9, priceMultiplier: 1.05 },
};

const DEFAULT_LOCATION_ADJUSTMENT: LocationAdjustment = {
  yieldMultiplier: 1.0,
  priceMultiplier: 1.0,
};

function normalizeKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');
}

function getLocationAdjustment(location: string): LocationAdjustment {
  const key = normalizeKey(location);
  if (LOCATION_ADJUSTMENTS[key]) {
    return LOCATION_ADJUSTMENTS[key];
  }
  // Try partial match against known regions.
  for (const [region, adjustment] of Object.entries(LOCATION_ADJUSTMENTS)) {
    if (key.includes(region) || region.includes(key)) {
      return adjustment;
    }
  }
  return DEFAULT_LOCATION_ADJUSTMENT;
}

function getPracticeAssumption(practiceType: string): PracticeTypeAssumption {
  const key = normalizeKey(practiceType);
  if (PRACTICE_TYPE_ASSUMPTIONS[key]) {
    return PRACTICE_TYPE_ASSUMPTIONS[key];
  }
  for (const [practiceKey, assumption] of Object.entries(
    PRACTICE_TYPE_ASSUMPTIONS,
  )) {
    if (key.includes(practiceKey) || practiceKey.includes(key)) {
      return assumption;
    }
  }
  return DEFAULT_PRACTICE_ASSUMPTION;
}

// ---------------------------------------------------------------------------
// Historical price statistics
// ---------------------------------------------------------------------------

export interface HistoricalPriceStats {
  /** Number of price observations used. */
  sampleSize: number;
  /** Mean price per tonne CO2e. */
  mean: number;
  /** Minimum observed price. */
  min: number;
  /** Maximum observed price. */
  max: number;
  /** Standard deviation of observed prices. */
  standardDeviation: number;
}

/**
 * Computes summary statistics from a list of historical carbon prices
 * (currency per tonne CO2e). Returns null when no valid prices are provided.
 */
export function computeHistoricalPriceStats(
  prices: number[],
): HistoricalPriceStats | null {
  const valid = prices.filter((p) => Number.isFinite(p) && p >= 0);
  if (valid.length === 0) {
    return null;
  }
  const mean = valid.reduce((sum, p) => sum + p, 0) / valid.length;
  const variance =
    valid.reduce((sum, p) => sum + (p - mean) ** 2, 0) / valid.length;
  return {
    sampleSize: valid.length,
    mean,
    min: Math.min(...valid),
    max: Math.max(...valid),
    standardDeviation: Math.sqrt(variance),
  };
}

// ---------------------------------------------------------------------------
// Response types
// ---------------------------------------------------------------------------

export interface IncomeProjection {
  /** Low-end income estimate (currency units). */
  low: number;
  /** Expected income estimate (currency units). */
  expected: number;
  /** High-end income estimate (currency units). */
  high: number;
}

export interface ConfidenceInterval {
  /** Lower bound of the confidence interval. */
  lower: number;
  /** Upper bound of the confidence interval. */
  upper: number;
  /** Confidence level expressed as a fraction (e.g. 0.9 for 90%). */
  level: number;
}

export interface PredictionAssumptions {
  practiceType: string;
  practiceLabel: string;
  location: string;
  landSizeHectares: number;
  durationYears: number;
  tonnesCo2ePerHectarePerYear: number;
  pricePerTonne: number;
  locationYieldMultiplier: number;
  locationPriceMultiplier: number;
  priceSampleSize: number;
  confidence: number;
}

export interface FarmerIncomePredictionResponse {
  /** Annual income projection (currency units per year). */
  annualIncome: IncomeProjection;
  /** Total income projection over the duration (currency units). */
  totalIncome: IncomeProjection;
  /** Confidence interval around the expected total income. */
  confidenceInterval: ConfidenceInterval;
  /** Assumptions used to produce the prediction. */
  assumptions: PredictionAssumptions;
  /** Whether the practice type was recognized. */
  knownPracticeType: boolean;
  /** Whether the location was recognized. */
  knownLocation: boolean;
}

// ---------------------------------------------------------------------------
// Core prediction function
// ---------------------------------------------------------------------------

export interface PredictFarmerIncomeInput {
  landSizeHectares: number;
  location: string;
  practiceType: string;
  historicalPrices: number[];
  durationYears?: number;
}

const DEFAULT_DURATION_YEARS = 10;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Pure function that predicts potential farmer income from a carbon project.
 *
 * Combines land size, location, practice type, and historical carbon prices
 * into low/expected/high income projections with assumptions and a confidence
 * interval.
 */
export function predictFarmerIncome(
  input: PredictFarmerIncomeInput,
): FarmerIncomePredictionResponse {
  const landSizeHectares = Number.isFinite(input.landSizeHectares)
    ? Math.max(0, input.landSizeHectares)
    : 0;
  const durationYears =
    input.durationYears && Number.isFinite(input.durationYears)
      ? Math.max(1, Math.floor(input.durationYears))
      : DEFAULT_DURATION_YEARS;

  const practiceKey = normalizeKey(input.practiceType);
  const knownPracticeType = Boolean(PRACTICE_TYPE_ASSUMPTIONS[practiceKey]);
  const practice = getPracticeAssumption(input.practiceType);

  const locationKey = normalizeKey(input.location);
  const knownLocation = Boolean(LOCATION_ADJUSTMENTS[locationKey]);
  const locationAdjustment = getLocationAdjustment(input.location);

  const priceStats = computeHistoricalPriceStats(input.historicalPrices);
  const pricePerTonne = priceStats ? priceStats.mean : 0;
  const priceSampleSize = priceStats ? priceStats.sampleSize : 0;

  const effectiveYield =
    practice.tonnesCo2ePerHectarePerYear * locationAdjustment.yieldMultiplier;
  const effectivePrice = pricePerTonne * locationAdjustment.priceMultiplier;

  const expectedAnnual = landSizeHectares * effectiveYield * effectivePrice;
  const lowAnnual = expectedAnnual * practice.lowMultiplier;
  const highAnnual = expectedAnnual * practice.highMultiplier;

  const annualIncome: IncomeProjection = {
    low: round2(lowAnnual),
    expected: round2(expectedAnnual),
    high: round2(highAnnual),
  };

  const totalIncome: IncomeProjection = {
    low: round2(lowAnnual * durationYears),
    expected: round2(expectedAnnual * durationYears),
    high: round2(highAnnual * durationYears),
  };

  // Confidence combines practice confidence, price sample size, and price
  // volatility. More samples and lower volatility increase confidence.
  const sampleFactor =
    priceSampleSize === 0 ? 0 : Math.min(1, priceSampleSize / 12);
  const volatilityFactor =
    priceStats && priceStats.mean > 0
      ? Math.max(0, 1 - priceStats.standardDeviation / priceStats.mean)
      : 0;
  const confidence = Math.max(
    0,
    Math.min(
      1,
      practice.confidence * 0.5 + sampleFactor * 0.25 + volatilityFactor * 0.25,
    ),
  );

  // Confidence interval width scales with the spread between low and high
  // projections and the overall confidence level.
  const spread = (totalIncome.high - totalIncome.low) / 2;
  const intervalWidth = spread * (1 - confidence * 0.5);
  const confidenceInterval: ConfidenceInterval = {
    lower: round2(Math.max(0, totalIncome.expected - intervalWidth)),
    upper: round2(totalIncome.expected + intervalWidth),
    level: round2(confidence),
  };

  const assumptions: PredictionAssumptions = {
    practiceType: practice.key,
    practiceLabel: practice.label,
    location: input.location,
    landSizeHectares,
    durationYears,
    tonnesCo2ePerHectarePerYear: round2(effectiveYield),
    pricePerTonne: round2(effectivePrice),
    locationYieldMultiplier: locationAdjustment.yieldMultiplier,
    locationPriceMultiplier: locationAdjustment.priceMultiplier,
    priceSampleSize,
    confidence: round2(confidence),
  };

  return {
    annualIncome,
    totalIncome,
    confidenceInterval,
    assumptions,
    knownPracticeType,
    knownLocation,
  };
}