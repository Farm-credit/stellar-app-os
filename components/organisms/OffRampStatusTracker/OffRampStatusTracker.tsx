'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/atoms/Button';
import { Text } from '@/components/atoms/Text';
import type { FarmerPayoutRecord } from '@/lib/farmers/paymentProcessing';
import type {
  OffRampStepState,
  OffRampTracker,
  OffRampTrackerStatus,
} from '@/lib/stellar/offramp-tracker';

const CURRENCIES = ['NGN', 'KES', 'GHS'] as const;
type TrackerCurrency = (typeof CURRENCIES)[number];

interface PayoutDetailResponse {
  success: boolean;
  payout?: FarmerPayoutRecord;
  tracker?: OffRampTracker;
  error?: string;
}

interface PayoutListResponse {
  success: boolean;
  payouts?: FarmerPayoutRecord[];
  error?: string;
}

const STEP_STYLES: Record<OffRampStepState, string> = {
  complete: 'border-stellar-green bg-stellar-green/10 text-stellar-green',
  active: 'border-stellar-blue bg-stellar-blue/10 text-stellar-blue',
  failed: 'border-red-500 bg-red-500/10 text-red-600',
  pending: 'border-border bg-muted text-muted-foreground',
};

const STEP_ICON: Record<OffRampStepState, string> = {
  complete: '✓',
  active: '●',
  failed: '!',
  pending: '○',
};

const STATUS_BADGE: Record<OffRampTrackerStatus, string> = {
  pending_kyc: 'bg-amber-500/10 text-amber-700 border-amber-500/30',
  pending_transfer: 'bg-stellar-cyan/10 text-stellar-navy border-stellar-cyan/30',
  processing: 'bg-stellar-blue/10 text-stellar-blue border-stellar-blue/30',
  settled: 'bg-stellar-green/10 text-stellar-green border-stellar-green/30',
  failed: 'bg-red-500/10 text-red-600 border-red-500/30',
  refunded: 'bg-stellar-purple/10 text-stellar-purple border-stellar-purple/30',
};

export interface OffRampStatusTrackerProps {
  initialPayoutId?: string;
}

