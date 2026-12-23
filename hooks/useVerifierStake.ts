import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { Server } from '@stellar/stellar-sdk/rpc';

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
  signTransaction?: (xdrEnvelope: string) => Promise<string>;
}

/** On-chain stake position for a verifier. */
export interface VerifierStakePosition {
  /** Amount of collateral currently locked, in stroops (bigint-safe string). */
  lockedCollateral: string;
  /** Ledger timestamp (seconds since epoch) when the lockup expires. */
  lockupExpiry: number;
  /** Annual percentage yield expressed in basis points (e.g. 1250 = 12.5%). */
  apyBps: number;
  /** Total rewards accrued so far, in stroops. */
  accruedRewards: string;
}

/** Result of a deposit or withdraw submission. */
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
  /** Whether the lockup period has elapsed. */
  isUnlocked: boolean;
  /** Estimated rewards for the current position, in stroops. */
  estimatedRewards: string;
  /** Re-fetch the position from the contract. */
  refresh: () => Promise<void>;
  /** Build, simulate, sign and submit a deposit transaction. */
  deposit: (amount: string) => Promise<StakeTransactionResult>;
  /** Build, simulate, sign and submit a withdrawal transaction. */
  withdraw: (amount: string) => Promise<StakeTransactionResult>;
}

const DEFAULT_RPC_URL = 'https://soroban-testnet.stellar.org';
const DEFAULT_NETWORK_PASSPHRASE = Networks.TESTNET;
const DEFAULT_CONTRACT_ID = '';
const STROOPS_PER_UNIT = 10_000_000n;
const BPS_DENOMINATOR = 10_000;
const MS_PER_YEAR = 365 * 24 * 60 * 60 * 1000;

function resolveConfig(config: VerifierStakeConfig) {
  const env = typeof process !== 'undefined' ? process.env : undefined;
  return {
    rpcUrl: config.rpcUrl ?? env?.NEXT_PUBLIC_SOROBAN_RPC_URL ?? DEFAULT_RPC_URL,
    networkPassphrase:
      config.networkPassphrase ??
      env?.NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE ??
      DEFAULT_NETWORK_PASSPHRASE,
    contractId:
      config.contractId ??
      env?.NEXT_PUBLIC_VERIFIER_STAKING_CONTRACT_ID ??
      DEFAULT_CONTRACT_ID,
    walletAddress: config.walletAddress ?? null,
    signTransaction: config.signTransaction,
  };
}

function toBigInt(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return BigInt(Math.trunc(value));
  if (typeof value === 'string' && value.trim() !== '') {
    try {
      return BigInt(value);
    } catch {
      return 0n;
    }
  }
  return 0n;
}

function parsePosition(raw: unknown): VerifierStakePosition {
  // The contract may return a map or a tuple; normalise both shapes.
  if (Array.isArray(raw)) {
    const [locked, expiry, apy, rewards] = raw as unknown[];
    return {
      lockedCollateral: toBigInt(locked).toString(),
      lockupExpiry: Number(toBigInt(expiry)),
      apyBps: Number(toBigInt(apy)),
      accruedRewards: toBigInt(rewards).toString(),
    };
  }
  if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>;
    return {
      lockedCollateral: toBigInt(
        record.lockedCollateral ?? record.locked_collateral ?? record.collateral ?? 0,
      ).toString(),
      lockupExpiry: Number(
        toBigInt(record.lockupExpiry ?? record.lockup_expiry ?? record.expiry ?? 0),
      ),
      apyBps: Number(toBigInt(record.apyBps ?? record.apy_bps ?? record.apy ?? 0)),
      accruedRewards: toBigInt(
        record.accruedRewards ?? record.accrued_rewards ?? record.rewards ?? 0,
      ).toString(),
    };
  }
  return {
    lockedCollateral: '0',
    lockupExpiry: 0,
    apyBps: 0,
    accruedRewards: '0',
  };
}

