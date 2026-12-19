/**
 * Historical carbon market analytics — Issue #1285
 *
 * Powers GET /api/carbon/historical with three views over a past date range,
 * filterable by region and project type, at daily → yearly granularity:
 *
 *   - priceSeries        volume-weighted carbon price per period
 *   - projectPerformance active projects, listed volume and credits retired
 *   - buyerTrends        active / new buyers and purchased volume
 *
 * plus totals broken down by region and by project type. Prices come from the
 * carbon price catalog (lib/api/carbon-prices.ts); buyer activity and
 * retirements come from `credit_purchase_batches` and `retirement_receipts`.
 * Only aggregate counts and volumes are returned — never buyer wallets.
 */
import {
  buildDailySeries,
  CARBON_PRICE_CATALOG,
  CARBON_PROJECT_TYPES,
  CARBON_REGIONS,
  type CarbonPricePoint,
  type CarbonPriceSeriesRecord,
  type CarbonProjectType,
  type CarbonRegion,
} from '@/lib/api/carbon-prices';

export const HISTORICAL_GRANULARITIES = [
  'daily',
  'weekly',
  'monthly',
  'quarterly',
  'yearly',
] as const;
export type Granularity = (typeof HISTORICAL_GRANULARITIES)[number];

/** Days of history the catalog serves, counting back from today. */
export const HISTORY_DAYS = 730;

const DAY_MS = 86_400_000;

export interface HistoricalAnalyticsQuery {
  /** Inclusive start date, `YYYY-MM-DD`. */
  from: string;
  /** Inclusive end date, `YYYY-MM-DD`. */
  to: string;
  granularity: Granularity;
  regions?: CarbonRegion[];
  projectTypes?: CarbonProjectType[];
}

export interface PricePoint {
  /** Period start, `YYYY-MM-DD`. */
  timestamp: string;
  /** Volume-weighted average price, USD per tonne. */
  price: number;
  /** Listed volume, tonnes. */
  volume: number;
}

export interface ProjectPerformancePoint {
  timestamp: string;
  projectsActive: number;
  averagePrice: number;
  listedVolume: number;
  creditsRetired: number;
}

export interface BuyerTrendPoint {
  timestamp: string;
  /** Distinct buyers who purchased or retired credits in the period. */
  buyers: number;
  /** Buyers whose first activity (within the filters) fell in the period. */
  newBuyers: number;
  /** Credits purchased, tonnes. */
  volume: number;
}

export interface ProjectSummary {
  projectId: string;
  projectName: string;
  projectType: CarbonProjectType;
  region: CarbonRegion;
  firstPrice: number;
  lastPrice: number;
  averagePrice: number;
  priceChangePercent: number;
  listedVolume: number;
  creditsPurchased: number;
  creditsRetired: number;
}

export interface BreakdownEntry {
  key: string;
  averagePrice: number;
  listedVolume: number;
  creditsPurchased: number;
  creditsRetired: number;
  buyers: number;
}

export interface HistoricalAnalytics {
  range: { from: string; to: string; granularity: Granularity };
  filters: { regions: CarbonRegion[] | null; projectTypes: CarbonProjectType[] | null };
  priceSeries: PricePoint[];
  priceSeriesByProjectType: Partial<Record<CarbonProjectType, PricePoint[]>>;
  projectPerformance: ProjectPerformancePoint[];
  buyerTrends: BuyerTrendPoint[];
  projects: ProjectSummary[];
  breakdowns: { region: BreakdownEntry[]; projectType: BreakdownEntry[] };
  sources: {
    prices: 'catalog';
    /** 'unavailable' when the database is not configured or failed. */
    marketActivity: 'database' | 'unavailable';
  };
}

/** One buyer's activity on one project on one day (no identity leaves this module). */
export interface MarketActivityRow {
  day: string;
  buyer: string;
  projectId: string;
  /** Project type recorded on the retirement receipt, when present. */
  projectType: string | null;
  purchased: number;
  retired: number;
}

