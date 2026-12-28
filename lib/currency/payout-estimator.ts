/**
 * Local-currency (NGN/KES) payout estimation for earned reward credits.
 *
 * Rate source: the `/api/currency/payout-rates` route fetches USD rates
 * from exchangerate-api.com (the same provider `getLiveExchangeRates`
 * already uses for checkout currencies) and extracts NGN/KES. This is a
 * fiat reference rate, NOT a Stellar DEX or P2P quote: there is no
 * liquid on-chain NGN/KES market to quote against, so the widget labels
 * every figure an estimate and shows whether the rate is live or the
 * static fallback below. Actual payout amounts depend on the off-ramp
 * rate at withdrawal time.
 */

export type PayoutCurrency = 'NGN' | 'KES';

export interface PayoutCurrencyConfig {
  code: PayoutCurrency;
  name: string;
  locale: string;
}

export const PAYOUT_CURRENCIES: Record<PayoutCurrency, PayoutCurrencyConfig> = {
  NGN: { code: 'NGN', name: 'Nigerian Naira', locale: 'en-NG' },
  KES: { code: 'KES', name: 'Kenyan Shilling', locale: 'en-KE' },
};

/**
 * Indicative fallback rates per 1 USD, used only when the live rate
 * fetch fails. Deliberately labelled as fallback in the UI so nobody
 * mistakes them for a quote.
 */
export const FALLBACK_PAYOUT_RATES: Record<PayoutCurrency, number> = {
  NGN: 1550,
  KES: 129,
};

export type PayoutRateSource = 'live' | 'fallback';

export interface ResolvedPayoutRate {
  currency: PayoutCurrency;
  /** Local currency units per 1 USD. */
  ratePerUsd: number;
  source: PayoutRateSource;
}

function isUsableRate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** Pick a live rate when present and sane, otherwise the fallback. */
export function resolvePayoutRate(
  currency: PayoutCurrency,
  liveRates?: Partial<Record<PayoutCurrency, unknown>> | null
): ResolvedPayoutRate {
  const live = liveRates?.[currency];
  if (isUsableRate(live)) {
    return { currency, ratePerUsd: live, source: 'live' };
  }
  return { currency, ratePerUsd: FALLBACK_PAYOUT_RATES[currency], source: 'fallback' };
}

export interface PayoutEstimateInput {
  /** Earned reward credits being cashed out. */
  credits: number;
  /** USD value of one credit. Defaults to 1 (USD-denominated credits). */
  creditUsdValue?: number;
  currency: PayoutCurrency;
  /** Local currency units per 1 USD; must be positive. */
  ratePerUsd: number;
  /** Optional off-ramp fee, 0-100 percent. Defaults to 0. */
  feePercent?: number;
}

export interface PayoutEstimate {
  currency: PayoutCurrency;
  credits: number;
  grossUsd: number;
  feeUsd: number;
  netUsd: number;
  ratePerUsd: number;
  /** Estimated local-currency amount, rounded to 2dp. */
  localAmount: number;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function estimatePayout(input: PayoutEstimateInput): PayoutEstimate {
  const { credits, currency, ratePerUsd } = input;
  const creditUsdValue = input.creditUsdValue ?? 1;
  const feePercent = input.feePercent ?? 0;

  if (!Number.isFinite(credits) || credits < 0) {
    throw new RangeError('credits must be a finite number >= 0');
  }
  if (!Number.isFinite(creditUsdValue) || creditUsdValue < 0) {
    throw new RangeError('creditUsdValue must be a finite number >= 0');
  }
  if (!isUsableRate(ratePerUsd)) {
    throw new RangeError('ratePerUsd must be a finite number > 0');
  }
  if (!Number.isFinite(feePercent) || feePercent < 0 || feePercent > 100) {
    throw new RangeError('feePercent must be between 0 and 100');
  }

  const grossUsd = credits * creditUsdValue;
  const feeUsd = grossUsd * (feePercent / 100);
  const netUsd = grossUsd - feeUsd;

  return {
    currency,
    credits,
    grossUsd: round2(grossUsd),
    feeUsd: round2(feeUsd),
    netUsd: round2(netUsd),
    ratePerUsd,
    localAmount: round2(netUsd * ratePerUsd),
  };
}

export function formatPayoutAmount(amount: number, currency: PayoutCurrency): string {
  const config = PAYOUT_CURRENCIES[currency];
  try {
    return new Intl.NumberFormat(config.locale, {
      style: 'currency',
      currency: config.code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${config.code} ${amount.toFixed(2)}`;
  }
}
