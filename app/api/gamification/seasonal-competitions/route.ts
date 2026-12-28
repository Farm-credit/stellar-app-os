/**
 * GET /api/gamification/seasonal-competitions — Issue #1159
 *
 * Quarterly seasonal competition: regional sponsor leaderboards for the
 * season window, with the prize table (merchandise / exclusive tree species
 * access for the top three ranks in each region). Prizes are provisional
 * while the season is active and final once it has ended.
 *
 *   ?season=YYYY-Qn   (default: current quarter)
 *   &region=Africa|Asia|Europe|Latin America|North America|Oceania
 *   &limit=1..100     (default: 25, per region)
 *
 * 200 SeasonalCompetition
 * 400 { error, details: string[] }
 */

import { NextResponse } from 'next/server';
import {
  buildSeasonalCompetition,
  parseSeasonalQuery,
} from '@/lib/gamification/seasonal-competitions';
import { getSponsorshipStore } from '@/lib/leaderboard/sponsorshipStore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(request: Request): NextResponse {
  const parsed = parseSeasonalQuery(new URL(request.url).searchParams);
  if (!parsed.ok) {
    return NextResponse.json(
      { error: 'Invalid seasonal competition query', details: parsed.errors },
      { status: 400 }
    );
  }

  const store = getSponsorshipStore();
  const now = new Date();
  store.tick(now);

  return NextResponse.json(
    buildSeasonalCompetition([...store.events()], {
      season: parsed.season,
      region: parsed.region,
      limit: parsed.limit,
      now,
    }),
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
