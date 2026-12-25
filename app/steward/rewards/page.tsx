'use client';

import { useCallback, useMemo, useState } from 'react';
import Link from 'next/link';
import { useToast } from '@/contexts/ToastContext';
import { useWalletContext } from '@/contexts/WalletContext';
import { useClaimCredits, useUnlockedCredits } from '@/hooks/useCredits';

const CARBON_ASSET_CODE = 'CARBON';

type ClaimStatus = 'idle' | 'pending' | 'success' | 'error';

function formatCredits(raw: string | undefined): string {
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return '0';
  return numeric.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 7,
  });
}

export default function StewardRewardsPage() {
  const { wallet, connect, signTransaction } = useWalletContext();
  const { toast } = useToast();

  const address = wallet?.publicKey ?? null;
  const isConnected = Boolean(wallet?.isConnected && address);

  const {
    credits,
    isLoading,
    error: loadError,
    refetch,
  } = useUnlockedCredits(address, { signTransaction });
  const { claimCredits, isClaiming } = useClaimCredits(address, { signTransaction });

  const [claimStatus, setClaimStatus] = useState<ClaimStatus>('idle');
  const [claimError, setClaimError] = useState<string | null>(null);
  const [lastTxHash, setLastTxHash] = useState<string | null>(null);

  const currency = credits?.currency ?? CARBON_ASSET_CODE;
  const unlocked = Number(credits?.unlocked ?? '0');
  const hasUnlockedCredits = Number.isFinite(unlocked) && unlocked > 0;

  const canClaim =
    isConnected &&
    Boolean(address) &&
    hasUnlockedCredits &&
    !isLoading &&
    !isClaiming &&
    claimStatus !== 'pending';

  const handleConnect = useCallback(async () => {
    try {
      await connect('freighter');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[steward/rewards] Wallet connection failed: ${message}`);
      toast.error('Wallet connection failed', message);
    }
  }, [connect, toast]);

  const handleClaim = useCallback(async () => {
    if (!isConnected || !address) {
      console.warn('[steward/rewards] Claim attempted without a connected wallet.');
      toast.error('Wallet not connected', 'Connect your wallet to claim CARBON credits.');
      return;
    }

    if (!hasUnlockedCredits) {
      console.warn('[steward/rewards] Claim attempted with zero unlocked balance.');
      toast.info('Nothing to claim', 'You have no unlocked CARBON credits available.');
      return;
    }

    setClaimStatus('pending');
    setClaimError(null);
    setLastTxHash(null);
    toast.info('Claim in progress', 'Confirm the transaction in your wallet.');

    try {
      const amount = credits?.unlocked ?? '0';
      const result = await claimCredits(amount);
      setClaimStatus('success');
      setLastTxHash(result.txHash ?? null);
      toast.success(
        'Credits claimed',
        `Successfully claimed ${formatCredits(amount)} ${currency} credits.`
      );
      await refetch();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[steward/rewards] Claim failed: ${message}`);
      setClaimStatus('error');
      setClaimError(message);
      toast.error('Claim failed', message);
    }
  }, [
    address,
    claimCredits,
    credits?.unlocked,
    currency,
    hasUnlockedCredits,
    isConnected,
    refetch,
    toast,
  ]);

  const pendingLabel = useMemo(
    () => `${formatCredits(credits?.pending)} ${currency}`,
    [credits?.pending, currency]
  );
  const totalClaimedLabel = useMemo(
    () => `${formatCredits(credits?.totalClaimed)} ${currency}`,
    [credits?.totalClaimed, currency]
  );

  return (
    <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="mb-6 flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Reward Credits</h1>
          <p className="mt-1 text-sm text-gray-600">
            View your unlocked {currency} credits and withdraw them to your wallet.
          </p>
        </div>
        <Link
          href="/dashboard"
          className="rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-emerald-500"
        >
          Back to dashboard
        </Link>
      </div>

      {!isConnected || !address ? (
        <section
          aria-live="polite"
          className="rounded-lg border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800"
        >
          <p className="font-medium">Wallet not connected</p>
          <p className="mt-1">
            Connect your Stellar wallet to view and claim your unlocked CARBON credits.
          </p>
          <button
            type="button"
            onClick={() => void handleConnect()}
            className="mt-4 inline-flex items-center justify-center rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-2"
          >
            Connect wallet
          </button>
        </section>
      ) : (
        <section className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-medium uppercase tracking-wide text-gray-500">
                Unlocked balance
              </h2>
              {isLoading ? (
                <div
                  role="status"
                  aria-live="polite"
                  className="mt-2 flex items-center gap-2 text-gray-500"
                >
                  <span
                    className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-gray-300 border-t-emerald-600"
                    aria-hidden="true"
                  />
                  <span>Loading your credits…</span>
                </div>
              ) : loadError ? (
                <p className="mt-2 text-sm text-red-600" role="alert">
                  {loadError}
                </p>
              ) : (
                <p className="mt-2 text-3xl font-semibold text-gray-900">
                  {formatCredits(credits?.unlocked)}{' '}
                  <span className="text-base font-medium text-gray-500">{currency}</span>
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => void handleClaim()}
              disabled={!canClaim}
              aria-disabled={!canClaim}
              aria-busy={isClaiming || claimStatus === 'pending'}
              className="inline-flex items-center justify-center rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-500"
            >
              {isClaiming || claimStatus === 'pending' ? 'Claiming…' : 'Claim credits'}
            </button>
          </div>

          {credits && !isLoading && !loadError && !hasUnlockedCredits && (
            <div
              role="status"
              aria-live="polite"
              className="mt-6 rounded-md border border-gray-200 bg-gray-50 p-4 text-sm text-gray-600"
            >
              <p className="font-medium text-gray-800">No unlocked credits to claim</p>
              <p className="mt-1">
                You currently have no unlocked CARBON credits. Credits become claimable once your
                stewardship activity is verified.
              </p>
            </div>
          )}

          {credits && !isLoading && !loadError && (
            <dl className="mt-6 grid grid-cols-1 gap-4 border-t border-gray-100 pt-4 sm:grid-cols-2">
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">
                  Pending verification
                </dt>
                <dd className="mt-1 text-lg font-medium text-gray-900">{pendingLabel}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">
                  Total claimed
                </dt>
                <dd className="mt-1 text-lg font-medium text-gray-900">{totalClaimedLabel}</dd>
              </div>
            </dl>
          )}

          <div aria-live="polite" className="mt-4">
            {claimStatus === 'success' && (
              <p
                role="status"
                className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
              >
                Your {currency} credits have been claimed successfully.
                {lastTxHash ? (
                  <>
                    {' '}
                    Transaction: <span className="break-all font-mono text-xs">{lastTxHash}</span>
                  </>
                ) : null}
              </p>
            )}
            {claimStatus === 'error' && claimError && (
              <p
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700"
              >
                {claimError}
              </p>
            )}
          </div>
        </section>
      )}
    </main>
  );
}