function computeRemainingLockupMs(lockupExpirySeconds: number): number {
  if (!Number.isFinite(lockupExpirySeconds) || lockupExpirySeconds <= 0) return 0;
  const expiryMs = lockupExpirySeconds * 1000;
  return Math.max(0, expiryMs - Date.now());
}

function computeEstimatedRewards(position: VerifierStakePosition | null): string {
  if (!position) return '0';
  const principal = toBigInt(position.lockedCollateral);
  if (principal <= 0n || position.apyBps <= 0) return '0';
  const remainingMs = computeRemainingLockupMs(position.lockupExpiry);
  // Rewards accrue linearly over the remaining lockup window.
  const reward =
    (principal * BigInt(position.apyBps) * BigInt(Math.floor(remainingMs))) /
    (BigInt(BPS_DENOMINATOR) * BigInt(MS_PER_YEAR));
  return reward.toString();
}

function toStroops(amount: string): bigint {
  const trimmed = amount.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(trimmed)) {
    throw new Error(`Invalid amount "${amount}": expected a positive number with up to 7 decimals`);
  }
  const [whole, fraction = ''] = trimmed.split('.');
  const paddedFraction = fraction.padEnd(7, '0');
  return BigInt(whole) * STROOPS_PER_UNIT + BigInt(paddedFraction || '0');
}