export function OffRampStatusTracker({ initialPayoutId }: OffRampStatusTrackerProps) {
  const [currency, setCurrency] = useState<TrackerCurrency>('NGN');
  const [payoutId, setPayoutId] = useState<string | undefined>(initialPayoutId);
  const [payout, setPayout] = useState<FarmerPayoutRecord | null>(null);
  const [tracker, setTracker] = useState<OffRampTracker | null>(null);
  const [payouts, setPayouts] = useState<FarmerPayoutRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (initialPayoutId) return;
    if (typeof window === 'undefined') return;
    const fromQuery = new URLSearchParams(window.location.search).get('payoutId');
    if (fromQuery) setPayoutId(fromQuery);
  }, [initialPayoutId]);

  const loadPayout = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/v2/farmers/payments/${encodeURIComponent(id)}`, {
        cache: 'no-store',
      });
      const data = (await res.json()) as PayoutDetailResponse;
      if (!res.ok || !data.success || !data.payout || !data.tracker) {
        throw new Error(data.error ?? 'Unable to load payout status');
      }
      setPayout(data.payout);
      setTracker(data.tracker);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load payout status');
    }
  }, []);

  const loadList = useCallback(async () => {
    try {
      const res = await fetch('/api/v2/farmers/payments?limit=50', { cache: 'no-store' });
      const data = (await res.json()) as PayoutListResponse;
      if (res.ok && data.success && Array.isArray(data.payouts)) {
        setPayouts(data.payouts);
      }
    } catch {
      // list is optional — detail view still works via payoutId query
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (!payoutId) return;
    void loadPayout(payoutId);
    const interval = window.setInterval(() => {
      void loadPayout(payoutId);
    }, 5000);
    return () => window.clearInterval(interval);
  }, [payoutId, loadPayout]);

  const matchingPayouts = useMemo(
    () => payouts.filter((p) => p.targetCurrency === currency),
    [payouts, currency]
  );

  const handleRetry = async () => {
    if (!payout) return;
    setBusy(true);
    setActionMessage(null);
    try {
      const res = await fetch(
        `/api/v2/farmers/payments/${encodeURIComponent(payout.id)}/retry`,
        { method: 'POST' }
      );
      const data = (await res.json()) as PayoutDetailResponse & { message?: string };
      if (!res.ok || !data.success) {
        throw new Error(data.error ?? 'Retry failed');
      }
      setActionMessage(data.message ?? 'Retry submitted');
      await loadPayout(payout.id);
    } catch (err) {
      setActionMessage(err instanceof Error ? err.message : 'Retry failed');
    } finally {
      setBusy(false);
    }
  };

  const handleEscalate = async () => {
    if (!payout) return;
    setBusy(true);
    setActionMessage(null);
    try {
      const res = await fetch(
        `/api/v2/farmers/payments/${encodeURIComponent(payout.id)}/escalate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ note: 'Farmer requested help from off-ramp tracker' }),
        }
      );
      const data = (await res.json()) as PayoutDetailResponse & { message?: string };
      if (!res.ok || !data.success) {
        throw new Error(data.error ?? 'Escalation failed');
      }
      setActionMessage(data.message ?? 'Escalated to support');
      await loadPayout(payout.id);
    } catch (err) {
      setActionMessage(err instanceof Error ? err.message : 'Escalation failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
      <header className="space-y-1">
        <Text as="h1" variant="h2">
          Off-ramp status
        </Text>
        <Text variant="muted">
          Track your USDC to local currency payout in real time across NGN, KES and GHS.
        </Text>
      </header>

      <div className="flex gap-2" role="tablist" aria-label="Off-ramp currency">
        {CURRENCIES.map((c) => (
          <button
            key={c}
            type="button"
            role="tab"
            aria-selected={currency === c}
            onClick={() => setCurrency(c)}
            className={`rounded-lg border px-4 py-2 text-sm font-medium transition ${
              currency === c
                ? 'border-stellar-blue bg-stellar-blue text-white'
                : 'border-border bg-card hover:bg-muted'
            }`}
          >
            {c}
          </button>
        ))}
      </div>

      {!payoutId && (
        <div className="space-y-3 rounded-2xl border border-border bg-card p-4">
          <Text as="h2" variant="h4">
            Your {currency} payouts
          </Text>
          {matchingPayouts.length === 0 ? (
            <Text variant="muted">
              No payouts found yet. Once a payout is initiated it will appear here.
            </Text>
          ) : (
            <ul className="space-y-2">
              {matchingPayouts.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => setPayoutId(p.id)}
                    className="flex w-full items-center justify-between rounded-lg border border-border px-3 py-2 text-left hover:bg-muted"
                  >
                    <span>
                      <span className="font-medium">{p.farmerName}</span>{' '}
                      <span className="text-sm text-muted-foreground">
                        {p.sourceAmount} {p.sourceCurrency} → {p.targetAmount}{' '}
                        {p.targetCurrency}
                      </span>
                    </span>
                    <span className="text-xs uppercase text-muted-foreground">{p.status}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {payoutId && (
        <div>
          <Button
            variant="outline"
            size="sm"
            className="mb-3"
            onClick={() => {
              setPayoutId(undefined);
              setPayout(null);
              setTracker(null);
              setActionMessage(null);
            }}
          >
            ← All payouts
          </Button>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600">
          {error}
        </p>
      )}

      {payout && tracker && (
        <div className="space-y-5 rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <Text as="h2" variant="h4">
                {payout.sourceAmount} {payout.sourceCurrency} → {payout.targetAmount}{' '}
                {payout.targetCurrency}
              </Text>
              <Text variant="muted">
                {payout.farmerName} · {payout.destinationSummary}
              </Text>
            </div>
            <span
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${STATUS_BADGE[tracker.status]}`}
            >
              {tracker.label}
            </span>
          </div>

          {tracker.message && (
            <p className="rounded-lg bg-muted p-3 text-sm">{tracker.message}</p>
          )}

          <ol className="space-y-3" aria-label="Off-ramp progress">
            {tracker.steps.map((step) => (
              <li key={step.key} className="flex items-start gap-3">
                <span
                  aria-label={step.state}
                  className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${STEP_STYLES[step.state]}`}
                >
                  {STEP_ICON[step.state]}
                </span>
                <div>
                  <p className="font-medium">{step.label}</p>
                  <p className="text-sm text-muted-foreground">{step.description}</p>
                </div>
              </li>
            ))}
          </ol>

          {tracker.actions.length > 0 && (
            <div className="space-y-2 rounded-xl border border-red-500/30 bg-red-500/5 p-4">
              <Text as="h3" variant="h4">
                What would you like to do?
              </Text>
              <div className="flex flex-wrap gap-2">
                {tracker.actions.map((action) => (
                  <Button
                    key={action.type}
                    size="sm"
                    variant={action.type === 'retry' ? 'default' : 'outline'}
                    disabled={busy}
                    onClick={action.type === 'retry' ? handleRetry : handleEscalate}
                  >
                    {action.label}
                  </Button>
                ))}
              </div>
              <ul className="space-y-1 text-sm text-muted-foreground">
                {tracker.actions.map((action) => (
                  <li key={action.type}>
                    <span className="font-medium">{action.label}:</span> {action.description}
                  </li>
                ))}
              </ul>
              {payout.escalated && (
                <p className="text-sm text-stellar-purple">
                  Support escalation opened: {payout.escalationNote}
                </p>
              )}
            </div>
          )}

          {actionMessage && (
            <p role="status" className="text-sm font-medium text-stellar-blue">
              {actionMessage}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

export default OffRampStatusTracker;