/** First activity of a buyer on a project (for "new buyer" detection). */
export interface FirstActivityRow {
  buyer: string;
  projectId: string;
  projectType: string | null;
  firstDay: string;
}

export interface MarketActivity {
  rows: MarketActivityRow[];
  firstSeen: FirstActivityRow[];
}

export interface MarketActivitySource {
  load(from: string, to: string): Promise<MarketActivity>;
}

// ─── Dates and periods ───────────────────────────────────────────────────────

const toDay = (date: Date): string => date.toISOString().slice(0, 10);
const parseDay = (day: string): Date => new Date(`${day}T00:00:00Z`);

/** Start of the period containing `day`, as `YYYY-MM-DD`. */
export function periodStart(day: string, granularity: Granularity): string {
  const date = parseDay(day);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  switch (granularity) {
    case 'daily':
      return day;
    case 'weekly': // ISO weeks start on Monday
      return toDay(new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * DAY_MS));
    case 'monthly':
      return toDay(new Date(Date.UTC(year, month, 1)));
    case 'quarterly':
      return toDay(new Date(Date.UTC(year, month - (month % 3), 1)));
    case 'yearly':
      return `${year}-01-01`;
  }
}

/** Inclusive day count between two `YYYY-MM-DD` dates. */
export function rangeDays(from: string, to: string): number {
  return Math.floor((parseDay(to).getTime() - parseDay(from).getTime()) / DAY_MS) + 1;
}

// ─── Filters ─────────────────────────────────────────────────────────────────

const normalise = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Case/punctuation-insensitive match against an allowed list. */
export function matchAllowed<T extends string>(
  value: string,
  allowed: readonly T[]
): T | undefined {
  return allowed.find((item) => normalise(item) === normalise(value));
}

export { CARBON_PROJECT_TYPES, CARBON_REGIONS };

const catalogById = new Map(CARBON_PRICE_CATALOG.map((record) => [record.projectId, record]));

interface Classified {
  region: CarbonRegion | null;
  projectType: CarbonProjectType | null;
}

/** Region and type of a project: catalog first, then the receipt's own type. */
function classify(projectId: string, receiptType: string | null): Classified {
  const record = catalogById.get(projectId);
  if (record) return { region: record.region, projectType: record.projectType };
  return {
    region: null,
    projectType: receiptType ? (matchAllowed(receiptType, CARBON_PROJECT_TYPES) ?? null) : null,
  };
}

function inScope(item: Classified, query: HistoricalAnalyticsQuery): boolean {
  if (query.regions?.length && (!item.region || !query.regions.includes(item.region))) return false;
  if (
    query.projectTypes?.length &&
    (!item.projectType || !query.projectTypes.includes(item.projectType))
  )
    return false;
  return true;
}

// ─── Aggregation ─────────────────────────────────────────────────────────────

const round = (value: number, decimals = 2) => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

interface PriceAccumulator {
  weighted: number;
  volume: number;
  priceSum: number;
  count: number;
  projects: Set<string>;
}

const newPriceAcc = (): PriceAccumulator => ({
  weighted: 0,
  volume: 0,
  priceSum: 0,
  count: 0,
  projects: new Set(),
});

function addPrice(acc: PriceAccumulator, point: CarbonPricePoint, projectId: string): void {
  acc.weighted += point.pricePerTon * point.volume;
  acc.volume += point.volume;
  acc.priceSum += point.pricePerTon;
  acc.count += 1;
  acc.projects.add(projectId);
}

const accPrice = (acc: PriceAccumulator): number =>
  round(acc.volume > 0 ? acc.weighted / acc.volume : acc.priceSum / Math.max(acc.count, 1));

function toPricePoints(byPeriod: Map<string, PriceAccumulator>): PricePoint[] {
  return [...byPeriod.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([timestamp, acc]) => ({
      timestamp,
      price: accPrice(acc),
      volume: Math.round(acc.volume),
    }));
}

