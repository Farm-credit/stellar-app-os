'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  ChartTimeframe,
  HistoricalCarbonDataResponse,
  OhlcvCandle,
  OraclePriceMetadata,
} from '@/lib/services/historicalCarbonDataService';

export interface MarketplaceChartProps {
  /** Initial timeframe selection (defaults to '7d') */
  initialTimeframe?: ChartTimeframe;
  /** Optional preloaded candles (useful for testing or SSR hydration) */
  initialCandles?: OhlcvCandle[];
  /** Optional preloaded oracle metadata */
  initialOracle?: OraclePriceMetadata;
  /** Optional custom API endpoint (defaults to '/api/carbon/historical') */
  endpoint?: string;
}

const TIMEFRAMES: readonly { id: ChartTimeframe; label: string }[] = [
  { id: '24h', label: '24H' },
  { id: '7d', label: '7D' },
  { id: '30d', label: '30D' },
  { id: '1y', label: '1Y' },
];

const SVG_WIDTH = 820;
const SVG_HEIGHT = 280;
const PAD_LEFT = 58;
const PAD_RIGHT = 16;
const PAD_TOP = 16;
const PRICE_HEIGHT = 168;
const VOLUME_GAP = 14;
const VOLUME_HEIGHT = 52;
const VOLUME_TOP = PAD_TOP + PRICE_HEIGHT + VOLUME_GAP;
const PLOT_WIDTH = SVG_WIDTH - PAD_LEFT - PAD_RIGHT;

function formatPrice(value: number): string {
  return `$${value.toFixed(2)}`;
}

function formatVolume(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M tCO2e`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K tCO2e`;
  return `${Math.round(value).toLocaleString()} tCO2e`;
}

