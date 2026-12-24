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
import {
  FORECAST_MODEL_VERSION,
  MODEL,
  backtestPriceForecast,
  forecastCarbonCreditPrice,
  validatePriceForecastInput,
} from '@/lib/services/price-forecasting';
import type { PriceForecastInput } from '@/lib/types/price-forecast';
import {
  getIncomePredictionMetadata,
  incomePredictionSchema,
  predictIncomePrediction,
} from '@/lib/api/farmer-income-prediction-v1';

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
    incomePrediction: getIncomePredictionMetadata(),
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
      return NextResponse.json(predictIncomePrediction(parsed.data));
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
