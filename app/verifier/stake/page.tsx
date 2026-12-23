'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Address,
  BASE_FEE,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { Server } from '@stellar/stellar-sdk/rpc';
import Modal from '@/components/ui/Modal';
import { useWalletContext } from '@/context/WalletContext';

/**
 * Verifier staking page.
 *
 * Reads verifier-staking contract state (locked collateral, lockup expiry,
 * accrued / estimated APY rewards) from Soroban and lets a connected wallet
 * deposit or withdraw collateral through the wallet signer.
 */

const VERIFIER_STAKING_CONTRACT_ID =
  process.env.NEXT_PUBLIC_VERIFIER_STAKING_CONTRACT_ID ?? '';

const SOROBAN_RPC_URL =
  process.env.NEXT_PUBLIC_SOROBAN_RPC_URL ?? 'https://soroban-testnet.stellar.org';

const NETWORK_PASSPHRASE =
  process.env.NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE ?? Networks.TESTNET;

const STROOPS_PER_UNIT = 10_000_000;

interface StakingState {
  lockedCollateral: number;
  lockupExpiry: number | null;
  accruedRewards: number;
  estimatedApy: number;
  availableBalance: number;
}

interface ToastMessage {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
}

const EMPTY_STATE: StakingState = {
  lockedCollateral: 0,
  lockupExpiry: null,
  accruedRewards: 0,
  estimatedApy: 0,
  availableBalance: 0,
};

function toStroops(amount: number): bigint {
  return BigInt(Math.round(amount * STROOPS_PER_UNIT));
}

function fromStroops(stroops: bigint | number | string): number {
  return Number(stroops) / STROOPS_PER_UNIT;
}

function formatAmount(value: number): string {
  return value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 7,
  });
}

function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return 'Unlocked';
  const totalSeconds = Math.floor(msRemaining / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 || days > 0) parts.push(`${hours}h`);
  if (minutes > 0 || hours > 0 || days > 0) parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);
  return parts.join(' ');
}

function parseAmountInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