export function MarketplaceChart({
  initialTimeframe = '7d',
  initialCandles,
  initialOracle,
  endpoint = '/api/carbon/historical',
}: MarketplaceChartProps) {
  const [timeframe, setTimeframe] = useState<ChartTimeframe>(initialTimeframe);
  const [candles, setCandles] = useState<OhlcvCandle[]>(initialCandles ?? []);
  const [oracle, setOracle] = useState<OraclePriceMetadata | null>(initialOracle ?? null);
  const [loading, setLoading] = useState<boolean>(initialCandles === undefined);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [hasInteracted, setHasInteracted] = useState<boolean>(false);

  const fetchHistorical = useCallback(
    async (tf: ChartTimeframe, signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`${endpoint}?timeframe=${encodeURIComponent(tf)}`, { signal });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const json = (await res.json()) as Partial<HistoricalCarbonDataResponse>;
        const nextCandles = Array.isArray(json.ohlcv) ? json.ohlcv : [];
        setCandles(nextCandles);
        setOracle(json.oracle ?? null);
        setActiveIndex(null);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setError('Unable to load carbon oracle price history.');
        setCandles([]);
      } finally {
        setLoading(false);
      }
    },
    [endpoint],
  );

  useEffect(() => {
    if (initialCandles !== undefined && !hasInteracted) {
      return;
    }
    const controller = new AbortController();
    void fetchHistorical(timeframe, controller.signal);
    return () => controller.abort();
  }, [timeframe, fetchHistorical, initialCandles, hasInteracted]);

  const handleTimeframeChange = (tf: ChartTimeframe) => {
    setHasInteracted(true);
    setTimeframe(tf);
  };

  const stats = useMemo(() => {
    if (!candles.length) {
      return null;
    }
    const first = candles[0];
    const last = candles[candles.length - 1];
    const change = last.close - first.open;
    const changePct = first.open > 0 ? (change / first.open) * 100 : 0;
    const totalVolume = candles.reduce((sum, c) => sum + Math.max(0, c.volume), 0);
    const sparseCount = candles.filter((c) => c.isSparse).length;
    return {
      latestClose: last.close,
      change,
      changePct,
      totalVolume,
      sparseCount,
      isSparseSeries: candles.length < 4 || sparseCount > 0,
    };
  }, [candles]);

  const scales = useMemo(() => {
    if (!candles.length) {
      return null;
    }
    const rawMin = Math.min(...candles.map((c) => c.low));
    const rawMax = Math.max(...candles.map((c) => c.high));
    const spread = rawMax - rawMin;
    // Guard against flat / single-point sparse oracle intervals (high === low)
    const padding = spread > 0 ? spread * 0.12 : Math.max(rawMax * 0.05, 0.5);
    const minPrice = Math.max(0, rawMin - padding);
    const maxPrice = rawMax + padding;
    const priceRange = Math.max(maxPrice - minPrice, 0.01);

    const maxVolume = Math.max(...candles.map((c) => Math.max(0, c.volume)), 1);

    const priceToY = (price: number) =>
      PAD_TOP + ((maxPrice - price) / priceRange) * PRICE_HEIGHT;

    const volumeToHeight = (vol: number) =>
      (Math.max(0, vol) / maxVolume) * VOLUME_HEIGHT;

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
      const value = maxPrice - ratio * priceRange;
      return { value, y: PAD_TOP + ratio * PRICE_HEIGHT };
    });

    return { minPrice, maxPrice, maxVolume, priceToY, volumeToHeight, yTicks };
  }, [candles]);

  const activeCandle = activeIndex !== null ? candles[activeIndex] ?? null : null;

  return (
    <section
      aria-label="Carbon credit market price and volume chart"
      className="rounded-3xl border border-border bg-background p-5 sm:p-6"
    >
      {/* Header row */}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight">
              Carbon Credit Price &amp; Volume (OHLCV)
            </h2>
            <span className="rounded-full border border-border px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              Oracle: {oracle?.contract ?? 'carbon-price-oracle'}
            </span>
            {oracle?.isStale && (
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                Stale feed
              </span>
            )}
            {stats?.isSparseSeries && (
              <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-600 dark:text-sky-400">
                Sparse oracle intervals
              </span>
            )}
          </div>

          {stats ? (
            <div className="mt-1 flex flex-wrap items-baseline gap-3 text-sm">
              <span className="text-2xl font-bold tabular-nums">
                {formatPrice(stats.latestClose)}
              </span>
              <span className="text-xs text-muted-foreground">per tCO2e</span>
              <span
                className={`font-medium tabular-nums ${
                  stats.change >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {stats.change >= 0 ? '+' : ''}
                {stats.change.toFixed(2)} ({stats.changePct >= 0 ? '+' : ''}
                {stats.changePct.toFixed(2)}%)
              </span>
              <span className="text-xs text-muted-foreground">
                Vol: <strong className="font-medium text-foreground">{formatVolume(stats.totalVolume)}</strong>
              </span>
            </div>
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">
              Real-time candlestick pricing and traded volume from the Stellar carbon price oracle.
            </p>
          )}
        </div>

        {/* Timeframe switcher */}
        <div
          role="group"
          aria-label="Chart timeframe"
          className="inline-flex self-start rounded-xl border border-border bg-muted/30 p-1"
        >
          {TIMEFRAMES.map((tf) => {
            const isSelected = timeframe === tf.id;
            return (
              <button
                key={tf.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => handleTimeframeChange(tf.id)}
                className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  isSelected
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {tf.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tooltip / Inspector bar */}
      <div
        role="status"
        aria-live="polite"
        data-testid="ohlcv-tooltip"
        className="mb-3 flex min-h-[36px] flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-border/70 bg-muted/20 px-3 py-1.5 text-xs"
      >
        {activeCandle ? (
          <>
            <span className="font-semibold text-foreground">{activeCandle.label}</span>
            <span>
              O: <strong className="tabular-nums">{formatPrice(activeCandle.open)}</strong>
            </span>
            <span>
              H: <strong className="tabular-nums text-emerald-600 dark:text-emerald-400">{formatPrice(activeCandle.high)}</strong>
            </span>
            <span>
              L: <strong className="tabular-nums text-rose-600 dark:text-rose-400">{formatPrice(activeCandle.low)}</strong>
            </span>
            <span>
              C: <strong className="tabular-nums">{formatPrice(activeCandle.close)}</strong>
            </span>
            <span>
              Vol: <strong className="tabular-nums">{formatVolume(activeCandle.volume)}</strong>
            </span>
            {activeCandle.isSparse && (
              <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-600 dark:text-sky-400">
                Single-tick interval
              </span>
            )}
          </>
        ) : (
          <span className="text-muted-foreground">
            Hover or focus any candlestick to inspect OHLC price and traded volume.
          </span>
        )}
      </div>

      {/* Chart viewport */}
      {loading ? (
        <div
          data-testid="marketplace-chart-loading"
          className="flex h-[280px] items-center justify-center rounded-2xl border border-dashed border-border bg-muted/10 text-sm text-muted-foreground"
        >
          Loading oracle OHLCV data...
        </div>
      ) : error ? (
        <div
          data-testid="marketplace-chart-error"
          className="flex h-[280px] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-muted/10 text-sm text-muted-foreground"
        >
          <p>{error}</p>
          <button
            type="button"
            onClick={() => void fetchHistorical(timeframe)}
            className="cursor-pointer rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
          >
            Retry
          </button>
        </div>
      ) : candles.length === 0 || !scales ? (
        <div
          data-testid="marketplace-chart-empty"
          className="flex h-[280px] flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-border bg-muted/10 px-4 text-center"
        >
          <p className="text-sm font-medium text-foreground">
            No oracle price intervals available for this timeframe.
          </p>
          <p className="text-xs text-muted-foreground">
            Try switching to a wider timeframe or wait for the next carbon-price-oracle update.
          </p>
        </div>
      ) : (
        <div className="w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
            role="img"
            aria-label={`Candlestick and volume chart for ${timeframe} timeframe with ${candles.length} intervals`}
            className="h-auto w-full min-w-[540px] select-none"
            onMouseLeave={() => setActiveIndex(null)}
          >
            {/* Horizontal grid lines + price axis labels */}
            {scales.yTicks.map((tick, idx) => (
              <g key={idx}>
                <line
                  x1={PAD_LEFT}
                  x2={SVG_WIDTH - PAD_RIGHT}
                  y1={tick.y}
                  y2={tick.y}
                  stroke="currentColor"
                  strokeOpacity={0.12}
                  strokeDasharray="3 3"
                />
                <text
                  x={PAD_LEFT - 8}
                  y={tick.y + 4}
                  textAnchor="end"
                  fontSize={10}
                  fill="currentColor"
                  opacity={0.6}
                >
                  {formatPrice(tick.value)}
                </text>
              </g>
            ))}

            {/* Divider between price and volume */}
            <line
              x1={PAD_LEFT}
              x2={SVG_WIDTH - PAD_RIGHT}
              y1={VOLUME_TOP - VOLUME_GAP / 2}
              y2={VOLUME_TOP - VOLUME_GAP / 2}
              stroke="currentColor"
              strokeOpacity={0.18}
            />
            <text
              x={PAD_LEFT - 8}
              y={VOLUME_TOP + 10}
              textAnchor="end"
              fontSize={9}
              fill="currentColor"
              opacity={0.55}
            >
              VOL
            </text>

            {/* Candlesticks + Volume bars */}
            {candles.map((candle, index) => {
              const slotWidth = PLOT_WIDTH / Math.max(candles.length, 1);
              const centerX = PAD_LEFT + slotWidth * index + slotWidth / 2;
              const bodyWidth = Math.max(4, Math.min(18, slotWidth * 0.58));

              const isBullish = candle.close >= candle.open;
              const color = isBullish ? '#10b981' : '#f43f5e';
              const isActive = activeIndex === index;

              const highY = scales.priceToY(candle.high);
              const lowY = scales.priceToY(candle.low);
              const openY = scales.priceToY(candle.open);
              const closeY = scales.priceToY(candle.close);
              const bodyTop = Math.min(openY, closeY);
              const bodyHeight = Math.max(2, Math.abs(closeY - openY));

              const volHeight = scales.volumeToHeight(candle.volume);
              const volY = VOLUME_TOP + VOLUME_HEIGHT - volHeight;

              return (
                <g
                  key={`${candle.timestamp}-${index}`}
                  tabIndex={0}
                  role="button"
                  data-testid={`candle-${index}`}
                  aria-label={`${candle.label}: Open ${formatPrice(candle.open)}, High ${formatPrice(candle.high)}, Low ${formatPrice(candle.low)}, Close ${formatPrice(candle.close)}, Volume ${formatVolume(candle.volume)}`}
                  onMouseEnter={() => setActiveIndex(index)}
                  onFocus={() => setActiveIndex(index)}
                  onClick={() => setActiveIndex(index)}
                  className="cursor-pointer outline-none"
                >
                  {/* Hover/focus highlight column */}
                  <rect
                    x={PAD_LEFT + slotWidth * index}
                    y={PAD_TOP}
                    width={slotWidth}
                    height={PRICE_HEIGHT + VOLUME_GAP + VOLUME_HEIGHT}
                    fill="currentColor"
                    fillOpacity={isActive ? 0.08 : 0}
                  />

                  {/* High-Low wick */}
                  <line
                    x1={centerX}
                    x2={centerX}
                    y1={highY}
                    y2={lowY}
                    stroke={color}
                    strokeWidth={1.5}
                    strokeDasharray={candle.isSparse ? '2 2' : undefined}
                  />

                  {/* Open-Close body */}
                  <rect
                    x={centerX - bodyWidth / 2}
                    y={bodyTop}
                    width={bodyWidth}
                    height={bodyHeight}
                    rx={1.5}
                    fill={color}
                    fillOpacity={candle.isSparse ? 0.55 : 0.9}
                    stroke={color}
                    strokeWidth={1}
                  />

                  {/* Traded volume bar */}
                  <rect
                    x={centerX - bodyWidth / 2}
                    y={volY}
                    width={bodyWidth}
                    height={Math.max(1, volHeight)}
                    rx={1}
                    fill={color}
                    fillOpacity={isActive ? 0.75 : 0.35}
                  />
                </g>
              );
            })}

            {/* X-axis start / mid / end labels */}
            {candles.length > 0 && (
              <>
                <text
                  x={PAD_LEFT}
                  y={SVG_HEIGHT - 4}
                  textAnchor="start"
                  fontSize={10}
                  fill="currentColor"
                  opacity={0.6}
                >
                  {candles[0].label}
                </text>
                {candles.length > 2 && (
                  <text
                    x={PAD_LEFT + PLOT_WIDTH / 2}
                    y={SVG_HEIGHT - 4}
                    textAnchor="middle"
                    fontSize={10}
                    fill="currentColor"
                    opacity={0.6}
                  >
                    {candles[Math.floor(candles.length / 2)].label}
                  </text>
                )}
                {candles.length > 1 && (
                  <text
                    x={SVG_WIDTH - PAD_RIGHT}
                    y={SVG_HEIGHT - 4}
                    textAnchor="end"
                    fontSize={10}
                    fill="currentColor"
                    opacity={0.6}
                  >
                    {candles[candles.length - 1].label}
                  </text>
                )}
              </>
            )}
          </svg>
        </div>
      )}
    </section>
  );
}
