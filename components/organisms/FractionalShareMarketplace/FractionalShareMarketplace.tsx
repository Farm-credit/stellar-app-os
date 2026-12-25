'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Leaf, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useWalletContext } from '@/contexts/WalletContext';
import {
  FRACTIONAL_SHARES_PER_CERTIFICATE,
  MICRO_SHARE_MAX_USD,
  MICRO_SHARE_MIN_USD,
  getFractionalPlots,
  purchaseMicroShares,
  type FractionalSharePlot,
} from '@/lib/api/marketplace';

function formatUsd(value: number): string {
  return value.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function ticketBounds(plot: FractionalSharePlot): { min: number; max: number } {
  if (plot.pricePerShareUsd <= 0) return { min: 1, max: 0 };
  return {
    min: Math.max(1, Math.ceil(MICRO_SHARE_MIN_USD / plot.pricePerShareUsd)),
    max: Math.min(plot.availableShares, Math.floor(MICRO_SHARE_MAX_USD / plot.pricePerShareUsd)),
  };
}

function contractLabel(plot: FractionalSharePlot): string {
  return plot.contract === 'impact-certificate' ? 'Impact certificate' : 'Carbon credit block';
}

export function FractionalShareMarketplace({ showHeader = true }: { showHeader?: boolean }) {
  const { wallet, connect, signTransaction } = useWalletContext();
  const network = wallet?.network ?? 'testnet';
  const isConnected = Boolean(wallet?.isConnected && wallet.publicKey);

  const [plots, setPlots] = useState<FractionalSharePlot[]>([]);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const loadPlots = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const next = await getFractionalPlots();
      setPlots(next);
      setQuantities((current) => {
        const nextQuantities: Record<string, number> = {};
        for (const plot of next) {
          const bounds = ticketBounds(plot);
          const existing = current[plot.certificateId];
          nextQuantities[plot.certificateId] =
            existing && existing >= bounds.min && existing <= bounds.max ? existing : bounds.min;
        }
        return nextQuantities;
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load fractional plots.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPlots();
  }, [loadPlots]);

  const totalMicroShares = useMemo(
    () =>
      plots.reduce((sum, plot) => sum + Math.max(0, plot.totalShares - plot.availableShares), 0),
    [plots]
  );

  const handleBuy = async (plot: FractionalSharePlot) => {
    setError(null);
    setSuccessMessage(null);
    if (!wallet?.isConnected || !wallet.publicKey) {
      setError('Connect your Stellar wallet to buy micro-shares.');
      return;
    }
    const shares = quantities[plot.certificateId] ?? ticketBounds(plot).min;
    const totalUsd = shares * plot.pricePerShareUsd;
    if (totalUsd < MICRO_SHARE_MIN_USD || totalUsd > MICRO_SHARE_MAX_USD) {
      setError(
        `Micro-sponsorships must stay between ${formatUsd(MICRO_SHARE_MIN_USD)} and ${formatUsd(MICRO_SHARE_MAX_USD)}.`
      );
      return;
    }

    setBusyId(plot.certificateId);
    try {
      const result = await purchaseMicroShares({
        certificateId: plot.certificateId,
        buyerId: wallet.publicKey,
        shares,
        walletAddress: wallet.publicKey,
        network,
        signTransaction,
      });
      setSuccessMessage(
        `Purchased ${result.shares} micro-share${result.shares === 1 ? '' : 's'} of ${plot.projectName} for ${formatUsd(result.totalUsd)}. Transaction: ${result.txHash}`
      );
      await loadPlots();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to complete the purchase.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {showHeader && (
        <div className="flex flex-col gap-4 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-6 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-900/60 dark:bg-emerald-950/30">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
              <Leaf className="h-4 w-4" aria-hidden="true" />
              Fractional impact marketplace
            </div>
            <h3 className="mt-1 text-2xl font-bold tracking-tight">
              Own a piece of a verified impact certificate
            </h3>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              Buy {formatUsd(MICRO_SHARE_MIN_USD)}–{formatUsd(MICRO_SHARE_MAX_USD)} micro-shares
              with your Stellar wallet. Each certificate is split into{' '}
              {FRACTIONAL_SHARES_PER_CERTIFICATE} shares; collect all of them to recombine the
              underlying NFT certificate.
            </p>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-background px-4 py-3 text-center dark:border-emerald-900/60">
            <div className="text-xs uppercase text-muted-foreground">Shares issued</div>
            <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-300">
              {totalMicroShares.toLocaleString()}
            </div>
          </div>
        </div>
      )}

      {!isConnected && (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-border p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Wallet className="h-4 w-4" aria-hidden="true" />
            Connect a Stellar wallet to sign micro-share purchases.
          </div>
          <Button size="sm" onClick={() => void connect('freighter', network)}>
            Connect Wallet
          </Button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}
      {successMessage && (
        <div
          role="status"
          className="break-all rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          {successMessage}
        </div>
      )}

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading fractional certificates…</p>
      ) : plots.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No fractional certificates are available right now.
        </p>
      ) : (
        <div className="grid gap-6 md:grid-cols-2">
          {plots.map((plot) => {
            const bounds = ticketBounds(plot);
            const selectedShares = quantities[plot.certificateId] ?? bounds.min;
            const totalUsd = selectedShares * plot.pricePerShareUsd;
            const soldPercent =
              plot.totalShares > 0
                ? Math.round(((plot.totalShares - plot.availableShares) / plot.totalShares) * 100)
                : 0;
            const ticketValid =
              Number.isInteger(selectedShares) &&
              selectedShares >= bounds.min &&
              selectedShares <= bounds.max;
            const soldOut = bounds.max < 1;

            return (
              <article
                key={plot.certificateId}
                className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-mono text-muted-foreground">
                      {plot.certificateId}
                    </div>
                    <h4 className="text-lg font-bold">{plot.projectName}</h4>
                    <p className="text-sm text-muted-foreground">
                      {plot.projectType}
                      {plot.region ? ` · ${plot.region}` : ''}
                    </p>
                  </div>
                  <span className="whitespace-nowrap rounded-full bg-muted px-3 py-1 text-xs font-medium">
                    {contractLabel(plot)}
                  </span>
                </div>

                {plot.description && (
                  <p className="text-sm text-muted-foreground">{plot.description}</p>
                )}

                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-muted-foreground">Price per share</dt>
                    <dd className="font-semibold">{formatUsd(plot.pricePerShareUsd)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">CO₂ per share</dt>
                    <dd className="font-semibold">{plot.co2PerShare} t</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Shares available</dt>
                    <dd className="font-semibold">
                      {plot.availableShares} / {plot.totalShares}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Micro-share ticket</dt>
                    <dd className="font-semibold">
                      {soldOut
                        ? 'Sold out'
                        : `${formatUsd(bounds.min * plot.pricePerShareUsd)}–${formatUsd(bounds.max * plot.pricePerShareUsd)}`}
                    </dd>
                  </div>
                </dl>

                <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <div
                    className="h-full rounded-full bg-emerald-600"
                    style={{ width: `${Math.min(100, Math.max(0, soldPercent))}%` }}
                  />
                </div>

                <div className="flex flex-wrap items-end gap-3">
                  <label className="flex flex-col gap-1 text-sm">
                    <span className="text-muted-foreground">Shares to buy</span>
                    <input
                      type="number"
                      min={bounds.min}
                      max={Math.max(bounds.min, bounds.max)}
                      step={1}
                      value={selectedShares}
                      disabled={soldOut || busyId === plot.certificateId}
                      aria-label={`Shares to buy for ${plot.projectName}`}
                      onChange={(event) => {
                        const parsed = Number.parseInt(event.target.value, 10);
                        setQuantities((current) => ({
                          ...current,
                          [plot.certificateId]: Number.isNaN(parsed) ? bounds.min : parsed,
                        }));
                      }}
                      className="w-24 rounded-lg border border-input bg-background px-3 py-2 text-sm"
                    />
                  </label>
                  <div className="text-sm">
                    <span className="text-muted-foreground">Total: </span>
                    <span className="font-semibold">{formatUsd(totalUsd)}</span>
                  </div>
                  <Button
                    className="ml-auto"
                    disabled={
                      !isConnected || soldOut || !ticketValid || busyId === plot.certificateId
                    }
                    onClick={() => void handleBuy(plot)}
                    aria-label={`Buy ${selectedShares} ${selectedShares === 1 ? 'share' : 'shares'} of ${plot.projectName}`}
                  >
                    {busyId === plot.certificateId
                      ? 'Submitting…'
                      : soldOut
                        ? 'Sold out'
                        : `Buy ${selectedShares} share${selectedShares === 1 ? '' : 's'}`}
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
