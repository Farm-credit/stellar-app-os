'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc as SorobanRpc,
  scValToNative,
} from '@stellar/stellar-sdk';
import { useWalletContext } from '@/contexts/WalletContext';
import { useToast } from '@/hooks/useToast';

const RPC_URL =
  process.env.NEXT_PUBLIC_SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org';
const NETWORK_PASSPHRASE =
  process.env.NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE || Networks.TESTNET;
const REWARDS_CONTRACT_ID =
  process.env.NEXT_PUBLIC_REWARDS_CONTRACT_ID || '';
const CARBON_ASSET_CODE = 'CARBON';
const CARBON_ASSET_ISSUER =
  process.env.NEXT_PUBLIC_CARBON_ASSET_ISSUER || '';
const CREDITS_DECIMALS = 7;

interface ClaimableCredits {
  unlocked: string;
  pending: string;
  totalClaimed: string;
}

type ClaimStatus = 'idle' | 'pending' | 'success' | 'error';

function formatCredits(raw: string): string {
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return '0';
  const scaled = numeric / 10 ** CREDITS_DECIMALS;
  return scaled.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: CREDITS_DECIMALS,
  });
}

function toBaseUnits(amount: string): bigint {
  const numeric = Number(amount);
  if (!Number.isFinite(numeric) || numeric <= 0) return BigInt(0);
  return BigInt(Math.floor(numeric));
}

