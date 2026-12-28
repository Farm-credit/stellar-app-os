/**
 * GET /api/carbon/historical — Issue #1285
 *
 * Historical carbon market data for analysis and forecasting: carbon prices,
 * project performance and buyer trends over a past date range, filterable by
 * region and project type.
 *
 * Query parameters:
 *   startDate, endDate   ISO dates (YYYY-MM-DD or full timestamps); required
 *                        unless `timeframe` is given. endDate is capped at
 *                        today; history covers the last 730 days.
 *   timeframe            24h | 7d | 30d | 1y — fills in missing dates and
 *                        granularity, and selects the OHLCV chart window
 *   granularity          daily | weekly | monthly | quarterly | yearly
 *                        (default monthly)
 *   region               e.g. africa, latin-america (comma-separated for several)
 *   projectType          e.g. Reforestation (comma-separated for several)
 *
 * Responses contain only aggregates — buyer identities are never exposed.
 */
import { NextRequest, NextResponse } from 'next/server';
import {
  CARBON_PROJECT_TYPES,
  CARBON_REGIONS,
  earliestHistoryDay,
  getHistoricalAnalytics,
  HISTORICAL_GRANULARITIES,
  matchAllowed,
  type Granularity,
} from '@/lib/carbon/historical-analytics';
import { createPgMarketActivitySource } from '@/lib/carbon/historical-market-activity';
import { getPool } from '@/lib/db/client';
import {
  getTimeframeRange,
  historicalCarbonDataService,
  VALID_TIMEFRAMES,
  type ChartTimeframe,
} from '@/lib/services/historicalCarbonDataService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });

/** ISO date or timestamp → `YYYY-MM-DD` (UTC), or null when unparseable. */
function toDay(value: string | null): string | null {
  if (!value) return null;
  const time = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value);
  return Number.isNaN(time) ? null : new Date(time).toISOString().slice(0, 10);
}

/** Parse a comma-separated filter; returns the unknown value on failure. */
function parseList<T extends string>(
  raw: string | null,
  allowed: readonly T[]
): { values?: T[]; unknown?: string } {
  if (!raw) return {};
  const values: T[] = [];
  for (const item of raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)) {
    const match = matchAllowed(item, allowed);
    if (!match) return { unknown: item };
    if (!values.includes(match)) values.push(match);
  }
  return values.length ? { values } : {};
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const params = new URL(request.url).searchParams;
  const now = new Date();
  const today = now.toISOString().slice(0, 10);

  const timeframeParam = params.get('timeframe');
  let timeframe: ChartTimeframe | undefined;
  let startDate = params.get('startDate');
  let endDate = params.get('endDate');
  let granularityParam = params.get('granularity');

  if (timeframeParam) {
    if (!VALID_TIMEFRAMES.includes(timeframeParam as ChartTimeframe)) {
      return badRequest(`Invalid timeframe. Expected one of: ${VALID_TIMEFRAMES.join(', ')}.`);
    }
    timeframe = timeframeParam as ChartTimeframe;
    const derived = getTimeframeRange(timeframe, now.getTime());
    startDate ??= derived.startDate;
    endDate ??= derived.endDate;
    granularityParam ??= derived.granularity;
  }

  const from = toDay(startDate);
  const requestedTo = toDay(endDate);
  if (!from) return badRequest('Invalid or missing startDate. Expected an ISO date.');
  if (!requestedTo) return badRequest('Invalid or missing endDate. Expected an ISO date.');

  // Historical data only: never report on days that have not happened yet.
  const to = requestedTo > today ? today : requestedTo;
  if (from > to)
    return badRequest('startDate must be on or before endDate (and not in the future).');
  const earliest = earliestHistoryDay(today);
  if (from < earliest) {
    return badRequest(`History is available from ${earliest}. Choose a later startDate.`);
  }

  const granularity = (granularityParam ?? 'monthly') as Granularity;
  if (!HISTORICAL_GRANULARITIES.includes(granularity)) {
    return badRequest(
      `Invalid granularity. Expected one of: ${HISTORICAL_GRANULARITIES.join(', ')}.`
    );
  }

  const regions = parseList(params.get('region') ?? params.get('regions'), CARBON_REGIONS);
  if (regions.unknown) {
    return badRequest(
      `Unknown region "${regions.unknown}". Expected one of: ${CARBON_REGIONS.join(', ')}.`
    );
  }
  const projectTypes = parseList(
    params.get('projectType') ?? params.get('projectTypes'),
    CARBON_PROJECT_TYPES
  );
  if (projectTypes.unknown) {
    return badRequest(
      `Unknown projectType "${projectTypes.unknown}". Expected one of: ${CARBON_PROJECT_TYPES.join(', ')}.`
    );
  }

  try {
    const query = {
      from,
      to,
      granularity,
      regions: regions.values,
      projectTypes: projectTypes.values,
    };
    const activitySource = process.env.DATABASE_URL
      ? createPgMarketActivitySource(getPool())
      : null;
    const [chart, analytics] = await Promise.all([
      historicalCarbonDataService.getHistoricalData({
        startDate: from,
        endDate: to,
        granularity,
        timeframe,
        region: params.get('region') ?? undefined,
        projectType: params.get('projectType') ?? undefined,
      }),
      getHistoricalAnalytics(query, activitySource, now),
    ]);

    return NextResponse.json(
      { ...chart, ...analytics },
      {
        status: 200,
        headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' },
      }
    );
  } catch (error) {
    console.error('Error fetching historical carbon data:', error);
    return NextResponse.json({ error: 'Failed to fetch historical carbon data.' }, { status: 500 });
  }
}
