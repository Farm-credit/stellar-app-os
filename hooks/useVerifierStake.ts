import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Address,
  BASE_FEE,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc as SorobanRpc,
  scValToNative,
  type xdr,
} from '@stellar/stellar-sdk';

/**
 * Configuration for the verifier staking hook.
 *
 * All values are optional so the hook can be used with sensible defaults
 * derived from the environment (see `resolveConfig`).
 */
export interface VerifierStakeConfig {
  /** Soroban RPC endpoint used to simulate, submit and query the contract. */
  rpcUrl?: string;
  /** Stellar network passphrase (defaults to testnet). */
  networkPassphrase?: string;
  /** Contract id of the deployed `verifier-staking` contract. */
  contractId?: string;
  /** Public key of the connected wallet (G...). */
  walletAddress?: string | null;
  /** Signer used to sign built transactions. */
  signTransaction?: (xdrEnvelope: string, networkPassphrase: string) => Promise<string>;
}

export interface UnbondingView {
  /** Amount in unbonding, formatted as a decimal string. */
  amount: string;
  /** Ledger timestamp (seconds since epoch) when this unbonding matures. */
  completionTime: number;
}

/** On-chain stake position for a verifier, with amounts as decimal strings. */
export interface VerifierStakePosition {
  /** Total staked collateral. */
  amount: string;
  /** Collateral currently committed to an active lockup (0 when none). */
  lockedCollateral: string;
  /** Ledger timestamp (seconds since epoch) when the lockup expires. */
  lockupExpiry: number | null;
  /** Effective annual percentage yield in basis points (e.g. 1250 = 12.5%). */
  apyBps: number;
  /** Effective annual percentage yield as a percentage (e.g. 12.5). */
  apy: number;
  /** Active reward multiplier in basis points (10_000 = 1.0x, 25_000 = 2.5x). */
  rewardMultiplierBps: number;
  /** Ledger timestamp (seconds since epoch) when the stake was created. */
  stakedAt: number | null;
  /** Whether the verifier is registered in the contract. */
  isRegistered: boolean;
  /** Minimum stake required to register, formatted as a decimal string. */
  minStake: string;
  /** Amount slashed from the stake, formatted as a decimal string. */
  slashed: string;
  /** Unbonding entries awaiting maturity. */
  unbondings: UnbondingView[];
}

/** Result of a staking contract transaction submission. */
export interface StakeTransactionResult {
  hash: string;
  status: 'success' | 'pending' | 'failed';
  error?: string;
}

export interface UseVerifierStakeResult {
  position: VerifierStakePosition | null;
  isLoading: boolean;
  isSubmitting: boolean;
  error: string | null;
  /** Remaining lockup time in milliseconds (0 when unlocked or unknown). */
  remainingLockupMs: number;
  /** Whether the active lockup period has not yet elapsed. */
  isLocked: boolean;
  /** Whether there is no active lockup period. */
  isUnlocked: boolean;
  /** Estimated annual rewards for the current stake, as a decimal string. */
  estimatedRewards: string;
  /** Total matured unbondings available to withdraw, as a decimal string. */
  withdrawable: string;
  /** Earliest pending unbonding completion timestamp (seconds), if any. */
  nextUnbondingAt: number | null;
  /** Re-fetch the position from the contract. */
  refresh: () => Promise<void>;
  /** Register the verifier by depositing the minimum stake. */
  register: () => Promise<StakeTransactionResult>;
  /**
   * Top up the stake. When `lockupSeconds` is greater than zero the added
   * amount is locked via `lock_stake` for the requested duration.
   */
  deposit: (amount: string, lockupSeconds?: number) => Promise<StakeTransactionResult>;
  /** Begin unbonding the entire stake (14-day unbonding period). */
  unstake: () => Promise<StakeTransactionResult>;
  /** Withdraw matured unbondings. */
  withdraw: () => Promise<StakeTransactionResult>;
}

