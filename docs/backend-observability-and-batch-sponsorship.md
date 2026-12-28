# Backend observability and batch sponsorship

## Structured logs and trace context

Backend operations can use `withObservability` from `lib/observability.ts` to create a server span, continue an incoming W3C `traceparent`/`tracestate`, bind a request ID through `AsyncLocalStorage`, and emit `request.started`, `request.completed`, or `request.failed` JSON logs. `lib/logger.ts` includes `txId`, `traceId`, and `spanId` in every structured entry. Sensitive fields remain redacted before they reach Winston transports.

```ts
return withObservability(
  { method: request.method, route: '/api/example', headers: request.headers },
  async () => NextResponse.json({ ok: true }),
  { logger }
);
```

The application should register an OpenTelemetry Node SDK/exporter at process startup when exporting spans. The wrapper remains safe in local development and tests because the OpenTelemetry API uses its no-op provider until a service configures a provider.

Recommended runtime settings are:

- `OTEL_SERVICE_NAME` — service name used by spans; defaults to `SERVICE_NAME` or `harvesta-app`.
- `OTEL_EXPORTER_OTLP_ENDPOINT` — OTLP endpoint configured by the service's OpenTelemetry SDK.
- `LOG_LEVEL` and the existing `LOGSTASH_HOST`/`LOGSTASH_PORT` — structured log routing controls.

Trace and authorization headers are never logged. Responses can call `addTraceHeaders(response)` when downstream propagation is required.

## Batch sponsorship

`contracts/escrow` exposes `batch_sponsor(sponsor, requests, total_amount)`. Each `SponsorshipRequest` contains `planter`, `tree_id`, `token`, and `amount`. The method requires sponsor authorization, accepts up to 64 requests, requires one token for the batch, checks that `total_amount` exactly equals the checked sum of request amounts, performs one token transfer, and returns the ordered tree IDs. Soroban transaction atomicity ensures no records or funds remain changed when any validation or storage operation fails.

## Verifier staking lockups

`contracts/verifier-staking` exposes `lock_stake(verifier, amount, lockup_seconds)`, `reward_multiplier_bps`, `calculate_reward`, and `get_lockup`. The multiplier increases linearly from 1.0x to a capped 2.5x at 365 days. Active lockups are persistent storage records with an extended TTL and block `unstake` until their unlock timestamp. A twelve-month lockup returns `25_000` basis points and multiplies a base reward by 2.5.
