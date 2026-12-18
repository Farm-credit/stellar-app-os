import { NextRequest, NextResponse } from 'next/server';
import {
  getTimeframeRange,
  historicalCarbonDataService,
  VALID_TIMEFRAMES,
  type ChartTimeframe,
  type HistoricalCarbonDataResponse,
  type HistoricalGranularity,
} from '@/lib/services/historicalCarbonDataService';

export const dynamic = 'force-dynamic';

const VALID_GRANULARITIES: readonly HistoricalGranularity[] = [
  'daily',
  'weekly',
  'monthly',
  'quarterly',
  'yearly',
] as const;

function isValidDate(value: string): boolean {
  if (!value) return false;
  const timestamp = Date.parse(value);
  return !Number.isNaN(timestamp);
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const { searchParams } = new URL(request.url);

    const timeframeParam = searchParams.get('timeframe');
    const region = searchParams.get('region') ?? undefined;
    const projectType = searchParams.get('projectType') ?? undefined;

    let startDate = searchParams.get('startDate');
    let endDate = searchParams.get('endDate');
    let granularityParam = searchParams.get('granularity') ?? 'monthly';
    let timeframe: ChartTimeframe | undefined;

    if (timeframeParam) {
      if (!VALID_TIMEFRAMES.includes(timeframeParam as ChartTimeframe)) {
        return NextResponse.json(
          {
            error: `Invalid timeframe parameter. Expected one of: ${VALID_TIMEFRAMES.join(', ')}.`,
          },
          { status: 400 },
        );
      }
      timeframe = timeframeParam as ChartTimeframe;
      const derived = getTimeframeRange(timeframe);
      startDate = startDate ?? derived.startDate;
      endDate = endDate ?? derived.endDate;
      if (!searchParams.get('granularity')) {
        granularityParam = derived.granularity;
      }
    }

    if (!startDate || !isValidDate(startDate)) {
      return NextResponse.json(
        { error: 'Invalid or missing startDate parameter. Expected ISO date string.' },
        { status: 400 },
      );
    }

    if (!endDate || !isValidDate(endDate)) {
      return NextResponse.json(
        { error: 'Invalid or missing endDate parameter. Expected ISO date string.' },
        { status: 400 },
      );
    }

    if (Date.parse(startDate) > Date.parse(endDate)) {
      return NextResponse.json(
        { error: 'startDate must be before or equal to endDate.' },
        { status: 400 },
      );
    }

    if (!VALID_GRANULARITIES.includes(granularityParam as HistoricalGranularity)) {
      return NextResponse.json(
        {
          error: `Invalid granularity parameter. Expected one of: ${VALID_GRANULARITIES.join(', ')}.`,
        },
        { status: 400 },
      );
    }

    const granularity = granularityParam as HistoricalGranularity;

    const data: HistoricalCarbonDataResponse = await historicalCarbonDataService.getHistoricalData({
      startDate,
      endDate,
      granularity,
      timeframe,
      region,
      projectType,
    });

    return NextResponse.json(data, {
      status: 200,
      headers: {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        'Content-Type': 'application/json',
      },
    });
  } catch (error) {
    console.error('Error fetching historical carbon data:', error);
    return NextResponse.json(
      { error: 'Failed to fetch historical carbon data.' },
      { status: 500 },
    );
  }
}