const DEFAULT_RPC_URL = 'https://soroban-testnet.stellar.org';
const DEFAULT_NETWORK_PASSPHRASE = Networks.TESTNET;
const DEFAULT_CONTRACT_ID = '';
const STROOPS_PER_UNIT = 10_000_000n;
const STROOPS_DECIMALS = 7;
const BPS_DENOMINATOR = 10_000;
/** UI baseline verifier APY before applying the contract's lockup multiplier. */
const BASE_APY_BPS = 1250;
const DEFAULT_REWARD_MULTIPLIER_BPS = 10_000;
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;
const DEFAULT_POLL_INTERVAL_MS = 1500;
const DEFAULT_MAX_POLL_ATTEMPTS = 20;

function resolveConfig(config: VerifierStakeConfig) {
  const env = typeof process !== 'undefined' ? process.env : undefined;
  return {
    rpcUrl: config.rpcUrl ?? env?.NEXT_PUBLIC_SOROBAN_RPC_URL ?? DEFAULT_RPC_URL,
    networkPassphrase:
      config.networkPassphrase ??
      env?.NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE ??
      env?.NEXT_PUBLIC_NETWORK_PASSPHRASE ??
      DEFAULT_NETWORK_PASSPHRASE,
    contractId:
      config.contractId ?? env?.NEXT_PUBLIC_VERIFIER_STAKING_CONTRACT_ID ?? DEFAULT_CONTRACT_ID,
    walletAddress: config.walletAddress ?? null,
    signTransaction: config.signTransaction,
  };
}

function toBigInt(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return BigInt(Math.trunc(value));
  if (typeof value === 'string' && value.trim() !== '') {
    try {
      return BigInt(value.trim());
    } catch {
      return 0n;
    }
  }
  return 0n;
}

/**
 * Converts an on-chain base-unit amount (7 decimals) to a human-readable
 * decimal string without trailing zeros.
 */
export function formatUnits(raw: unknown): string {
  const value = toBigInt(raw);
  if (value <= 0n) return '0';
  const whole = value / STROOPS_PER_UNIT;
  const fraction = (value % STROOPS_PER_UNIT)
    .toString()
    .padStart(STROOPS_DECIMALS, '0')
    .replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

export function toStroops(amount: string): bigint {
  const trimmed = amount.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(trimmed)) {
    throw new Error(
      `Invalid amount "${amount}": expected a positive number with up to ${STROOPS_DECIMALS} decimals`
    );
  }
  const [whole, fraction = ''] = trimmed.split('.');
  return BigInt(whole) * STROOPS_PER_UNIT + BigInt(fraction.padEnd(STROOPS_DECIMALS, '0') || '0');
}

function pickRecord(raw: unknown): Record<string, unknown> | null {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return null;
}

export function parseVerifierStake(
  raw: unknown
): { amount: string; stakedAt: number | null; slashed: string } | null {
  if (raw === null || raw === undefined) return null;

  let amountRaw: unknown;
  let stakedAtRaw: unknown;
  let slashedRaw: unknown;

  if (Array.isArray(raw)) {
    [, , amountRaw, stakedAtRaw, slashedRaw] = raw as unknown[];
  } else {
    const record = pickRecord(raw);
    if (!record) return null;
    amountRaw = record.amount ?? record.stake ?? 0;
    stakedAtRaw = record.staked_at ?? record.stakedAt ?? null;
    slashedRaw = record.slashed ?? 0;
  }

  const stakedAt = toBigInt(stakedAtRaw);
  return {
    amount: formatUnits(amountRaw),
    stakedAt: stakedAt > 0n ? Number(stakedAt) : null,
    slashed: formatUnits(slashedRaw),
  };
}

export function parseStakeLockup(
  raw: unknown
): { amount: string; lockedAt: number; unlockAt: number } | null {
  if (raw === null || raw === undefined) return null;

  let amountRaw: unknown;
  let lockedAtRaw: unknown;
  let unlockAtRaw: unknown;

  if (Array.isArray(raw)) {
    [, amountRaw, lockedAtRaw, unlockAtRaw] = raw as unknown[];
  } else {
    const record = pickRecord(raw);
    if (!record) return null;
    amountRaw = record.amount ?? 0;
    lockedAtRaw = record.locked_at ?? record.lockedAt ?? 0;
    unlockAtRaw = record.unlock_at ?? record.unlockAt ?? 0;
  }

  const amount = toBigInt(amountRaw);
  if (amount <= 0n) return null;
  return {
    amount: formatUnits(amount),
    lockedAt: Number(toBigInt(lockedAtRaw)),
    unlockAt: Number(toBigInt(unlockAtRaw)),
  };
}

