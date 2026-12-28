'use client';

import { useCallback, useEffect, useState } from 'react';
import { Layers, Leaf, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useWalletContext } from '@/contexts/WalletContext';
import {
  getFractionalHoldings,
  recombineFractions,
  type FractionalHolding,
  type FractionalPortfolio,
} from '@/lib/api/marketplace';

const EMPTY_PORTFOLIO: FractionalPortfolio = {
  holderId: '',
  holdings: [],
  totals: {
    certificates: 0,
    shares: 0,
    co2Offset: 0,
    valueUsd: 0,
    redeemableCertificates: 0,
  },
};

function formatUsd(value: number): string {
  return value.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatPercent(ratio: number): string {
  return `${Math.round(ratio * 10_000) / 100}%`;
}

export function FractionalPortfolioSection() {
  const { wallet, connect, signTransaction } = useWalletContext();
  const network = wallet?.network ?? 'testnet';
  const holder = wallet?.isConnected && wallet.publicKey ? wallet.publicKey : '';

  const [portfolio, setPortfolio] = useState<FractionalPortfolio>(EMPTY_PORTFOLIO);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyCertificateId, setBusyCertificateId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const loadHoldings = useCallback(async () => {
    if (!holder) {
      setPortfolio(EMPTY_PORTFOLIO);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      setPortfolio(await getFractionalHoldings(holder));
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Unable to load fractional share holdings.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [holder]);

  useEffect(() => {
    void loadHoldings();
  }, [loadHoldings]);

  const handleRecombine = async (holding: FractionalHolding) => {
    setError(null);
    setStatusMessage(null);
    if (!wallet?.isConnected || !wallet.publicKey) {
      setError('Connect the wallet that holds these fractional shares.');
      return;
    }
    if (holding.contract === 'carbon') {
      setError('Carbon fractional positions cannot be recombined into an NFT certificate.');
      return;
    }
    setBusyCertificateId(holding.certificateId);
    try {
      const result = await recombineFractions({
        certificateId: holding.certificateId,
        holderId: wallet.publicKey,
        certificates: 1,
        walletAddress: wallet.publicKey,
        contract: holding.contract,
        network,
        signTransaction,
      });
      setStatusMessage(
        `Redeemed full shares for ${holding.projectName}: NFT certificate ${result.nftTokenId} (${result.sharesBurned} shares burned). Transaction: ${result.txHash}`
      );
      await loadHoldings();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to recombine fractional shares.');
    } finally {
      setBusyCertificateId(null);
    }
  };

  if (!holder) {
    return (
      <Card className="border-dashed border-stellar-blue/30 bg-stellar-blue/5">
        <CardContent className="flex flex-col items-center justify-center px-6 py-10 text-center">
          <Wallet className="mb-3 h-10 w-10 text-stellar-blue" aria-hidden="true" />
          <h2 className="text-xl font-bold">Connect your wallet to view fractional impact</h2>
          <p className="mt-2 max-w-md text-sm text-muted-foreground">
            Track your micro-shares, proportional CO₂ offset, and certificates ready to recombine.
          </p>
          <Button className="mt-4" onClick={() => void connect('freighter', network)}>
            Connect Wallet
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <section aria-labelledby="fractional-portfolio-heading" className="space-y-6">
      <div>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-stellar-green">
          Fractional impact
        </p>
        <h1 id="fractional-portfolio-heading" className="mt-2 text-3xl font-black tracking-tight">
          Micro-share portfolio
        </h1>
        <p className="mt-1 max-w-2xl text-muted-foreground">
          Every micro-sponsorship is tracked as an on-chain fraction. Collect a full set of shares
          to recombine them into the underlying NFT certificate.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}
      {statusMessage && (
        <div
          role="status"
          className="break-all rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          {statusMessage}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Certificates
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="text-2xl font-bold">{portfolio.totals.certificates}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Micro-shares owned
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="text-2xl font-bold">{portfolio.totals.shares}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">CO₂ offset</CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="text-2xl font-bold">{portfolio.totals.co2Offset.toFixed(3)} t</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Portfolio value
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="text-2xl font-bold">{formatUsd(portfolio.totals.valueUsd)}</div>
          </CardContent>
        </Card>
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading fractional holdings…</p>
      ) : portfolio.holdings.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center px-6 py-10 text-center">
            <Layers className="mb-3 h-9 w-9 text-muted-foreground" aria-hidden="true" />
            <h2 className="text-lg font-semibold">No fractional shares yet</h2>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              Buy a $5–$25 micro-share from the marketplace to start building a fractional impact
              portfolio.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {portfolio.holdings.map((holding) => (
            <Card key={holding.certificateId}>
              <CardContent className="space-y-3 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-mono text-muted-foreground">
                      {holding.certificateId}
                    </div>
                    <h3 className="text-lg font-bold">{holding.projectName}</h3>
                    <p className="text-sm text-muted-foreground">
                      {holding.projectType}
                      {holding.region ? ` · ${holding.region}` : ''}
                    </p>
                  </div>
                  <span className="whitespace-nowrap rounded-full bg-muted px-3 py-1 text-xs font-medium">
                    {formatPercent(holding.ownershipRatio)}
                  </span>
                </div>

                <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <div
                    className="h-full rounded-full bg-emerald-600"
                    style={{
                      width: `${Math.min(100, Math.max(0, holding.ownershipRatio * 100))}%`,
                    }}
                  />
                </div>

                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-muted-foreground">Shares</dt>
                    <dd className="font-semibold">
                      {holding.shares} / {holding.totalShares}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">CO₂ offset</dt>
                    <dd className="font-semibold">{holding.co2Offset.toFixed(3)} t</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Value</dt>
                    <dd className="font-semibold">{formatUsd(holding.valueUsd)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Acquired</dt>
                    <dd className="font-semibold">
                      {new Date(holding.acquiredAt).toLocaleDateString()}
                    </dd>
                  </div>
                </dl>

                {holding.contract === 'impact-certificate' && holding.redeemable ? (
                  <Button
                    className="w-full"
                    disabled={busyCertificateId === holding.certificateId}
                    onClick={() => void handleRecombine(holding)}
                  >
                    <Leaf className="h-4 w-4" aria-hidden="true" />
                    {busyCertificateId === holding.certificateId
                      ? 'Recombining…'
                      : 'Recombine & Redeem NFT'}
                  </Button>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {holding.contract === 'impact-certificate'
                      ? `Collect ${holding.totalShares - holding.shares} more share${holding.totalShares - holding.shares === 1 ? '' : 's'} to recombine this certificate.`
                      : 'Carbon credit fractions are retired against your footprint instead of redeemed as an NFT.'}
                  </p>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </section>
  );
}
