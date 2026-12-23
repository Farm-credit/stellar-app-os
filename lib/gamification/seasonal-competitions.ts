/**
 * Seasonal competitions — regional leaderboards with prizes (Issue #1159).
 *
 * Quarterly (calendar-quarter, UTC) competitions: sponsors are ranked within
 * their region by trees sponsored during the season window. The top three
 * ranks in each region win prizes — merchandise and/or exclusive tree
 * species access. While a season is still running prizes are provisional;
 * once it ends they are final.
 *
 * Pure functions over the same sponsorship events the live leaderboard uses
 * (`lib/leaderboard/liveRankings`), so the API, UI and tests agree.
 */

import {
  SPONSOR_REGIONS,
  type SponsorRegion,
  type SponsorshipEvent,
} from '@/lib/leaderboard/liveRankings';

export interface Season {
  /** e.g. "2026-Q4" */
  id: string;
  year: number;
  quarter: 1 | 2 | 3 | 4;
  name: string;
  /** Inclusive season start (ISO, UTC). */
  startsAt: string;
  /** Exclusive season end (ISO, UTC): first instant of the next quarter. */
  endsAt: string;
}

export type SeasonStatus = 'upcoming' | 'active' | 'ended';

export type PrizeKind = 'merchandise' | 'exclusive-tree-species';

export interface SeasonPrize {
  rank: number;
  kinds: PrizeKind[];
  description: string;
}

/** Prize table: what each podium rank in a region wins. */
export const SEASON_PRIZES: readonly SeasonPrize[] = [
  {
    rank: 1,
    kinds: ['merchandise', 'exclusive-tree-species'],
    description: 'Regional champion merchandise bundle and exclusive tree species access',
  },
  {
    rank: 2,
    kinds: ['merchandise'],
    description: 'Runner-up merchandise bundle',
  },
  {
    rank: 3,
    kinds: ['exclusive-tree-species'],
    description: 'Exclusive tree species access',
  },
];

export function seasonForDate(date: Date): Season {
  const year = date.getUTCFullYear();
  const quarter = (Math.floor(date.getUTCMonth() / 3) + 1) as Season['quarter'];
  return seasonById(year, quarter);
}

export function seasonById(year: number, quarter: Season['quarter']): Season {
  const startMonth = (quarter - 1) * 3;
  const startsAt = new Date(Date.UTC(year, startMonth, 1));
  const endsAt = new Date(Date.UTC(year, startMonth + 3, 1));
  return {
    id: `${year}-Q${quarter}`,
    year,
    quarter,
    name: `Q${quarter} ${year} Seasonal Competition`,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
  };
}

/** Parses "YYYY-Qn"; returns null for anything else. */
export function parseSeasonId(raw: string): Season | null {
  const match = /^(\d{4})-Q([1-4])$/.exec(raw.trim());
  if (!match) return null;
  return seasonById(Number(match[1]), Number(match[2]) as Season['quarter']);
}

export function seasonStatus(season: Season, now: Date): SeasonStatus {
  const t = now.getTime();
  if (t < Date.parse(season.startsAt)) return 'upcoming';
  if (t >= Date.parse(season.endsAt)) return 'ended';
  return 'active';
}

export interface SeasonalEntry {
  rank: number;
  sponsorId: string;
  sponsorName: string;
  region: SponsorRegion;
  /** Trees sponsored inside the season window. */
  trees: number;
  sponsorships: number;
  lastSponsoredAt: string;
  /** Prize for this rank, or null outside the podium. */
  prize: SeasonPrize | null;
  /** True only once the season has ended and the prize is final. */
  prizeFinal: boolean;
}

export interface RegionalLeaderboard {
  region: SponsorRegion;
  entries: SeasonalEntry[];
  totals: { sponsors: number; trees: number };
  /** Rank-1 entry (shared rank 1 yields the alphabetically first), or null. */
  leader: SeasonalEntry | null;
}

export interface SeasonalCompetition {
  season: Season;
  status: SeasonStatus;
  generatedAt: string;
  prizes: readonly SeasonPrize[];
  regions: RegionalLeaderboard[];
  totals: { sponsors: number; trees: number; regions: number };
}

export interface SeasonalCompetitionOptions {
  season?: Season;
  /** Restrict to one region; default is every region. */
  region?: SponsorRegion;
  /** Max entries per region (default 25). */
  limit?: number;
  now?: Date;
}

export const DEFAULT_SEASONAL_LIMIT = 25;
export const MAX_SEASONAL_LIMIT = 100;

function prizeForRank(rank: number): SeasonPrize | null {
  return SEASON_PRIZES.find((p) => p.rank === rank) ?? null;
}