export function parseUnbondings(raw: unknown): UnbondingView[] {
  if (!Array.isArray(raw)) return [];
  const views: UnbondingView[] = [];
  for (const entry of raw) {
    let amountRaw: unknown;
    let completionRaw: unknown;
    if (Array.isArray(entry)) {
      [amountRaw, completionRaw] = entry as unknown[];
    } else {
      const record = pickRecord(entry);
      if (!record) continue;
      amountRaw = record.amount ?? 0;
      completionRaw = record.completion_time ?? record.completionTime ?? 0;
    }
    const amount = toBigInt(amountRaw);
    const completionTime = Number(toBigInt(completionRaw));
    if (amount <= 0n || completionTime <= 0) continue;
    views.push({ amount: formatUnits(amount), completionTime });
  }
  return views;
}

export function computeRemainingLockupMs(
  unlockAtSeconds: number | null,
  nowMs: number = Date.now()
): number {
  if (!unlockAtSeconds || !Number.isFinite(unlockAtSeconds) || unlockAtSeconds <= 0) return 0;
  return Math.max(0, unlockAtSeconds * 1000 - nowMs);
}

export function computeEffectiveApyBps(rewardMultiplierBps: number): number {
  if (!Number.isFinite(rewardMultiplierBps) || rewardMultiplierBps <= 0) {
    return BASE_APY_BPS;
  }
  return Math.round((BASE_APY_BPS * rewardMultiplierBps) / BPS_DENOMINATOR);
}

export function computeEstimatedAnnualRewards(amount: string, apyBps: number): string {
  if (apyBps <= 0) return '0';
  try {
    const principal = toStroops(amount);
    if (principal <= 0n) return '0';
    return formatUnits((principal * BigInt(Math.round(apyBps))) / BigInt(BPS_DENOMINATOR));
  } catch {
    return '0';
  }
}