function bucket<T>(map: Map<string, T>, key: string, create: () => T): T {
  let value = map.get(key);
  if (!value) {
    value = create();
    map.set(key, value);
  }
  return value;
}

/**
 * Daily catalog points for a record, restricted to `[from, to]`. The series
 * is always generated for the same window (the last HISTORY_DAYS ending
 * `today`) so a given date reports the same price whatever range is asked.
 */
function catalogSeries(record: CarbonPriceSeriesRecord, from: string, to: string, today: string) {
  return buildDailySeries(record, HISTORY_DAYS, parseDay(today)).filter(
    (point) => point.at >= from && point.at <= to
  );
}

/** Earliest date with catalog history when `today` is the current day. */
export function earliestHistoryDay(today: string): string {
  return toDay(new Date(parseDay(today).getTime() - (HISTORY_DAYS - 1) * DAY_MS));
}

export function computeHistoricalAnalytics(
  query: HistoricalAnalyticsQuery,
  activity: MarketActivity | null,
  now: Date = new Date()
): HistoricalAnalytics {
  const { from, to, granularity } = query;
  const today = toDay(now);
  const records = CARBON_PRICE_CATALOG.filter((record) =>
    inScope({ region: record.region, projectType: record.projectType }, query)
  );

  // Prices and listed volume from the catalog.
  const overall = new Map<string, PriceAccumulator>();
  const byType = new Map<CarbonProjectType, Map<string, PriceAccumulator>>();
  const perProject = new Map<string, { points: CarbonPricePoint[]; acc: PriceAccumulator }>();
  const regionPrice = new Map<string, PriceAccumulator>();
  const typePrice = new Map<string, PriceAccumulator>();

  for (const record of records) {
    const points = catalogSeries(record, from, to, today);
    const project = { points, acc: newPriceAcc() };
    perProject.set(record.projectId, project);
    const typeMap = bucket(byType, record.projectType, () => new Map());
    for (const point of points) {
      const period = periodStart(point.at, granularity);
      addPrice(bucket(overall, period, newPriceAcc), point, record.projectId);
      addPrice(bucket(typeMap, period, newPriceAcc), point, record.projectId);
      addPrice(project.acc, point, record.projectId);
      addPrice(bucket(regionPrice, record.region, newPriceAcc), point, record.projectId);
      addPrice(bucket(typePrice, record.projectType, newPriceAcc), point, record.projectId);
    }
  }

  // Purchases, retirements and buyers from the database.
  interface ActivityAcc {
    purchased: number;
    retired: number;
    buyers: Set<string>;
  }
  const newActivityAcc = (): ActivityAcc => ({ purchased: 0, retired: 0, buyers: new Set() });
  const activityByPeriod = new Map<string, ActivityAcc>();
  const activityByProject = new Map<string, ActivityAcc>();
  const activityByRegion = new Map<string, ActivityAcc>();
  const activityByType = new Map<string, ActivityAcc>();
  const newBuyersByPeriod = new Map<string, Set<string>>();

  if (activity) {
    for (const row of activity.rows) {
      if (row.day < from || row.day > to) continue;
      const kind = classify(row.projectId, row.projectType);
      if (!inScope(kind, query)) continue;
      const targets = [
        bucket(activityByPeriod, periodStart(row.day, granularity), newActivityAcc),
        bucket(activityByProject, row.projectId, newActivityAcc),
        bucket(activityByRegion, kind.region ?? 'unknown', newActivityAcc),
        bucket(activityByType, kind.projectType ?? 'unknown', newActivityAcc),
      ];
      for (const target of targets) {
        target.purchased += row.purchased;
        target.retired += row.retired;
        target.buyers.add(row.buyer);
      }
    }

    // A buyer is new in the period of their earliest in-scope activity.
    const firstByBuyer = new Map<string, string>();
    for (const first of activity.firstSeen) {
      if (!inScope(classify(first.projectId, first.projectType), query)) continue;
      const previous = firstByBuyer.get(first.buyer);
      if (!previous || first.firstDay < previous) firstByBuyer.set(first.buyer, first.firstDay);
    }
    for (const [buyer, firstDay] of firstByBuyer) {
      if (firstDay < from || firstDay > to) continue;
      bucket(newBuyersByPeriod, periodStart(firstDay, granularity), () => new Set()).add(buyer);
    }
  }

  const periods = [...new Set([...overall.keys(), ...activityByPeriod.keys()])].sort();

  const projectPerformance: ProjectPerformancePoint[] = periods.map((timestamp) => {
    const price = overall.get(timestamp);
    return {
      timestamp,
      projectsActive: price?.projects.size ?? 0,
      averagePrice: price ? accPrice(price) : 0,
      listedVolume: Math.round(price?.volume ?? 0),
      creditsRetired: round(activityByPeriod.get(timestamp)?.retired ?? 0),
    };
  });

  const buyerTrends: BuyerTrendPoint[] = activity
    ? periods.map((timestamp) => ({
        timestamp,
        buyers: activityByPeriod.get(timestamp)?.buyers.size ?? 0,
        newBuyers: newBuyersByPeriod.get(timestamp)?.size ?? 0,
        volume: round(activityByPeriod.get(timestamp)?.purchased ?? 0),
      }))
    : [];

  const projects: ProjectSummary[] = records.map((record) => {
    const { points, acc } = perProject.get(record.projectId)!;
    const first = points[0]?.pricePerTon ?? 0;
    const last = points.at(-1)?.pricePerTon ?? 0;
    const sold = activityByProject.get(record.projectId);
    return {
      projectId: record.projectId,
      projectName: record.projectName,
      projectType: record.projectType,
      region: record.region,
      firstPrice: round(first),
      lastPrice: round(last),
      averagePrice: points.length ? accPrice(acc) : 0,
      priceChangePercent: first ? round(((last - first) / first) * 100) : 0,
      listedVolume: Math.round(acc.volume),
      creditsPurchased: round(sold?.purchased ?? 0),
      creditsRetired: round(sold?.retired ?? 0),
    };
  });

  const breakdown = (
    prices: Map<string, PriceAccumulator>,
    sales: Map<string, ActivityAcc>
  ): BreakdownEntry[] =>
    [...new Set([...prices.keys(), ...sales.keys()])].sort().map((key) => {
      const price = prices.get(key);
      const sold = sales.get(key);
      return {
        key,
        averagePrice: price ? accPrice(price) : 0,
        listedVolume: Math.round(price?.volume ?? 0),
        creditsPurchased: round(sold?.purchased ?? 0),
        creditsRetired: round(sold?.retired ?? 0),
        buyers: sold?.buyers.size ?? 0,
      };
    });

  const priceSeriesByProjectType: HistoricalAnalytics['priceSeriesByProjectType'] = {};
  for (const [type, map] of byType) priceSeriesByProjectType[type] = toPricePoints(map);

  return {
    range: { from, to, granularity },
    filters: { regions: query.regions ?? null, projectTypes: query.projectTypes ?? null },
    priceSeries: toPricePoints(overall),
    priceSeriesByProjectType,
    projectPerformance,
    buyerTrends,
    projects,
    breakdowns: {
      region: breakdown(regionPrice, activityByRegion),
      projectType: breakdown(typePrice, activityByType),
    },
    sources: { prices: 'catalog', marketActivity: activity ? 'database' : 'unavailable' },
  };
}

/**
 * Load market activity (when a source is available) and compute analytics.
 * A failing database degrades to price-only analytics instead of erroring.
 */
export async function getHistoricalAnalytics(
  query: HistoricalAnalyticsQuery,
  source: MarketActivitySource | null,
  now: Date = new Date()
): Promise<HistoricalAnalytics> {
  let activity: MarketActivity | null = null;
  if (source) {
    try {
      activity = await source.load(query.from, query.to);
    } catch (error) {
      console.error('[carbon/historical] market activity unavailable:', error);
    }
  }
  return computeHistoricalAnalytics(query, activity, now);
}
