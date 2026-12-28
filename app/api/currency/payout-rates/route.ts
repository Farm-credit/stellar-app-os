import { NextResponse } from 'next/server';
import {
  FALLBACK_PAYOUT_RATES,
  resolvePayoutRate,
  type PayoutCurrency,
} from '@/lib/currency/payout-estimator';

/**
 * NGN/KES reference rates per 1 USD for the payout estimator widget.
 *
 * Source: exchangerate-api.com USD table (same provider as
 * /api/currency/rates). This is a fiat reference rate, not a Stellar
 * DEX/P2P quote — no liquid on-chain NGN/KES market exists to quote.
 * On any fetch/parse failure the static fallback rates are returned
 * with `source: 'fallback'` so the UI can label them as indicative.
 */
export async function GET() {
  let liveRates: Partial<Record<PayoutCurrency, unknown>> | null = null;

  try {
    const res = await fetch('https://api.exchangerate-api.com/v4/latest/USD', {
      next: { revalidate: 600 },
    });
    if (res.ok) {
      const data = (await res.json()) as { rates?: Record<string, unknown> };
      liveRates = { NGN: data.rates?.NGN, KES: data.rates?.KES };
    }
  } catch {
    // Fall through to static fallback rates below.
  }

  const ngn = resolvePayoutRate('NGN', liveRates);
  const kes = resolvePayoutRate('KES', liveRates);
  const source = ngn.source === 'live' && kes.source === 'live' ? 'live' : 'fallback';

  return NextResponse.json(
    {
      success: true,
      baseCurrency: 'USD',
      rates: { NGN: ngn.ratePerUsd, KES: kes.ratePerUsd },
      fallbackRates: FALLBACK_PAYOUT_RATES,
      source,
      fetchedAt: new Date().toISOString(),
    },
    {
      headers: {
        'Cache-Control': 'public, s-maxage=600, stale-while-revalidate=1200',
      },
    }
  );
}
