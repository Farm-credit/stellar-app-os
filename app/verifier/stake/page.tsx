'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/contexts/ToastContext';
import { useWalletContext } from '@/contexts/WalletContext';
import { useVerifierStake } from '@/hooks/useVerifierStake';

const SECONDS_PER_DAY = 24 * 60 * 60;
const UNBONDING_PERIOD_DAYS = 14;
const LOCKUP_OPTIONS = [
  { label: 'No lockup', seconds: 0 },
  { label: '30 days (1.13x multiplier)', seconds: 30 * SECONDS_PER_DAY },
  { label: '90 days (1.37x multiplier)', seconds: 90 * SECONDS_PER_DAY },
  { label: '180 days (1.74x multiplier)', seconds: 180 * SECONDS_PER_DAY },
  { label: '365 days (2.5x multiplier)', seconds: 365 * SECONDS_PER_DAY },
];

const AMOUNT_PATTERN = /^\d+(?:\.\d{1,7})?$/;

type StakingModal = 'deposit' | 'withdraw' | null;

function formatAmount(value: string | undefined): string {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return '0';
  return numeric.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 7,
  });
}

function formatApy(apy: number): string {
  if (!Number.isFinite(apy) || apy <= 0) return '0';
  return apy.toFixed(2).replace(/\.?0+$/, '');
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

function validateDepositInput(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (!AMOUNT_PATTERN.test(trimmed)) {
    return 'Enter a valid positive amount with up to 7 decimals.';
  }
  if (Number(trimmed) <= 0) {
    return 'Deposit amount must be greater than zero.';
  }
  return null;
}

export default function VerifierStakePage() {
  const { wallet, connect, signTransaction } = useWalletContext();
  const { toast } = useToast();

  const address = wallet?.publicKey ?? null;
  const isConnected = Boolean(wallet?.isConnected && address);

  const {
    position,
    isLoading,
    isSubmitting,
    error,
    estimatedRewards,
    withdrawable,
    refresh,
    register,
    deposit,
    unstake,
    withdraw,
  } = useVerifierStake({ walletAddress: address, signTransaction });

  const [activeModal, setActiveModal] = useState<StakingModal>(null);
  const [depositInput, setDepositInput] = useState('');
  const [lockupSeconds, setLockupSeconds] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (error) {
      console.warn(`[verifier/stake] ${error}`);
    }
  }, [error]);

  const lockupRemainingMs = useMemo(() => {
    if (!position?.lockupExpiry) return 0;
    return Math.max(0, position.lockupExpiry * 1000 - now);
  }, [now, position?.lockupExpiry]);

  const isLocked = lockupRemainingMs > 0;
  const isRegistered = Boolean(position?.isRegistered);
  const stakedAmount = position?.amount ?? '0';
  const hasStake = Number(stakedAmount) > 0;
  const hasWithdrawable = Number(withdrawable) > 0;
  const depositValidationError = useMemo(() => validateDepositInput(depositInput), [depositInput]);
  const depositError = formError ?? depositValidationError;

  const handleConnect = useCallback(async () => {
    try {
      await connect('freighter');
    } catch (connectError) {
      const message = connectError instanceof Error ? connectError.message : String(connectError);
      console.warn(`[verifier/stake] Wallet connection failed: ${message}`);
      toast.error('Wallet connection failed', message);
    }
  }, [connect, toast]);

  const openModal = useCallback((modal: Exclude<StakingModal, null>) => {
    setActiveModal(modal);
    setFormError(null);
  }, []);

  const closeModal = useCallback(() => {
    if (isSubmitting) return;
    setActiveModal(null);
    setFormError(null);
    setStatusMessage('');
  }, [isSubmitting]);

  const runTransaction = useCallback(
    async (
      action: () => Promise<{ hash: string; status: string }>,
      messages: {
        pending: string;
        successTitle: string;
        successMessage: string;
      }
    ) => {
      setFormError(null);
      setStatusMessage(messages.pending);
      try {
        await action();
        setStatusMessage(messages.successMessage);
        toast.success(messages.successTitle, messages.successMessage);
        setActiveModal(null);
        setDepositInput('');
        setLockupSeconds(0);
      } catch (transactionError) {
        const message =
          transactionError instanceof Error
            ? transactionError.message
            : 'Transaction failed. Please try again.';
        console.warn(`[verifier/stake] ${message}`);
        setFormError(message);
        setStatusMessage('Transaction failed.');
        toast.error('Transaction failed', message);
      }
    },
    [toast]
  );

  const handleRegister = useCallback(async () => {
    await runTransaction(register, {
      pending: 'Submitting verifier registration…',
      successTitle: 'Verifier registered',
      successMessage: `Registered verifier with ${formatAmount(position?.minStake ?? '0')} collateral.`,
    });
  }, [position?.minStake, register, runTransaction]);

  const handleDepositSubmit = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (depositInput.trim() === '') {
        setFormError('Enter a valid deposit amount.');
        return;
      }
      if (depositValidationError) {
        setFormError(depositValidationError);
        return;
      }

      const amount = depositInput.trim();
      const selectedLockup = LOCKUP_OPTIONS.find((option) => option.seconds === lockupSeconds);
      const successMessage =
        lockupSeconds > 0
          ? `Locked ${formatAmount(amount)} collateral for ${selectedLockup?.label ?? `${lockupSeconds} seconds`}.`
          : `Deposited ${formatAmount(amount)} collateral.`;

      await runTransaction(() => deposit(amount, lockupSeconds), {
        pending:
          lockupSeconds > 0 ? 'Submitting lockup transaction…' : 'Submitting deposit transaction…',
        successTitle: lockupSeconds > 0 ? 'Collateral locked' : 'Deposit confirmed',
        successMessage,
      });
    },
    [deposit, depositInput, depositValidationError, lockupSeconds, runTransaction]
  );

  const handleUnstake = useCallback(async () => {
    if (!hasStake) {
      setFormError('No staked collateral to withdraw.');
      return;
    }
    if (isLocked) {
      setFormError('Collateral is locked until the lockup period ends.');
      return;
    }
    await runTransaction(unstake, {
      pending: 'Submitting unstake transaction…',
      successTitle: 'Unbonding started',
      successMessage: `Unstaked ${formatAmount(stakedAmount)} collateral. Funds unlock after the ${UNBONDING_PERIOD_DAYS}-day unbonding period.`,
    });
  }, [hasStake, isLocked, runTransaction, stakedAmount, unstake]);

  const handleWithdrawMatured = useCallback(async () => {
    if (!hasWithdrawable) {
      setFormError('No matured unbondings are available to withdraw.');
      return;
    }
    await runTransaction(withdraw, {
      pending: 'Submitting withdrawal transaction…',
      successTitle: 'Withdrawal confirmed',
      successMessage: `Withdrew ${formatAmount(withdrawable)} collateral to your wallet.`,
    });
  }, [hasWithdrawable, runTransaction, withdraw, withdrawable]);

  const lockupCountdownText = position?.lockupExpiry
    ? isLocked
      ? formatCountdown(lockupRemainingMs)
      : 'Unlocked'
    : '—';

  const pendingUnbondings = position?.unbondings ?? [];

  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold text-gray-900">Verifier Staking</h1>
        <p className="mt-1 text-sm text-gray-600">
          Stake collateral to become an active verifier and earn APY rewards.
        </p>
        {!isLoading && position && (
          <p className="mt-1 text-xs text-gray-500">
            {isRegistered
              ? 'Registered verifier'
              : `Not registered — minimum stake ${formatAmount(position.minStake)}`}
          </p>
        )}
      </header>

      <div role="status" aria-live="polite" className="sr-only">
        {statusMessage}
      </div>

      {error && (
        <div
          role="alert"
          className="mb-4 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {error}
        </div>
      )}

      {!isConnected && (
        <section
          aria-live="polite"
          className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800"
        >
          <p>Connect your wallet to view and manage your verifier stake.</p>
          <button
            type="button"
            onClick={() => void handleConnect()}
            className="mt-3 rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
          >
            Connect wallet
          </button>
        </section>
      )}

      {isLoading ? (
        <div
          role="status"
          aria-label="Loading staking position"
          className="mb-4 flex items-center gap-2 text-sm text-gray-500"
        >
          <span
            className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-gray-300 border-t-indigo-600"
            aria-hidden="true"
          />
          <span>Loading staking position…</span>
        </div>
      ) : (
        <section className="grid gap-4 sm:grid-cols-2" aria-label="Staking summary">
          <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
            <h2 className="text-sm font-medium text-gray-500">Locked Collateral</h2>
            <p className="mt-2 text-2xl font-semibold text-gray-900">
              {formatAmount(position?.lockedCollateral ?? '0')}
            </p>
            <p className="mt-1 text-xs text-gray-500">Total staked: {formatAmount(stakedAmount)}</p>
          </div>

          <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
            <h2 className="text-sm font-medium text-gray-500">Total Staked</h2>
            <p className="mt-2 text-2xl font-semibold text-gray-900">
              {formatAmount(stakedAmount)}
            </p>
            <p className="mt-1 text-xs text-gray-500">
              Status: {isRegistered ? 'Registered' : 'Not registered'}
            </p>
          </div>

          <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
            <h2 className="text-sm font-medium text-gray-500">Lockup Period</h2>
            <p
              className="mt-2 text-2xl font-semibold text-gray-900"
              aria-live="polite"
              data-testid={position?.lockupExpiry ? 'lockup-countdown' : undefined}
            >
              {lockupCountdownText}
            </p>
            {position?.lockupExpiry ? (
              <p className="mt-1 text-xs text-gray-500">
                {isLocked
                  ? `Unlocks ${new Date(position.lockupExpiry * 1000).toLocaleString()}`
                  : 'Collateral is unlocked'}
              </p>
            ) : (
              <p className="mt-1 text-xs text-gray-500">No active lockup</p>
            )}
          </div>

          <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
            <h2 className="text-sm font-medium text-gray-500">Estimated APY Rewards</h2>
            <p className="mt-2 text-2xl font-semibold text-gray-900">
              {formatAmount(estimatedRewards)}
            </p>
            <p className="mt-1 text-xs text-gray-500">
              APY: {formatApy(position?.apy ?? 0)}% ·{' '}
              {((position?.rewardMultiplierBps ?? 10_000) / 10_000).toFixed(2)}x multiplier
            </p>
          </div>
        </section>
      )}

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
          onClick={() => void refresh()}
          disabled={!isConnected || isLoading}
          className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Refresh
        </button>
      </div>

      <Modal open={activeModal === 'deposit'} onClose={closeModal} title="Deposit Collateral">
        {!isRegistered ? (
          <div className="space-y-4">
            <p className="text-sm text-gray-600">
              You are not registered as a verifier yet. Registering deposits the minimum stake of{' '}
              {formatAmount(position?.minStake ?? '0')} required by the staking contract.
            </p>
            {depositError && (
              <div
                role="alert"
                className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800"
              >
                {depositError}
              </div>
            )}
            <button
              type="button"
              onClick={() => void handleRegister()}
              disabled={isSubmitting}
              className="w-full rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSubmitting ? 'Submitting…' : 'Confirm deposit'}
            </button>
          </div>
        ) : (
          <form onSubmit={handleDepositSubmit} className="space-y-4" noValidate>
            {depositError && (
              <div
                role="alert"
                className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800"
              >
                {depositError}
              </div>
            )}

            <div>
              <label htmlFor="deposit-amount" className="block text-sm font-medium text-gray-700">
                Deposit Amount
              </label>
              <input
                id="deposit-amount"
                name="deposit-amount"
                type="text"
                inputMode="decimal"
                autoComplete="off"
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
                Total staked: {formatAmount(stakedAmount)}
              </p>
            </div>

            <div>
              <label htmlFor="lockup-period" className="block text-sm font-medium text-gray-700">
                Lockup Period
              </label>
              <select
                id="lockup-period"
                name="lockup-period"
                value={lockupSeconds}
                onChange={(event) => setLockupSeconds(Number(event.target.value))}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              >
                {LOCKUP_OPTIONS.map((option) => (
                  <option key={option.seconds} value={option.seconds}>
                    {option.label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-gray-500">
                Locking collateral for up to 365 days increases your reward multiplier. Locked funds
                cannot be unstaked until the lockup expires.
              </p>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSubmitting ? 'Submitting…' : 'Confirm deposit'}
            </button>
          </form>
        )}
      </Modal>

      <Modal open={activeModal === 'withdraw'} onClose={closeModal} title="Withdraw Collateral">
        <div className="space-y-4">
          {isLocked && (
            <div
              role="alert"
              className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800"
            >
              Collateral is locked until the lockup period ends. Unlocks in{' '}
              {formatCountdown(lockupRemainingMs)}.
            </div>
          )}

          {formError && (
            <div
              role="alert"
              className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800"
            >
              {formError}
            </div>
          )}

          {hasStake && (
            <section className="space-y-3">
              <p className="text-sm text-gray-600">
                Unstaking withdraws your entire staked collateral of {formatAmount(stakedAmount)}.
                Funds enter a {UNBONDING_PERIOD_DAYS}-day unbonding period before they can be
                withdrawn.
              </p>
              <button
                type="button"
                onClick={() => void handleUnstake()}
                disabled={isSubmitting || isLocked}
                className="w-full rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSubmitting ? 'Submitting…' : 'Confirm withdrawal'}
              </button>
            </section>
          )}

          {hasWithdrawable && (
            <section className="space-y-2 rounded-md border border-emerald-200 bg-emerald-50 p-3">
              <p className="text-sm text-emerald-800">
                Matured unbondings available to withdraw:{' '}
                <span className="font-semibold">{formatAmount(withdrawable)}</span>
              </p>
              <button
                type="button"
                onClick={() => void handleWithdrawMatured()}
                disabled={isSubmitting}
                className="w-full rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSubmitting ? 'Submitting…' : 'Withdraw matured funds'}
              </button>
            </section>
          )}

          {pendingUnbondings.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-medium text-gray-700">Unbonding entries</h3>
              <ul className="space-y-1 text-xs text-gray-600">
                {pendingUnbondings.map((entry, index) => {
                  const remainingMs = Math.max(0, entry.completionTime * 1000 - now);
                  return (
                    <li key={`${entry.completionTime}-${index}`}>
                      {formatAmount(entry.amount)} —{' '}
                      {remainingMs > 0 ? `unlocks in ${formatCountdown(remainingMs)}` : 'matured'}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {!hasStake && !hasWithdrawable && pendingUnbondings.length === 0 && (
            <p role="status" className="text-sm text-gray-600">
              No staked collateral to withdraw.
            </p>
          )}

          {!hasStake && pendingUnbondings.length > 0 && !isLocked && (
            <p className="text-xs text-gray-500">
              Nothing can be unstaked until the pending unbonding period completes.
            </p>
          )}
        </div>
      </Modal>
    </main>
  );
}