export default function VerifierStakePage() {
  const { address, isConnected, signTransaction } = useWalletContext();

  const [stakingState, setStakingState] = useState<StakingState>(EMPTY_STATE);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'deposit' | 'withdraw'>('deposit');
  const [depositInput, setDepositInput] = useState<string>('');
  const [withdrawInput, setWithdrawInput] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [now, setNow] = useState<number>(() => Date.now());
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const toastIdRef = useRef(0);
  const server = useMemo(() => new Server(SOROBAN_RPC_URL), []);

  const pushToast = useCallback((type: ToastMessage['type'], message: string) => {
    const id = ++toastIdRef.current;
    setToasts((prev) => [...prev, { id, type, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((toast) => toast.id !== id));
    }, 5000);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  }, []);

  // Live countdown ticker.
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  const loadStakingState = useCallback(async () => {
    if (!isConnected || !address) {
      setStakingState(EMPTY_STATE);
      return;
    }

    if (!VERIFIER_STAKING_CONTRACT_ID) {
      console.warn(
        '[verifier/stake] NEXT_PUBLIC_VERIFIER_STAKING_CONTRACT_ID is not configured; skipping contract read.'
      );
      setLoadError('Staking contract is not configured for this environment.');
      return;
    }

    setIsLoading(true);
    setLoadError(null);

    try {
      const contract = new Contract(VERIFIER_STAKING_CONTRACT_ID);
      const verifierScVal = Address.fromString(address).toScVal();

      const account = await server.getAccount(address);
      const tx = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(contract.call('get_stake', verifierScVal))
        .setTimeout(30)
        .build();

      const simulation = await server.simulateTransaction(tx);

      if ('error' in simulation && simulation.error) {
        throw new Error(String(simulation.error));
      }

      if (!('result' in simulation) || !simulation.result) {
        throw new Error('Contract simulation returned no result.');
      }

      const raw = scValToNative(simulation.result.retval) as
        | Record<string, unknown>
        | [unknown, unknown, unknown, unknown, unknown]
        | null;

      if (!raw) {
        setStakingState({ ...EMPTY_STATE });
        return;
      }

      const record = Array.isArray(raw)
        ? {
            locked_collateral: raw[0],
            lockup_expiry: raw[1],
            accrued_rewards: raw[2],
            estimated_apy: raw[3],
            available_balance: raw[4],
          }
        : raw;

      const lockedCollateral = fromStroops(
        (record.locked_collateral as bigint | number | string | undefined) ?? 0
      );
      const lockupExpiryRaw = record.lockup_expiry as bigint | number | string | undefined;
      const lockupExpiry =
        lockupExpiryRaw === undefined || lockupExpiryRaw === null
          ? null
          : Number(lockupExpiryRaw) * 1000;
      const accruedRewards = fromStroops(
        (record.accrued_rewards as bigint | number | string | undefined) ?? 0
      );
      const estimatedApy = Number(
        (record.estimated_apy as bigint | number | string | undefined) ?? 0
      );
      const availableBalance = fromStroops(
        (record.available_balance as bigint | number | string | undefined) ?? 0
      );

      setStakingState({
        lockedCollateral,
        lockupExpiry: Number.isFinite(lockupExpiry) ? lockupExpiry : null,
        accruedRewards,
        estimatedApy,
        availableBalance,
      });
    } catch (error) {
      console.error('[verifier/stake] Failed to load staking state:', error);
      setLoadError('Unable to load staking state. Please try again.');
      pushToast('error', 'Failed to load staking state.');
    } finally {
      setIsLoading(false);
    }
  }, [address, isConnected, pushToast, server]);

  useEffect(() => {
    void loadStakingState();
  }, [loadStakingState]);

  const lockupRemainingMs = useMemo(() => {
    if (!stakingState.lockupExpiry) return 0;
    return Math.max(0, stakingState.lockupExpiry - now);
  }, [now, stakingState.lockupExpiry]);

  const isLocked = lockupRemainingMs > 0;

  const estimatedRewards = useMemo(() => {
    if (stakingState.lockedCollateral <= 0 || stakingState.estimatedApy <= 0) {
      return stakingState.accruedRewards;
    }
    const projected = (stakingState.lockedCollateral * stakingState.estimatedApy) / 100;
    return stakingState.accruedRewards + projected;
  }, [stakingState.accruedRewards, stakingState.estimatedApy, stakingState.lockedCollateral]);

  const depositAmount = parseAmountInput(depositInput);
  const withdrawAmount = parseAmountInput(withdrawInput);

  const depositValidationError = useMemo(() => {
    if (depositInput.trim() === '') return null;
    if (depositAmount === null) return 'Enter a valid positive amount.';
    if (depositAmount <= 0) return 'Deposit amount must be greater than zero.';
    if (depositAmount > stakingState.availableBalance) {
      return 'Deposit exceeds available balance.';
    }
    return null;
  }, [depositAmount, depositInput, stakingState.availableBalance]);

  const withdrawValidationError = useMemo(() => {
    if (withdrawInput.trim() === '') return null;
    if (withdrawAmount === null) return 'Enter a valid positive amount.';
    if (withdrawAmount <= 0) return 'Withdrawal amount must be greater than zero.';
    if (withdrawAmount > stakingState.lockedCollateral) {
      return 'Withdrawal exceeds locked collateral.';
    }
    if (isLocked) {
      return 'Collateral is locked until the lockup period ends.';
    }
    return null;
  }, [isLocked, stakingState.lockedCollateral, withdrawAmount, withdrawInput]);

  const submitTransaction = useCallback(
    async (method: 'deposit' | 'withdraw', amount: number) => {
      if (!address) {
        setFormError('Connect a wallet before submitting a transaction.');
        return;
      }
      if (!VERIFIER_STAKING_CONTRACT_ID) {
        setFormError('Staking contract is not configured for this environment.');
        return;
      }
      if (!signTransaction) {
        setFormError('Connected wallet does not support transaction signing.');
        return;
      }

      setIsSubmitting(true);
      setFormError(null);
      setStatusMessage(
        method === 'deposit' ? 'Submitting deposit transaction…' : 'Submitting withdrawal transaction…'
      );

      try {
        const contract = new Contract(VERIFIER_STAKING_CONTRACT_ID);
        const verifierScVal = Address.fromString(address).toScVal();
        const amountScVal = nativeToScVal(toStroops(amount), { type: 'i128' });

        const account = await server.getAccount(address);
        const tx = new TransactionBuilder(account, {
          fee: BASE_FEE,
          networkPassphrase: NETWORK_PASSPHRASE,
        })
          .addOperation(contract.call(method, verifierScVal, amountScVal))
          .setTimeout(30)
          .build();

        const simulation = await server.simulateTransaction(tx);
        if ('error' in simulation && simulation.error) {
          throw new Error(String(simulation.error));
        }

        const prepared = server.prepareTransaction(tx);
        const signedXdr = await signTransaction(prepared.toXDR());
        const signedTx = TransactionBuilder.fromXDR(signedXdr, NETWORK_PASSPHRASE);

        const response = await server.sendTransaction(signedTx);
        if (response.status === 'ERROR') {
          throw new Error('Transaction submission failed.');
        }

        setStatusMessage(
          method === 'deposit'
            ? 'Deposit submitted successfully.'
            : 'Withdrawal submitted successfully.'
        );
        pushToast(
          'success',
          method === 'deposit'
            ? `Deposited ${formatAmount(amount)} collateral.`
            : `Withdrew ${formatAmount(amount)} collateral.`
        );

        setDepositInput('');
        setWithdrawInput('');
        setIsModalOpen(false);
        await loadStakingState();
      } catch (error) {
        console.error(`[verifier/stake] ${method} transaction failed:`, error);
        const message =
          error instanceof Error ? error.message : 'Transaction failed. Please try again.';
        setFormError(message);
        setStatusMessage('Transaction failed.');
        pushToast('error', message);
      } finally {
        setIsSubmitting(false);
      }
    },
    [address, loadStakingState, pushToast, server, signTransaction]
  );

  const handleDepositSubmit = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (depositValidationError) {
        setFormError(depositValidationError);
        return;
      }
      if (depositAmount === null || depositAmount <= 0) {
        setFormError('Enter a valid deposit amount.');
        return;
      }
      await submitTransaction('deposit', depositAmount);
    },
    [depositAmount, depositValidationError, submitTransaction]
  );

  const handleWithdrawSubmit = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (withdrawValidationError) {
        setFormError(withdrawValidationError);
        return;
      }
      if (withdrawAmount === null || withdrawAmount <= 0) {
        setFormError('Enter a valid withdrawal amount.');
        return;
      }
      await submitTransaction('withdraw', withdrawAmount);
    },
    [submitTransaction, withdrawAmount, withdrawValidationError]
  );

  const openModal = useCallback((tab: 'deposit' | 'withdraw') => {
    setActiveTab(tab);
    setFormError(null);
    setIsModalOpen(true);
  }, []);

  const closeModal = useCallback(() => {
    if (isSubmitting) return;
    setIsModalOpen(false);
    setFormError(null);
  }, [isSubmitting]);

  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold text-gray-900">Verifier Staking</h1>
        <p className="mt-1 text-sm text-gray-600">
          Stake collateral to become an active verifier and earn APY rewards.
        </p>
      </header>

      {/* Accessible status region */}
      <div role="status" aria-live="polite" className="sr-only">
        {statusMessage}
      </div>

      {/* Accessible alert region */}
      {loadError && (
        <div
          role="alert"
          className="mb-4 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {loadError}
        </div>
      )}

      {!isConnected && (
        <div
          role="alert"
          className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800"
        >
          Connect your wallet to view and manage your verifier stake.
        </div>
      )}

      <section className="grid gap-4 sm:grid-cols-2" aria-label="Staking summary">
        <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-medium text-gray-500">Locked Collateral</h2>
          <p className="mt-2 text-2xl font-semibold text-gray-900">
            {isLoading ? '…' : formatAmount(stakingState.lockedCollateral)}
          </p>
        </div>

        <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-medium text-gray-500">Available Balance</h2>
          <p className="mt-2 text-2xl font-semibold text-gray-900">
            {isLoading ? '…' : formatAmount(stakingState.availableBalance)}
          </p>
        </div>

        <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-medium text-gray-500">Lockup Period</h2>
          <p className="mt-2 text-2xl font-semibold text-gray-900" aria-live="polite">
            {stakingState.lockupExpiry === null
              ? '—'
              : formatCountdown(lockupRemainingMs)}
          </p>
          {stakingState.lockupExpiry !== null && (
            <p className="mt-1 text-xs text-gray-500">
              {isLocked
                ? `Unlocks ${new Date(stakingState.lockupExpiry).toLocaleString()}`
                : 'Collateral is unlocked'}
            </p>
          )}
        </div>

        <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-medium text-gray-500">Estimated APY Rewards</h2>
          <p className="mt-2 text-2xl font-semibold text-gray-900">
            {isLoading ? '…' : formatAmount(estimatedRewards)}
          </p>
          <p className="mt-1 text-xs text-gray-500">
            Accrued: {formatAmount(stakingState.accruedRewards)} · APY:{' '}
            {stakingState.estimatedApy.toFixed(2)}%
          </p>
        </div>
      </section>

      <div className="mt-6 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => openModal('deposit')}
          disabled={!isConnected || isSubmitting}
          className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Deposit Collateral
        </button>
        <button
          type="button"
          onClick={() => openModal('withdraw')}
          disabled={!isConnected || isSubmitting}
          className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Withdraw Collateral
        </button>
        <button
          type="button"
          onClick={() => void loadStakingState()}
          disabled={!isConnected || isLoading}
          className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Refresh
        </button>
      </div>

      <Modal
        isOpen={isModalOpen}
        onClose={closeModal}
        title={activeTab === 'deposit' ? 'Deposit Collateral' : 'Withdraw Collateral'}
      >
        <div className="space-y-4">
          <div role="tablist" aria-label="Staking actions" className="flex gap-2">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'deposit'}
              onClick={() => {
                setActiveTab('deposit');
                setFormError(null);
              }}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                activeTab === 'deposit'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              Deposit
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'withdraw'}
              onClick={() => {
                setActiveTab('withdraw');
                setFormError(null);
              }}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                activeTab === 'withdraw'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              Withdraw
            </button>
          </div>

          {formError && (
            <div
              role="alert"
              className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800"
            >
              {formError}
            </div>
          )}

          {activeTab === 'deposit' ? (
            <form onSubmit={handleDepositSubmit} className="space-y-4" noValidate>
              <div>
                <label
                  htmlFor="deposit-amount"
                  className="block text-sm font-medium text-gray-700"
                >
                  Deposit Amount
                </label>
                <input
                  id="deposit-amount"
                  name="deposit-amount"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  value={depositInput}
                  onChange={(event) => {
                    setDepositInput(event.target.value);
                    setFormError(null);
                  }}
                  aria-invalid={depositValidationError ? 'true' : 'false'}
                  aria-describedby="deposit-help"
                  className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  placeholder="0.00"
                />
                <p id="deposit-help" className="mt-1 text-xs text-gray-500">
                  Available balance: {formatAmount(stakingState.availableBalance)}
                </p>
                {depositValidationError && (
                  <p role="alert" className="mt-1 text-xs text-red-600">
                    {depositValidationError}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={isSubmitting || !!depositValidationError || !depositInput.trim()}
                className="w-full rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSubmitting ? 'Submitting…' : 'Confirm Deposit'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleWithdrawSubmit} className="space-y-4" noValidate>
              <div>
                <label
                  htmlFor="withdraw-amount"
                  className="block text-sm font-medium text-gray-700"
                >
                  Withdrawal Amount
                </label>
                <input
                  id="withdraw-amount"
                  name="withdraw-amount"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  value={withdrawInput}
                  onChange={(event) => {
                    setWithdrawInput(event.target.value);
                    setFormError(null);
                  }}
                  aria-invalid={withdrawValidationError ? 'true' : 'false'}
                  aria-describedby="withdraw-help"
                  className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  placeholder="0.00"
                />
                <p id="withdraw-help" className="mt-1 text-xs text-gray-500">
                  Locked collateral: {formatAmount(stakingState.lockedCollateral)}
                </p>
                {withdrawValidationError && (
                  <p role="alert" className="mt-1 text-xs text-red-600">
                    {withdrawValidationError}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={
                  isSubmitting ||
                  !!withdrawValidationError ||
                  !withdrawInput.trim() ||
                  isLocked
                }
                className="w-full rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSubmitting ? 'Submitting…' : 'Confirm Withdrawal'}
              </button>
            </form>
          )}

          <div className="rounded-md bg-gray-50 px-3 py-2 text-xs text-gray-600">
            <p>
              Lockup:{' '}
              {stakingState.lockupExpiry === null
                ? '—'
                : formatCountdown(lockupRemainingMs)}
            </p>
            <p className="mt-1">
              Estimated APY rewards: {formatAmount(estimatedRewards)} (
              {stakingState.estimatedApy.toFixed(2)}% APY)
            </p>
          </div>
        </div>
      </Modal>

      {/* Toast notifications */}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="pointer-events-none fixed bottom-4 right-4 z-50 flex flex-col gap-2"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.type === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto flex items-center gap-3 rounded-md px-4 py-2 text-sm shadow-md ${
              toast.type === 'success'
                ? 'bg-green-600 text-white'
                : toast.type === 'error'
                  ? 'bg-red-600 text-white'
                  : 'bg-gray-800 text-white'
            }`}
          >
            <span>{toast.message}</span>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className="text-white/80 hover:text-white"
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </main>
  );
}