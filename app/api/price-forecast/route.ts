/**
 * /api/price-forecast — Issue #1313 / #1359
 *
 * Two capabilities are exposed on this route:
 *
 * 1. Forward price curve for a carbon-credit series over the next 3–12 months
 *    (Issue #1313). Triggered when the body carries `currentPrice`.
 *
 * 2. Farmer income prediction (v1, Issue #1359). Triggered when the body
 *    carries `landSizeHectares`. Predicts potential farmer income from a
 *    carbon project based on land size, location/region, practice type and
 *    historical carbon prices.
 *
 * POST /api/price-forecast
 *   → 200 { forecast, backtest? }            (price forecast mode)
 *   → 200 { prediction, priceBasis, assumptions } (income prediction mode)
 *   → 400 { error, details: string[] }
 *
 * GET /api/price-forecast
 *   → 200 { model, horizons, inputs, example, incomePrediction } — self-describing
 *     metadata so integrators can build requests without out-of-band docs.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  FORECAST_MODEL_VERSION,
  MODEL,
  backtestPriceForecast,
  forecastCarbonCreditPrice,
  validatePriceForecastInput,
} from '@/lib/services/price-forecasting';
import type { PriceForecastInput } from '@/lib/types/price-forecast';
import { getHistoricalCarbonPrices } from '@/lib/services/historicalCarbonDataService';

export const runtime = 'nodejs';

const SUPPORTED_HORIZONS = [3, 6, 9, 12];

const EXAMPLE_INPUT: PriceForecastInput = {
  currentPrice: 42.5,
  supplyGrowthPercent: 4,
  demandGrowthPercent: 9,
  policyMomentum: 0.35,
  seasonalIndex: 0.1,
  horizonMonths: 6,
};

/* -------------------------------------------------------------------------- */
/* Farmer income prediction (v1) — Issue #1359                                */
/* -------------------------------------------------------------------------- */

/**
 * Sequestration yield (tCO2e per hectare per year) by practice type.
 * Conservative mid-range figures used for v1 estimates.
 */
const YIELD_PER_HECTARE: Record<string, number> = {
  reforestation: 8.5,
  afforestation: 7.5,
  agroforestry: 4.2,
  soil_carbon: 2.1,
  regenerative_agriculture: 1.8,
  biochar: 3.0,
  mangrove_restoration: 9.0,
};

const PRACTICE_TYPES = Object.keys(YIELD_PER_HECTARE);

/** Confidence band half-width (in standard deviations) for low/high estimates. */
const CONFIDENCE_Z = 1.28; // ~80% confidence interval

const DEFAULT_PROJECT_DURATION_YEARS = 10;

const incomePredictionSchema = z.object({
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
    .refine((value) => PRACTICE_TYPES.includes(value), {
      message: `practiceType must be one of: ${PRACTICE_TYPES.join(', ')}`,
    }),
  projectDurationYears: z
    .number({ invalid_type_error: 'projectDurationYears must be a number' })
    .finite('projectDurationYears must be finite')
    .positive('projectDurationYears must be greater than 0')
    .max(50, 'projectDurationYears must be 50 or less')
    .optional(),
});

type IncomePredictionInput = z.infer<typeof incomePredictionSchema>;

interface PriceBasis {
  source: string;
  sampleSize: number;
  averagePrice: number;
  minPrice: number;
  maxPrice: number;
  volatility: number;
  currency: string;
  unit: string;
}

interface IncomeEstimate {
  low: number;
  expected: number;
  high: number;
}

interface IncomePredictionResult {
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

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function computePriceBasis(): PriceBasis {
  const history = getHistoricalCarbonPrices();
  const prices = history
    .map((point) => point.price)
    .filter((price): price is number => typeof price === 'number' && Number.isFinite(price));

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

function predictFarmerIncome(input: IncomePredictionInput): IncomePredictionResult {
  const priceBasis = computePriceBasis();
  const duration = input.projectDurationYears ?? DEFAULT_PROJECT_DURATION_YEARS;
  const yieldPerHectare = YIELD_PER_HECTARE[input.practiceType];
  const annualYieldTonnes = input.landSizeHectares * yieldPerHectare;

  const expectedAnnual = annualYieldTonnes * priceBasis.averagePrice;
  // Uncertainty combines price volatility and a 15% yield estimation margin.
  const priceSpread = priceBasis.volatility * CONFIDENCE_Z;
  const yieldMargin = yieldPerHectare * 0.15 * CONFIDENCE_Z;
  const annualSpread = annualYieldTonnes * priceSpread + input.landSizeHectares * yieldMargin * priceBasis.averagePrice;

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

export function GET(): NextResponse {
  return NextResponse.json({
    model: { version: FORECAST_MODEL_VERSION, coefficients: MODEL },
    horizons: SUPPORTED_HORIZONS,
    inputs: {
      required: ['currentPrice', 'supplyGrowthPercent', 'demandGrowthPercent'],
      optional: [
        'policyMomentum',
        'seasonalIndex',
        'horizonMonths',
        'recentMonthlyPrices',
        'equilibriumPrice',
      ],
      notes:
        'recentMonthlyPrices calibrates volatility; equilibriumPrice anchors long-run mean reversion.',
    },
    example: EXAMPLE_INPUT,
    incomePrediction: {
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
    },
  });
}

export async function POST(request: Request): Promise<NextResponse> {
  let body: Record<string, unknown> | null = null;

  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json(
      { error: 'Invalid request body', details: ['Request body must be a JSON object'] },
      { status: 400 }
    );
  }

  // Route to the farmer income prediction mode when landSizeHectares is present.
  if ('landSizeHectares' in body) {
    const parsed = incomePredictionSchema.safeParse(body);
    if (!parsed.success) {
      const details = parsed.error.issues.map((issue) => {
        const path = issue.path.join('.');
        return path ? `${path}: ${issue.message}` : issue.message;
      });
      return NextResponse.json(
        { error: 'Invalid income prediction request', details },
        { status: 400 }
      );
    }

    try {
      const result = predictFarmerIncome(parsed.data);
      return NextResponse.json(result);
    } catch (error) {
      return NextResponse.json(
        {
          error: 'Unable to generate income prediction',
          details: [error instanceof Error ? error.message : 'Unknown error'],
        },
        { status: 400 }
      );
    }
  }

  const { actuals, ...input } = body as PriceForecastInput & { actuals?: number[] };
  const details = validatePriceForecastInput(input);
  if (details.length > 0) {
    return NextResponse.json({ error: 'Invalid forecast request', details }, { status: 400 });
  }

  try {
    const forecast = forecastCarbonCreditPrice(input);
    const backtest =
      Array.isArray(actuals) && actuals.length > 0
        ? backtestPriceForecast(input, actuals)
        : undefined;

    return NextResponse.json(backtest ? { forecast, backtest } : { forecast });
  } catch (error) {
    return NextResponse.json(
      {
        error: 'Unable to generate forecast',
        details: [error instanceof Error ? error.message : 'Unknown error'],
      },
      { status: 400 }
    );
  }
}
