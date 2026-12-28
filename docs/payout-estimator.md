# NGN/KES payout estimation calculator

Conversion preview widget showing the estimated local fiat value of
earned reward credits in Nigerian Naira (NGN) or Kenyan Shillings (KES).

## Pieces

- `lib/currency/payout-estimator.ts` — pure conversion logic:
  `estimatePayout()` (credits × USD value, optional fee %, × rate),
  `resolvePayoutRate()` (live-vs-fallback selection), and
  `formatPayoutAmount()` (locale currency formatting).
- `app/api/currency/payout-rates/route.ts` — `GET` returns
  `{ rates: { NGN, KES }, source, fetchedAt }`, rates per 1 USD,
  cached 10 minutes.
- `components/PayoutEstimator.tsx` — client widget with credit-amount
  input, NGN/KES selector, loading state, error/fallback warning,
  empty state, and an accessible (`aria-live`) estimate breakdown.
  Accepts `initialCredits`, `creditUsdValue`, `feePercent`, and an
  injectable `fetchRates` for tests.

## Rate source and fallback

Rates come from exchangerate-api.com's USD table — the same provider
`getLiveExchangeRates()` already uses for checkout currencies. This is
a fiat **reference** rate, not a Stellar DEX or P2P quote: there is no
liquid on-chain NGN/KES market to quote against, and presenting a
reference rate as a DEX quote would mislead users. The widget therefore
labels every figure an estimate and shows whether the rate is live or
the static fallback (`FALLBACK_PAYOUT_RATES` in
`lib/currency/payout-estimator.ts`), which is used only when the live
fetch fails or returns an unusable value. The actual payout depends on
the off-ramp rate at withdrawal time.

If a real P2P/DEX NGN or KES quote source becomes available, swap it in
behind the payout-rates route; the widget and estimator contract do not
change.