export function useVerifierStake(config: VerifierStakeConfig = {}): UseVerifierStakeResult {
  const { rpcUrl, networkPassphrase, contractId, walletAddress, signTransaction } =
    resolveConfig(config);

  const server = useMemo(() => new SorobanRpc.Server(rpcUrl), [rpcUrl]);
  const [position, setPosition] = useState<VerifierStakePosition | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState<number>(() => Date.now());
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  const refresh = useCallback(async () => {
    const requestId = ++requestIdRef.current;

    if (!walletAddress) {
      setPosition(null);
      setError(null);
      setIsLoading(false);
      return;
    }

    if (!contractId) {
      const message = 'Verifier staking contract is not configured for this environment.';
      console.warn(`[useVerifierStake] ${message}`);
      setError(message);
      setPosition(null);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const contract = new Contract(contractId);
      const verifier = new Address(walletAddress).toScVal();
      const account = await server.getAccount(walletAddress);

      const read = async (method: string, args: xdr.ScVal[] = []) => {
        const tx = new TransactionBuilder(account, {
          fee: BASE_FEE,
          networkPassphrase,
        })
          .addOperation(contract.call(method, ...args))
          .setTimeout(30)
          .build();
        const simulation = await server.simulateTransaction(tx);
        if (SorobanRpc.Api.isSimulationError(simulation)) {
          throw new Error(simulation.error || `Unable to simulate ${method}.`);
        }
        return simulation.result?.retval ? scValToNative(simulation.result.retval) : null;
      };

      const [stakeRaw, lockupRaw, multiplierRaw, unbondingsRaw, minStakeRaw, registeredRaw] =
        await Promise.all([
          read('get_stake', [verifier]),
          read('get_lockup', [verifier]),
          read('reward_multiplier_bps', [verifier]),
          read('get_unbondings', [verifier]),
          read('get_min_stake'),
          read('is_registered', [verifier]),
        ]);

      if (requestId !== requestIdRef.current || !mountedRef.current) return;

      const stake = parseVerifierStake(stakeRaw);
      const lockup = parseStakeLockup(lockupRaw);
      const parsedMultiplier = Number(toBigInt(multiplierRaw));
      const rewardMultiplierBps =
        parsedMultiplier > 0 ? parsedMultiplier : DEFAULT_REWARD_MULTIPLIER_BPS;
      const apyBps = computeEffectiveApyBps(rewardMultiplierBps);
      const unbondings = parseUnbondings(unbondingsRaw);

      setPosition({
        amount: stake?.amount ?? '0',
        lockedCollateral: lockup?.amount ?? '0',
        lockupExpiry: lockup?.unlockAt ?? null,
        apyBps,
        apy: apyBps / 100,
        rewardMultiplierBps,
        stakedAt: stake?.stakedAt ?? null,
        isRegistered: typeof registeredRaw === 'boolean' ? registeredRaw : Boolean(stake),
        minStake: formatUnits(minStakeRaw ?? 0),
        slashed: stake?.slashed ?? '0',
        unbondings,
      });
    } catch (err) {
      if (requestId !== requestIdRef.current || !mountedRef.current) return;
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[useVerifierStake] Failed to fetch stake position: ${message}`);
      setError(message);
      setPosition(null);
    } finally {
      if (requestId === requestIdRef.current && mountedRef.current) setIsLoading(false);
    }
  }, [contractId, networkPassphrase, server, walletAddress]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const submit = useCallback(
    async (method: string, args: xdr.ScVal[], label: string): Promise<StakeTransactionResult> => {
      if (!contractId) {
        const message = 'Verifier staking contract is not configured for this environment.';
        console.warn(`[useVerifierStake] ${message}`);
        setError(message);
        throw new Error(message);
      }
      if (!walletAddress) {
        const message = 'Connect a wallet before staking.';
        console.warn(`[useVerifierStake] ${message}`);
        setError(message);
        throw new Error(message);
      }
      if (!signTransaction) {
        const message = 'Connected wallet does not support transaction signing.';
        console.warn(`[useVerifierStake] ${message}`);
        setError(message);
        throw new Error(message);
      }

      setIsSubmitting(true);
      setError(null);

      try {
        const contract = new Contract(contractId);
        const account = await server.getAccount(walletAddress);
        const tx = new TransactionBuilder(account, {
          fee: BASE_FEE,
          networkPassphrase,
        })
          .addOperation(contract.call(method, ...args))
          .setTimeout(60)
          .build();

        const simulation = await server.simulateTransaction(tx);
        if (SorobanRpc.Api.isSimulationError(simulation)) {
          throw new Error(simulation.error || `Unable to simulate ${method}.`);
        }

        const prepared = await server.prepareTransaction(tx);
        const signedXdr = await signTransaction(prepared.toXDR(), networkPassphrase);
        if (!signedXdr) {
          throw new Error('Wallet did not return a signed transaction.');
        }

        const signedTx = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);
        const sendResponse = await server.sendTransaction(signedTx);

        if (sendResponse.status === 'ERROR') {
          const detail =
            sendResponse.errorResult?.toXDR?.('base64') ?? `${label} transaction failed.`;
          throw new Error(detail);
        }

        const hash = sendResponse.hash;
        let confirmed = false;

        for (let attempt = 0; attempt < DEFAULT_MAX_POLL_ATTEMPTS; attempt += 1) {
          const result = await server.getTransaction(hash);

          if (result.status === 'SUCCESS') {
            confirmed = true;
            break;
          }
          if (result.status === 'FAILED') {
            throw new Error(`${label} transaction failed on-chain.`);
          }

          await new Promise((resolve) => setTimeout(resolve, DEFAULT_POLL_INTERVAL_MS));
        }

        if (!confirmed) {
          throw new Error(
            `Timed out waiting for the ${label.toLowerCase()} transaction to confirm.`
          );
        }

        try {
          await refresh();
        } catch (refreshError) {
          const message =
            refreshError instanceof Error ? refreshError.message : String(refreshError);
          console.warn(
            `[useVerifierStake] Transaction confirmed but refreshing failed: ${message}`
          );
        }

        return { hash, status: 'success' };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`[useVerifierStake] ${method} failed: ${message}`);
        if (mountedRef.current) setError(message);
        throw err instanceof Error ? err : new Error(message);
      } finally {
        if (mountedRef.current) setIsSubmitting(false);
      }
    },
    [contractId, networkPassphrase, refresh, server, signTransaction, walletAddress]
  );

  const requireVerifierAddress = useCallback((): xdr.ScVal => {
    if (!walletAddress) {
      const message = 'Connect a wallet before staking.';
      console.warn(`[useVerifierStake] ${message}`);
      setError(message);
      throw new Error(message);
    }
    return new Address(walletAddress).toScVal();
  }, [walletAddress]);

  const register = useCallback(
    (): Promise<StakeTransactionResult> =>
      submit('register', [requireVerifierAddress()], 'Registration'),
    [requireVerifierAddress, submit]
  );

  const deposit = useCallback(
    (amount: string, lockupSeconds = 0): Promise<StakeTransactionResult> => {
      let stroops: bigint;
      try {
        stroops = toStroops(amount);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`[useVerifierStake] ${message}`);
        setError(message);
        return Promise.reject(err instanceof Error ? err : new Error(message));
      }

      if (stroops <= 0n) {
        const message = 'Deposit amount must be greater than zero.';
        console.warn(`[useVerifierStake] ${message}`);
        setError(message);
        return Promise.reject(new Error(message));
      }

      const duration = Math.trunc(lockupSeconds);
      if (!Number.isFinite(duration) || duration < 0 || duration > ONE_YEAR_SECONDS) {
        const message = 'Lockup duration must be between 0 and 365 days.';
        console.warn(`[useVerifierStake] ${message}`);
        setError(message);
        return Promise.reject(new Error(message));
      }

      const verifier = requireVerifierAddress();
      const amountScVal = nativeToScVal(stroops, { type: 'i128' });

      if (duration > 0) {
        return submit(
          'lock_stake',
          [verifier, amountScVal, nativeToScVal(duration, { type: 'u64' })],
          'Lock stake'
        );
      }

      return submit('stake', [verifier, amountScVal], 'Stake');
    },
    [requireVerifierAddress, submit]
  );

  const unstake = useCallback(
    (): Promise<StakeTransactionResult> => submit('unstake', [requireVerifierAddress()], 'Unstake'),
    [requireVerifierAddress, submit]
  );

  const withdraw = useCallback(
    (): Promise<StakeTransactionResult> =>
      submit('withdraw', [requireVerifierAddress()], 'Withdraw'),
    [requireVerifierAddress, submit]
  );

  const remainingLockupMs = useMemo(
    () => computeRemainingLockupMs(position?.lockupExpiry ?? null, now),
    [position?.lockupExpiry, now]
  );

  const isLocked = remainingLockupMs > 0;
  const isUnlocked = !isLocked;
  const estimatedRewards = useMemo(
    () => (position ? computeEstimatedAnnualRewards(position.amount, position.apyBps) : '0'),
    [position]
  );

  const withdrawable = useMemo(() => {
    if (!position) return '0';
    const nowSeconds = now / 1000;
    let total = 0n;
    for (const entry of position.unbondings) {
      if (entry.completionTime <= nowSeconds) {
        try {
          total += toStroops(entry.amount);
        } catch {
          // Ignore malformed entries; they are filtered when parsed.
        }
      }
    }
    return formatUnits(total);
  }, [position, now]);

  const nextUnbondingAt = useMemo(() => {
    if (!position) return null;
    const nowSeconds = now / 1000;
    const pending = position.unbondings
      .map((entry) => entry.completionTime)
      .filter((completionTime) => completionTime > nowSeconds)
      .sort((a, b) => a - b);
    return pending[0] ?? null;
  }, [position, now]);

  return {
    position,
    isLoading,
    isSubmitting,
    error,
    remainingLockupMs,
    isLocked,
    isUnlocked,
    estimatedRewards,
    withdrawable,
    nextUnbondingAt,
    refresh,
    register,
    deposit,
    unstake,
    withdraw,
  };
}

export default useVerifierStake;

export const __testHelpers = {
  toStroops,
  formatUnits,
  parseVerifierStake,
  parseStakeLockup,
  parseUnbondings,
  computeRemainingLockupMs,
  computeEffectiveApyBps,
  computeEstimatedAnnualRewards,
};
