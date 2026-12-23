'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  FALLBACK_PAYOUT_RATES,
  PAYOUT_CURRENCIES,
  estimatePayout,
  formatPayoutAmount,
  type PayoutCurrency,
  type PayoutRateSource,
} from '@/lib/currency/payout-estimator';

export interface PayoutRatesResponse {
  rates: Record<PayoutCurrency, number>;
  source: PayoutRateSource;
}

export interface PayoutEstimatorProps {
  /** Credits available to cash out; pre-fills the amount input. */
  initialCredits?: number;
  /** USD value of one credit. Defaults to 1. */
  creditUsdValue?: number;
  /** Optional off-ramp fee percent shown in the breakdown. */
  feePercent?: number;
  /** Injectable for tests/storybook; defaults to the payout-rates API. */
  fetchRates?: () => Promise<PayoutRatesResponse>;
}

async function defaultFetchRates(): Promise<PayoutRatesResponse> {
  const res = await fetch('/api/currency/payout-rates');
  if (!res.ok) {
    throw new Error(`Rate request failed (${res.status})`);
  }
  const data = (await res.json()) as PayoutRatesResponse;
  return data;
}

/**
 * Conversion preview: estimated NGN/KES value of earned reward credits.
 * Rates are fiat reference rates (see lib/currency/payout-estimator.ts),
 * so the result is always labelled an estimate, with the rate source
 * (live vs fallback) shown to the user.
 */
export default function PayoutEstimator({
  initialCredits = 0,
  creditUsdValue = 1,
  feePercent = 0,
  fetchRates = defaultFetchRates,
}: PayoutEstimatorProps) {
  const [creditsInput, setCreditsInput] = useState(String(initialCredits));
  const [currency, setCurrency] = useState<PayoutCurrency>('NGN');
  const [rates, setRates] = useState<Record<PayoutCurrency, number> | null>(null);
  const [source, setSource] = useState<PayoutRateSource>('fallback');
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    fetchRates()
      .then((data) => {
        if (cancelled) return;
        setRates(data.rates);
        setSource(data.source);
        setStatus('ready');
      })
      .catch(() => {
        if (cancelled) return;
        // Keep the widget usable on fallback rates, but say so.
        setRates(FALLBACK_PAYOUT_RATES);
        setSource('fallback');
        setStatus('error');
      });
    return () => {
      cancelled = true;
    };
    // fetchRates is expected to be stable (module default or test stub).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const credits = Number(creditsInput);
  const creditsValid = creditsInput.trim() !== '' && Number.isFinite(credits) && credits >= 0;

  const estimate = useMemo(() => {
    if (!rates || !creditsValid) return null;
    try {
      return estimatePayout({
        credits,
        creditUsdValue,
        currency,
        ratePerUsd: rates[currency],
        feePercent,
      });
    } catch {
      return null;
    }
  }, [rates, creditsValid, credits, creditUsdValue, currency, feePercent]);

  return (
    <section
      aria-labelledby="payout-estimator-heading"
      className="rounded-lg border border-border p-4"
    >
      <h2 id="payout-estimator-heading" className="text-lg font-semibold mb-3">
        Payout estimate
      </h2>

      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col gap-1 text-sm">
          Reward credits
          <input
            type="number"
            min="0"
            step="any"
            inputMode="decimal"
            value={creditsInput}
            onChange={(e) => setCreditsInput(e.target.value)}
            aria-invalid={!creditsValid}
            className="rounded-md border border-border bg-background px-3 py-2"
          />
        </label>

        <label className="flex flex-col gap-1 text-sm">
          Currency
          <select
            value={currency}
            onChange={(e) => setCurrency(e.target.value as PayoutCurrency)}
            className="rounded-md border border-border bg-background px-3 py-2"
          >
            {Object.values(PAYOUT_CURRENCIES).map((config) => (
              <option key={config.code} value={config.code}>
                {config.code} — {config.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {!creditsValid && (
        <p role="alert" className="mt-3 text-sm text-red-600">
          Enter a credit amount of 0 or more.
        </p>
      )}

      {status === 'loading' && (
        <p role="status" className="mt-3 text-sm text-muted-foreground">
          Loading exchange rates…
        </p>
      )}

      {status === 'error' && (
        <p role="alert" className="mt-3 text-sm text-amber-600">
          Could not load live rates — showing an estimate using fallback rates.
        </p>
      )}

      {estimate && status !== 'loading' && (
        <div className="mt-4" aria-live="polite">
          <p className="text-2xl font-bold">
            ≈ {formatPayoutAmount(estimate.localAmount, currency)}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {estimate.credits} credits ≈ ${estimate.netUsd.toFixed(2)} USD
            {feePercent > 0 ? ` after a ${feePercent}% fee` : ''} at{' '}
            {estimate.ratePerUsd.toLocaleString()} {currency}/USD (
            {source === 'live' ? 'live reference rate' : 'fallback rate'}). Estimate only — the
            actual payout depends on the off-ramp rate at withdrawal.
          </p>
        </div>
      )}

      {creditsValid && credits === 0 && status !== 'loading' && (
        <p className="mt-3 text-sm text-muted-foreground">
          Enter your earned credits to preview their local-currency value.
        </p>
      )}
    </section>
  );
}
