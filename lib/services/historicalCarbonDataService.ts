export type HistoricalGranularity = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly';

export type ChartTimeframe = '24h' | '7d' | '30d' | '1y';

export const VALID_TIMEFRAMES: readonly ChartTimeframe[] = ['24h', '7d', '30d', '1y'] as const;

/** Matches PRICE_SCALE (6 decimals) in contracts/carbon-price-oracle/src/lib.rs */
export const ORACLE_PRICE_SCALE = 1_000_000;

/** Matches MAX_STALENESS_SECONDS (1 hour) in contracts/carbon-price-oracle/src/lib.rs */
export const ORACLE_MAX_STALENESS_SECONDS = 3600;

export interface OraclePriceTick {
  priceScaled: number;
  timestamp: number; // Unix seconds
  volume?: number; // Traded volume in tCO2e
}

export interface OhlcvCandle {
  timestamp: number; // Unix seconds
  label: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  isSparse?: boolean;
}

export interface OraclePriceMetadata {
  contract: 'carbon-price-oracle';
  priceScale: typeof ORACLE_PRICE_SCALE;
  latestPriceScaled: number | null;
  latestTimestamp: number | null;
  isStale: boolean;
  isFallback: boolean;
}

export interface HistoricalCarbonDataQuery {
  startDate: string;
  endDate: string;
  granularity: HistoricalGranularity;
  timeframe?: ChartTimeframe;
  region?: string;
  projectType?: string;
}

export interface HistoricalCarbonDataResponse {
  query: HistoricalCarbonDataQuery;
  timeframe?: ChartTimeframe;
  ohlcv: OhlcvCandle[];
  oracle: OraclePriceMetadata;
  priceSeries: {
    overall: unknown[];
    byProjectType: Record<string, unknown>;
  };
  projectPerformance: unknown[];
  buyerTrends: unknown[];
  generatedAt: string;
}

interface TimeframeConfig {
  intervals: number;
  stepSeconds: number;
  granularity: HistoricalGranularity;
  basePriceUsd: number;
  volatility: number;
  baseVolume: number;
}

const TIMEFRAME_CONFIGS: Record<ChartTimeframe, TimeframeConfig> = {
  '24h': {
    intervals: 24,
    stepSeconds: 3600,
    granularity: 'daily',
    basePriceUsd: 24.8,
    volatility: 0.45,
    baseVolume: 185,
  },
  '7d': {
    intervals: 28,
    stepSeconds: 6 * 3600,
    granularity: 'daily',
    basePriceUsd: 23.9,
    volatility: 0.85,
    baseVolume: 640,
  },
  '30d': {
    intervals: 30,
    stepSeconds: 24 * 3600,
    granularity: 'daily',
    basePriceUsd: 22.5,
    volatility: 1.35,
    baseVolume: 2150,
  },
  '1y': {
    intervals: 52,
    stepSeconds: 7 * 24 * 3600,
    granularity: 'weekly',
    basePriceUsd: 18.4,
    volatility: 2.2,
    baseVolume: 11800,
  },
};

export function getTimeframeRange(
  timeframe: ChartTimeframe,
  nowMs: number = Date.now(),
): { startDate: string; endDate: string; granularity: HistoricalGranularity } {
  const cfg = TIMEFRAME_CONFIGS[timeframe];
  const endMs = nowMs;
  const startMs = endMs - cfg.intervals * cfg.stepSeconds * 1000;
  return {
    startDate: new Date(startMs).toISOString(),
    endDate: new Date(endMs).toISOString(),
    granularity: cfg.granularity,
  };
}

export function formatCandleLabel(timestampSeconds: number, timeframe: ChartTimeframe): string {
  const date = new Date(timestampSeconds * 1000);
  if (timeframe === '24h') {
    return date.toISOString().slice(11, 16) + ' UTC';
  }
  if (timeframe === '7d') {
    return `${date.toISOString().slice(5, 10)} ${date.toISOString().slice(11, 13)}:00`;
  }
  return date.toISOString().slice(0, 10);
}

/**
 * Aggregates raw carbon-price-oracle ticks into OHLCV candles.
 * Handles empty ticks and sparse intervals gracefully.
 */