function rankRegion(
  events: SponsorshipEvent[],
  region: SponsorRegion,
  limit: number,
  status: SeasonStatus
): RegionalLeaderboard {
  const bySponsor = new Map<string, Omit<SeasonalEntry, 'rank' | 'prize' | 'prizeFinal'>>();
  for (const event of events) {
    if (event.region !== region) continue;
    const agg = bySponsor.get(event.sponsorId) ?? {
      sponsorId: event.sponsorId,
      sponsorName: event.sponsorName,
      region,
      trees: 0,
      sponsorships: 0,
      lastSponsoredAt: event.occurredAt,
    };
    agg.trees += event.trees;
    agg.sponsorships += 1;
    if (event.occurredAt > agg.lastSponsoredAt) agg.lastSponsoredAt = event.occurredAt;
    bySponsor.set(event.sponsorId, agg);
  }

  const sorted = [...bySponsor.values()].sort(
    (a, b) => b.trees - a.trees || a.sponsorName.localeCompare(b.sponsorName)
  );

  let previousTrees = Number.NaN;
  let previousRank = 0;
  const entries: SeasonalEntry[] = sorted.slice(0, limit).map((agg, index) => {
    // Standard competition ranking: ties share a rank (1, 2, 2, 4), and a
    // shared podium rank shares that rank's prize.
    const rank = agg.trees === previousTrees ? previousRank : index + 1;
    previousTrees = agg.trees;
    previousRank = rank;
    const prize = prizeForRank(rank);
    return { ...agg, rank, prize, prizeFinal: prize !== null && status === 'ended' };
  });

  return {
    region,
    entries,
    totals: {
      sponsors: sorted.length,
      trees: sorted.reduce((sum, e) => sum + e.trees, 0),
    },
    leader: entries[0] ?? null,
  };
}

/**
 * Builds the seasonal competition snapshot. Only sponsorships inside
 * [season.startsAt, season.endsAt) and not in the future count; events with
 * an unreadable timestamp or non-positive trees are ignored.
 */
export function buildSeasonalCompetition(
  allEvents: readonly SponsorshipEvent[],
  options: SeasonalCompetitionOptions = {}
): SeasonalCompetition {
  const now = options.now ?? new Date();
  const season = options.season ?? seasonForDate(now);
  const status = seasonStatus(season, now);
  const limit = Math.min(
    MAX_SEASONAL_LIMIT,
    Math.max(1, Math.floor(options.limit ?? DEFAULT_SEASONAL_LIMIT))
  );
  const startMs = Date.parse(season.startsAt);
  const endMs = Date.parse(season.endsAt);
  const nowMs = now.getTime();

  const events = allEvents.filter((event) => {
    const at = Date.parse(event.occurredAt);
    return (
      !Number.isNaN(at) &&
      at >= startMs &&
      at < endMs &&
      at <= nowMs &&
      Number.isInteger(event.trees) &&
      event.trees > 0 &&
      SPONSOR_REGIONS.includes(event.region)
    );
  });

  const regionNames = options.region ? [options.region] : [...SPONSOR_REGIONS];
  const regions = regionNames.map((region) => rankRegion(events, region, limit, status));

  return {
    season,
    status,
    generatedAt: now.toISOString(),
    prizes: SEASON_PRIZES,
    regions,
    totals: {
      sponsors: regions.reduce((sum, r) => sum + r.totals.sponsors, 0),
      trees: regions.reduce((sum, r) => sum + r.totals.trees, 0),
      regions: regions.length,
    },
  };
}

export type ParsedSeasonalQuery =
  | { ok: true; season?: Season; region?: SponsorRegion; limit: number }
  | { ok: false; errors: string[] };

/** Parses ?season=YYYY-Qn&region=<region>&limit=1..100 for the API route. */
export function parseSeasonalQuery(params: URLSearchParams): ParsedSeasonalQuery {
  const errors: string[] = [];

  let season: Season | undefined;
  const rawSeason = params.get('season');
  if (rawSeason !== null) {
    season = parseSeasonId(rawSeason) ?? undefined;
    if (!season) errors.push('season must look like YYYY-Qn (e.g. 2026-Q4)');
  }

  let region: SponsorRegion | undefined;
  const rawRegion = params.get('region');
  if (rawRegion !== null) {
    if (SPONSOR_REGIONS.includes(rawRegion as SponsorRegion)) {
      region = rawRegion as SponsorRegion;
    } else {
      errors.push(`region must be one of ${SPONSOR_REGIONS.join(', ')}`);
    }
  }

  const rawLimit = params.get('limit');
  const limit = rawLimit === null ? DEFAULT_SEASONAL_LIMIT : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SEASONAL_LIMIT) {
    errors.push(`limit must be an integer between 1 and ${MAX_SEASONAL_LIMIT}`);
  }

  if (errors.length) return { ok: false, errors };
  return { ok: true, season, region, limit };
}