export default function StewardRewardsPage() {
  const { address, signTransaction, isConnected } = useWalletContext();
  const { toast } = useToast();

  const [credits, setCredits] = useState<ClaimableCredits | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [claimStatus, setClaimStatus] = useState<ClaimStatus>('idle');
  const [claimError, setClaimError] = useState<string | null>(null);
  const [lastTxHash, setLastTxHash] = useState<string | null>(null);

  const server = useMemo(() => new SorobanRpc.Server(RPC_URL), []);

  const fetchClaimableCredits = useCallback(
    async (walletAddress: string) => {
      if (!REWARDS_CONTRACT_ID) {
        const message =
          'Rewards contract ID is not configured (NEXT_PUBLIC_REWARDS_CONTRACT_ID).';
        console.warn(`[steward/rewards] ${message}`);
        setLoadError(message);
        setCredits(null);
        return;
      }

      setIsLoading(true);
      setLoadError(null);

      try {
        const contract = new Contract(REWARDS_CONTRACT_ID);
        const account = await server.getAccount(walletAddress);

        const tx = new TransactionBuilder(account, {
          fee: BASE_FEE,
          networkPassphrase: NETWORK_PASSPHRASE,
        })
          .addOperation(
            contract.call(
              'get_claimable_credits',
              new Address(walletAddress).toScVal(),
            ),
          )
          .setTimeout(30)
          .build();

        const simulation = await server.simulateTransaction(tx);

        if (SorobanRpc.Api.isSimulationError(simulation)) {
          const message = `Failed to simulate claimable credits query: ${simulation.error}`;
          console.error(`[steward/rewards] ${message}`);
          setLoadError('Unable to load your unlocked CARBON credits.');
          setCredits(null);
          return;
        }

        const retval = simulation.result?.retval;
        if (!retval) {
          console.warn(
            '[steward/rewards] Simulation returned no result value for claimable credits.',
          );
          setCredits({ unlocked: '0', pending: '0', totalClaimed: '0' });
          return;
        }

        const native = scValToNative(retval) as
          | Record<string, unknown>
          | [unknown, unknown, unknown]
          | null;

        let unlocked = '0';
        let pending = '0';
        let totalClaimed = '0';

        if (Array.isArray(native)) {
          unlocked = String(native[0] ?? '0');
          pending = String(native[1] ?? '0');
          totalClaimed = String(native[2] ?? '0');
        } else if (native && typeof native === 'object') {
          unlocked = String(
            (native as Record<string, unknown>).unlocked ??
              (native as Record<string, unknown>).claimable ??
              '0',
          );
          pending = String((native as Record<string, unknown>).pending ?? '0');
          totalClaimed = String(
            (native as Record<string, unknown>).total_claimed ??
              (native as Record<string, unknown>).totalClaimed ??
              '0',
          );
        }

        setCredits({ unlocked, pending, totalClaimed });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error);
        console.error(
          `[steward/rewards] Error fetching claimable credits: ${message}`,
        );
        setLoadError('Unable to load your unlocked CARBON credits.');
        setCredits(null);
      } finally {
        setIsLoading(false);
      }
    },
    [server],
  );

  useEffect(() => {
    if (!isConnected || !address) {
      setCredits(null);
      setLoadError(null);
      return;
    }
    void fetchClaimableCredits(address);
  }, [address, isConnected, fetchClaimableCredits]);

  const unlockedBaseUnits = useMemo(
    () => toBaseUnits(credits?.unlocked ?? '0'),
    [credits?.unlocked],
  );

  const canClaim =
    isConnected &&
    Boolean(address) &&
    Boolean(REWARDS_CONTRACT_ID) &&
    unlockedBaseUnits > BigInt(0) &&
    claimStatus !== 'pending';

  const handleClaim = useCallback(async () => {
    if (!address) {
      console.warn(
        '[steward/rewards] Claim attempted without a connected wallet.',
      );
      toast({
        title: 'Wallet not connected',
        description: 'Connect your wallet to claim CARBON credits.',
        variant: 'destructive',
      });
      return;
    }

    if (!REWARDS_CONTRACT_ID) {
      const message =
        'Rewards contract ID is not configured (NEXT_PUBLIC_REWARDS_CONTRACT_ID).';
      console.warn(`[steward/rewards] ${message}`);
      setClaimError(message);
      toast({
        title: 'Claim unavailable',
        description: message,
        variant: 'destructive',
      });
      return;
    }

    if (unlockedBaseUnits <= BigInt(0)) {
      console.warn(
        '[steward/rewards] Claim attempted with zero unlocked balance.',
      );
      toast({
        title: 'Nothing to claim',
        description: 'You have no unlocked CARBON credits available.',
      });
      return;
    }

    setClaimStatus('pending');
    setClaimError(null);
    setLastTxHash(null);

    toast({
      title: 'Claim in progress',
      description: 'Confirm the transaction in your wallet.',
    });

    try {
      const contract = new Contract(REWARDS_CONTRACT_ID);
      const account = await server.getAccount(address);

      const amountScVal = nativeToScVal(unlockedBaseUnits, { type: 'i128' });

      const tx = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(
          contract.call(
            'claim_rewards',
            new Address(address).toScVal(),
            amountScVal,
          ),
        )
        .setTimeout(60)
        .build();

      const prepared = await server.prepareTransaction(tx);

      const signedXdr = await signTransaction(prepared.toXDR());
      if (!signedXdr) {
        throw new Error('Wallet did not return a signed transaction.');
      }

      const signedTx = TransactionBuilder.fromXDR(
        signedXdr,
        NETWORK_PASSPHRASE,
      );

      const sendResponse = await server.sendTransaction(signedTx);

      if (sendResponse.status === 'ERROR') {
        const detail =
          sendResponse.errorResult?.toXDR?.('base64') ??
          'Transaction submission failed.';
        throw new Error(detail);
      }

      const txHash = sendResponse.hash;
      setLastTxHash(txHash);

      let finalStatus = sendResponse.status;
      let attempts = 0;
      const maxAttempts = 30;

      while (
        finalStatus === 'PENDING' ||
        finalStatus === 'NOT_FOUND'
      ) {
        if (attempts >= maxAttempts) {
          throw new Error(
            'Timed out waiting for the claim transaction to confirm.',
          );
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const result = await server.getTransaction(txHash);
        finalStatus = result.status;
        attempts += 1;

        if (result.status === 'SUCCESS') {
          break;
        }
        if (result.status === 'FAILED') {
          throw new Error('Claim transaction failed on-chain.');
        }
      }

      if (finalStatus !== 'SUCCESS') {
        throw new Error(
          `Claim transaction did not succeed (status: ${finalStatus}).`,
        );
      }

      setClaimStatus('success');
      toast({
        title: 'Credits claimed',
        description: `Successfully claimed ${formatCredits(
          credits?.unlocked ?? '0',
        )} CARBON credits.`,
      });

      await fetchClaimableCredits(address);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[steward/rewards] Claim failed: ${message}`);
      setClaimStatus('error');
      setClaimError(message);
      toast({
        title: 'Claim failed',
        description: message,
        variant: 'destructive',
      });
    }
  }, [
    address,
    credits?.unlocked,
    fetchClaimableCredits,
    server,
    signTransaction,
    toast,
    unlockedBaseUnits,
  ]);

  const assetLabel = CARBON_ASSET_ISSUER
    ? `${CARBON_ASSET_CODE} (${new Asset(CARBON_ASSET_CODE, CARBON_ASSET_ISSUER).getCode()})`
    : CARBON_ASSET_CODE;

  return (
    <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="mb-6 flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">
            Reward Credits
          </h1>
          <p className="mt-1 text-sm text-gray-600">
            View your unlocked {assetLabel} credits and withdraw them to your
            wallet.
          </p>
        </div>
        <Link
          href="/steward"
          className="rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-emerald-500"
        >
          Back to portfolio
        </Link>
      </div>

      {!isConnected || !address ? (
        <section
          aria-live="polite"
          className="rounded-lg border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800"
        >
          <p className="font-medium">Wallet not connected</p>
          <p className="mt-1">
            Connect your Stellar wallet to view and claim your unlocked CARBON
            credits.
          </p>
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
                  {formatCredits(credits?.unlocked ?? '0')}{' '}
                  <span className="text-base font-medium text-gray-500">
                    {CARBON_ASSET_CODE}
                  </span>
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={handleClaim}
              disabled={!canClaim}
              aria-disabled={!canClaim}
              className="inline-flex items-center justify-center rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-500"
            >
              {claimStatus === 'pending' ? 'Claiming…' : 'Claim credits'}
            </button>
          </div>

          {credits && !isLoading && !loadError && unlockedBaseUnits <= BigInt(0) && (
            <div
              role="status"
              aria-live="polite"
              className="mt-6 rounded-md border border-gray-200 bg-gray-50 p-4 text-sm text-gray-600"
            >
              <p className="font-medium text-gray-800">No credits to claim</p>
              <p className="mt-1">
                You currently have no unlocked CARBON credits. Credits become
                claimable once your stewardship activity is verified.
              </p>
            </div>
          )}

          {credits && !isLoading && !loadError && (
            <dl className="mt-6 grid grid-cols-1 gap-4 border-t border-gray-100 pt-4 sm:grid-cols-2">
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">
                  Pending verification
                </dt>
                <dd className="mt-1 text-lg font-medium text-gray-900">
                  {formatCredits(credits.pending)} {CARBON_ASSET_CODE}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">
                  Total claimed
                </dt>
                <dd className="mt-1 text-lg font-medium text-gray-900">
                  {formatCredits(credits.totalClaimed)} {CARBON_ASSET_CODE}
                </dd>
              </div>
            </dl>
          )}

          <div aria-live="polite" className="mt-4">
            {claimStatus === 'success' && (
              <p
                role="status"
                className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
              >
                Your CARBON credits have been claimed successfully.
                {lastTxHash ? (
                  <>
                    {' '}
                    Transaction:{' '}
                    <span className="break-all font-mono text-xs">
                      {lastTxHash}
                    </span>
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