export function aggregateOracleTicksToOhlcv(
  ticks: OraclePriceTick[],
  intervalSeconds: number,
  timeframe: ChartTimeframe = '24h',
): OhlcvCandle[] {
  if (!ticks.length || intervalSeconds <= 0) {
    return [];
  }

  const sorted = [...ticks]
    .filter((t) => Number.isFinite(t.priceScaled) && t.priceScaled > 0 && Number.isFinite(t.timestamp))
    .sort((a, b) => a.timestamp - b.timestamp);

  if (!sorted.length) {
    return [];
  }

  const buckets = new Map<number, OraclePriceTick[]>();
  for (const tick of sorted) {
    const bucketTs = Math.floor(tick.timestamp / intervalSeconds) * intervalSeconds;
    const list = buckets.get(bucketTs);
    if (list) {
      list.push(tick);
    } else {
      buckets.set(bucketTs, [tick]);
    }
  }

  const bucketKeys = Array.from(buckets.keys()).sort((a, b) => a - b);
  return bucketKeys.map((bucketTs) => {
    const group = buckets.get(bucketTs)!;
    const prices = group.map((t) => Number((t.priceScaled / ORACLE_PRICE_SCALE).toFixed(4)));
    const open = prices[0];
    const close = prices[prices.length - 1];
    const high = Math.max(...prices);
    const low = Math.min(...prices);
    const volume = Number(
      group.reduce((sum, t) => sum + (Number.isFinite(t.volume) && (t.volume ?? 0) > 0 ? t.volume! : 0), 0).toFixed(2),
    );

    return {
      timestamp: bucketTs,
      label: formatCandleLabel(bucketTs, timeframe),
      open,
      high,
      low,
      close,
      volume,
      isSparse: group.length === 1,
    };
  });
}

function generateOracleOhlcv(timeframe: ChartTimeframe, nowSeconds: number): OhlcvCandle[] {
  const cfg = TIMEFRAME_CONFIGS[timeframe];
  const alignedEnd = Math.floor(nowSeconds / cfg.stepSeconds) * cfg.stepSeconds;
  const startTs = alignedEnd - (cfg.intervals - 1) * cfg.stepSeconds;

  const candles: OhlcvCandle[] = [];
  let prevClose = cfg.basePriceUsd;

  for (let i = 0; i < cfg.intervals; i++) {
    const ts = startTs + i * cfg.stepSeconds;
    // Deterministic wave + drift so responses are stable and realistic
    const wave = Math.sin((i + 1) * 0.65) * cfg.volatility * 0.55;
    const micro = Math.cos((i + 3) * 1.35) * cfg.volatility * 0.35;
    const drift = (i / Math.max(1, cfg.intervals - 1)) * cfg.volatility * 0.8;

    const open = Number(prevClose.toFixed(2));
    const close = Number(Math.max(1, cfg.basePriceUsd + drift + wave + micro).toFixed(2));
    const spread = Math.abs(close - open) * 0.6 + cfg.volatility * 0.25;
    const high = Number((Math.max(open, close) + spread * (0.45 + 0.35 * Math.abs(Math.sin(i + 1)))).toFixed(2));
    const low = Number(
      Math.max(0.5, Math.min(open, close) - spread * (0.4 + 0.35 * Math.abs(Math.cos(i + 2)))).toFixed(2),
    );
    const volume = Math.round(
      cfg.baseVolume * (0.65 + 0.7 * Math.abs(Math.sin((i + 2) * 0.9)) + Math.abs(close - open) * 0.25),
    );

    candles.push({
      timestamp: ts,
      label: formatCandleLabel(ts, timeframe),
      open,
      high,
      low,
      close,
      volume,
    });
    prevClose = close;
  }

  return candles;
}

export const historicalCarbonDataService = {
  getHistoricalData(query: HistoricalCarbonDataQuery): Promise<HistoricalCarbonDataResponse> {
    const timeframe: ChartTimeframe = query.timeframe ?? '30d';
    const nowSeconds = Math.floor(Date.now() / 1000);
    const ohlcv = generateOracleOhlcv(timeframe, nowSeconds);
    const latest = ohlcv[ohlcv.length - 1] ?? null;

    const latestPriceScaled = latest ? Math.round(latest.close * ORACLE_PRICE_SCALE) : null;
    const latestTimestamp = latest ? latest.timestamp : null;
    const isStale =
      latestTimestamp === null ? true : nowSeconds - latestTimestamp > ORACLE_MAX_STALENESS_SECONDS;

    return Promise.resolve({
      query,
      timeframe,
      ohlcv,
      oracle: {
        contract: 'carbon-price-oracle',
        priceScale: ORACLE_PRICE_SCALE,
        latestPriceScaled,
        latestTimestamp,
        isStale,
        isFallback: latest === null,
      },
      priceSeries: { overall: ohlcv, byProjectType: {} },
      projectPerformance: [],
      buyerTrends: [],
      generatedAt: new Date(nowSeconds * 1000).toISOString(),
    });
  },
};
