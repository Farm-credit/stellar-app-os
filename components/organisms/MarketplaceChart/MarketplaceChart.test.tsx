import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MarketplaceChart } from './MarketplaceChart';
import type { OhlcvCandle } from '@/lib/services/historicalCarbonDataService';

const SAMPLE_CANDLES: OhlcvCandle[] = [
  {
    timestamp: 1700000000,
    label: '2026-12-01',
    open: 22.5,
    high: 24.0,
    low: 21.8,
    close: 23.4,
    volume: 1250,
  },
  {
    timestamp: 1700086400,
    label: '2026-12-02',
    open: 23.4,
    high: 25.1,
    low: 23.0,
    close: 24.8,
    volume: 2400,
  },
];

describe('MarketplaceChart', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('switches timeframes and fetches /api/carbon/historical with the selected timeframe', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        timeframe: '30d',
        ohlcv: SAMPLE_CANDLES,
        oracle: {
          contract: 'carbon-price-oracle',
          priceScale: 1_000_000,
          latestPriceScaled: 24_800_000,
          latestTimestamp: 1700086400,
          isStale: false,
          isFallback: false,
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<MarketplaceChart initialTimeframe="7d" initialCandles={SAMPLE_CANDLES} />);

    const btn30d = screen.getByRole('button', { name: '30D' });
    fireEvent.click(btn30d);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/carbon/historical?timeframe=30d',
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
    expect(btn30d).toHaveAttribute('aria-pressed', 'true');
  });

  it('displays OHLC price and traded volume tooltip on candlestick hover/focus', () => {
    render(<MarketplaceChart initialTimeframe="7d" initialCandles={SAMPLE_CANDLES} />);

    const secondCandle = screen.getByTestId('candle-1');
    fireEvent.mouseEnter(secondCandle);

    const tooltip = screen.getByTestId('ohlcv-tooltip');
    expect(tooltip).toHaveTextContent('2026-12-02');
    expect(tooltip).toHaveTextContent('$23.40');
    expect(tooltip).toHaveTextContent('$25.10');
    expect(tooltip).toHaveTextContent('$23.00');
    expect(tooltip).toHaveTextContent('$24.80');
    expect(tooltip).toHaveTextContent('2.4K tCO2e');
  });

  it('gracefully renders empty state when oracle returns no intervals', () => {
    render(<MarketplaceChart initialTimeframe="24h" initialCandles={[]} />);

    expect(screen.getByTestId('marketplace-chart-empty')).toBeInTheDocument();
    expect(
      screen.getByText(/No oracle price intervals available for this timeframe/i),
    ).toBeInTheDocument();
  });

  it('gracefully handles sparse flat single-tick oracle intervals without NaN coordinates', () => {
    const sparseCandle: OhlcvCandle[] = [
      {
        timestamp: 1700000000,
        label: '12:00 UTC',
        open: 25.0,
        high: 25.0,
        low: 25.0,
        close: 25.0,
        volume: 0,
        isSparse: true,
      },
    ];

    const { container } = render(
      <MarketplaceChart initialTimeframe="24h" initialCandles={sparseCandle} />,
    );

    expect(screen.getByText(/Sparse oracle intervals/i)).toBeInTheDocument();
    const candleEl = screen.getByTestId('candle-0');
    fireEvent.focus(candleEl);
    expect(screen.getByTestId('ohlcv-tooltip')).toHaveTextContent('Single-tick interval');

    // Ensure no SVG element has NaN coordinates
    const svgHtml = container.querySelector('svg')?.innerHTML ?? '';
    expect(svgHtml).not.toContain('NaN');
  });
});