export function useVerifierStake(config: VerifierStakeConfig = {}): UseVerifierStakeResult {
  const resolved = useMemo(() => resolveConfig(config), [config]);
  const { rpcUrl, networkPassphrase, contractId, walletAddress, signTransaction } = resolved;

  const [position, setPosition] = useState<VerifierStakePosition | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState<number>(() => Date.now());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Tick once per second so remaining lockup time stays fresh in the UI.
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  const server = useMemo(() => new Server(rpcUrl), [rpcUrl]);

  const refresh = useCallback(async () => {
    if (!contractId) {
      console.warn('[useVerifierStake] Missing contract id; skipping position fetch.');
      setPosition(null);
      return;
    }
    if (!walletAddress) {
      console.warn('[useVerifierStake] No wallet connected; skipping position fetch.');
      setPosition(null);
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const contract = new Contract(contractId);
      const sourceAccount = await server.getAccount(walletAddress);
      const tx = new TransactionBuilder(sourceAccount, {
        fee: BASE_FEE,
        networkPassphrase,
      })
        .addOperation(
          contract.call(
            'get_stake',
            new Address(walletAddress).toScVal(),
          ),
        )
        .setTimeout(30)
        .build();

      const simulation = await server.simulateTransaction(tx);
      if ('error' in simulation && simulation.error) {
        throw new Error(String(simulation.error));
      }
      const retval = 'result' in simulation ? simulation.result?.retval : undefined;
      if (!retval) {
        console.warn('[useVerifierStake] Simulation returned no result; treating position as empty.');
        if (mountedRef.current) setPosition(null);
        return;
      }
      const parsed = parsePosition(scValToNative(retval));
      if (mountedRef.current) setPosition(parsed);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn('[useVerifierStake] Failed to fetch stake position:', message);
      if (mountedRef.current) {
        setError(message);
        setPosition(null);
      }
    } finally {
      if (mountedRef.current) setIsLoading(false);
    }
  }, [contractId, walletAddress, networkPassphrase, server]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const submit = useCallback(
    async (method: 'deposit' | 'withdraw', amount: string): Promise<StakeTransactionResult> => {
      if (!contractId) {
        const message = 'Verifier staking contract id is not configured.';
        console.warn(`[useVerifierStake] ${message}`);
        setError(message);
        return { hash: '', status: 'failed', error: message };
      }
      if (!walletAddress) {
        const message = 'Connect a wallet before staking.';
        console.warn(`[useVerifierStake] ${message}`);
        setError(message);
        return { hash: '', status: 'failed', error: message };
      }
      if (!signTransaction) {
        const message = 'Wallet signer is unavailable.';
        console.warn(`[useVerifierStake] ${message}`);
        setError(message);
        return { hash: '', status: 'failed', error: message };
      }

      let stroops: bigint;
      try {
        stroops = toStroops(amount);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`[useVerifierStake] ${message}`);
        setError(message);
        return { hash: '', status: 'failed', error: message };
      }
      if (stroops <= 0n) {
        const message = 'Amount must be greater than zero.';
        console.warn(`[useVerifierStake] ${message}`);
        setError(message);
        return { hash: '', status: 'failed', error: message };
      }

      setIsSubmitting(true);
      setError(null);
      try {
        const contract = new Contract(contractId);
        const sourceAccount = await server.getAccount(walletAddress);
        const tx = new TransactionBuilder(sourceAccount, {
          fee: BASE_FEE,
          networkPassphrase,
        })
          .addOperation(
            contract.call(
              method,
              new Address(walletAddress).toScVal(),
              nativeToScVal(stroops, { type: 'i128' }),
            ),
          )
          .setTimeout(60)
          .build();

        const prepared = await server.prepareTransaction(tx);
        const signedXdr = await signTransaction(prepared.toXDR());
        const signedTx = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);

        const sendResponse = await server.sendTransaction(signedTx);
        if (sendResponse.status === 'ERROR') {
          const message = `Transaction submission failed: ${sendResponse.status}`;
          console.warn(`[useVerifierStake] ${message}`);
          setError(message);
          return { hash: sendResponse.hash ?? '', status: 'failed', error: message };
        }

        // Poll for confirmation with a bounded number of attempts.
        let finalStatus: 'success' | 'pending' | 'failed' = 'pending';
        let attempts = 0;
        while (attempts < 10) {
          attempts += 1;
          // eslint-disable-next-line no-await-in-loop
          const result = await server.getTransaction(sendResponse.hash);
          if (result.status === 'SUCCESS') {
            finalStatus = 'success';
            break;
          }
          if (result.status === 'FAILED') {
            finalStatus = 'failed';
            break;
          }
          // eslint-disable-next-line no-await-in-loop
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }

        if (finalStatus === 'failed') {
          const message = 'Transaction failed on-chain.';
          console.warn(`[useVerifierStake] ${message}`);
          setError(message);
          return { hash: sendResponse.hash, status: 'failed', error: message };
        }

        if (mountedRef.current) {
          await refresh();
        }
        return { hash: sendResponse.hash, status: finalStatus };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`[useVerifierStake] ${method} failed:`, message);
        if (mountedRef.current) setError(message);
        return { hash: '', status: 'failed', error: message };
      } finally {
        if (mountedRef.current) setIsSubmitting(false);
      }
    },
    [contractId, walletAddress, signTransaction, networkPassphrase, server, refresh],
  );

  const deposit = useCallback((amount: string) => submit('deposit', amount), [submit]);
  const withdraw = useCallback((amount: string) => submit('withdraw', amount), [submit]);

  const remainingLockupMs = useMemo(() => {
    if (!position) return 0;
    const expiryMs = position.lockupExpiry * 1000;
    return Math.max(0, expiryMs - now);
  }, [position, now]);

  const isUnlocked = remainingLockupMs === 0;
  const estimatedRewards = useMemo(() => computeEstimatedRewards(position), [position]);

  return {
    position,
    isLoading,
    isSubmitting,
    error,
    remainingLockupMs,
    isUnlocked,
    estimatedRewards,
    refresh,
    deposit,
    withdraw,
  };
}

export default useVerifierStake;

// Re-exported for tests that need to build deterministic keypairs without
// touching real network credentials.
export const __testHelpers = {
  toStroops,
  parsePosition,
  computeRemainingLockupMs,
  computeEstimatedRewards,
  makeTestKeypair: () => Keypair.random(),
  toScVal: (value: bigint) => nativeToScVal(value, { type: 'i128' }),
  fromScVal: (value: xdr.ScVal) => scValToNative(value),
};