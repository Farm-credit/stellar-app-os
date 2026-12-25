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

const DEFAULT_RPC_URL = 'https://soroban-testnet.stellar.org';
const DEFAULT_NETWORK_PASSPHRASE = Networks.TESTNET;
const CREDITS_DECIMALS = 7;
const BASE_UNITS_PER_CREDIT = 10n ** BigInt(CREDITS_DECIMALS);
const DEFAULT_POLL_INTERVAL_MS = 1500;
const DEFAULT_MAX_POLL_ATTEMPTS = 20;

export interface RewardCreditsConfig {
  rpcUrl?: string;
  networkPassphrase?: string;
  contractId?: string;
  signTransaction?: (xdr: string, networkPassphrase: string) => Promise<string>;
}

export interface ClaimableCredits {
  unlocked: string;
  pending: string;
  totalClaimed: string;
  total?: string;
  currency?: string;
}

export interface ClaimCreditsResult {
  success: boolean;
  txHash: string;
}

export interface UseUnlockedCreditsResult {
  credits: ClaimableCredits | null;
  isLoading: boolean;
  error: string | null;
  refetch: () => Promise<void>;
}

export interface UseClaimCreditsResult {
  claimCredits: (amount: string) => Promise<ClaimCreditsResult>;
  isClaiming: boolean;
  error: string | null;
}

function resolveConfig(config: RewardCreditsConfig) {
  const env = typeof process !== 'undefined' ? process.env : undefined;
  return {
    rpcUrl: config.rpcUrl ?? env?.NEXT_PUBLIC_SOROBAN_RPC_URL ?? DEFAULT_RPC_URL,
    networkPassphrase:
      config.networkPassphrase ??
      env?.NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE ??
      env?.NEXT_PUBLIC_NETWORK_PASSPHRASE ??
      DEFAULT_NETWORK_PASSPHRASE,
    contractId:
      config.contractId ??
      env?.NEXT_PUBLIC_REWARDS_CONTRACT_ID ??
      env?.NEXT_PUBLIC_CONTRACT_REWARDS ??
      '',
    signTransaction: config.signTransaction,
  };
}

function toInteger(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return BigInt(Math.trunc(value));
  }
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
export function formatBaseUnits(raw: unknown): string {
  const value = toInteger(raw);
  if (value <= 0n) return '0';
  const whole = value / BASE_UNITS_PER_CREDIT;
  const fraction = (value % BASE_UNITS_PER_CREDIT)
    .toString()
    .padStart(CREDITS_DECIMALS, '0')
    .replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

export function toBaseUnits(amount: string): bigint {
  const trimmed = amount.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(trimmed)) {
    throw new Error(
      `Invalid amount "${amount}": expected a positive number with up to ${CREDITS_DECIMALS} decimals`
    );
  }
  const [whole, fraction = ''] = trimmed.split('.');
  return (
    BigInt(whole) * BASE_UNITS_PER_CREDIT + BigInt(fraction.padEnd(CREDITS_DECIMALS, '0') || '0')
  );
}

export function parseClaimableCredits(raw: unknown): ClaimableCredits {
  if (Array.isArray(raw)) {
    return {
      unlocked: formatBaseUnits(raw[0]),
      pending: formatBaseUnits(raw[1]),
      totalClaimed: formatBaseUnits(raw[2]),
    };
  }

  if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>;
    return {
      unlocked: formatBaseUnits(record.unlocked ?? record.claimable ?? 0),
      pending: formatBaseUnits(record.pending ?? 0),
      totalClaimed: formatBaseUnits(record.total_claimed ?? record.totalClaimed ?? 0),
      ...(record.total !== undefined ? { total: formatBaseUnits(record.total) } : {}),
      ...(typeof record.currency === 'string' ? { currency: record.currency } : {}),
    };
  }

  return { unlocked: '0', pending: '0', totalClaimed: '0' };
}

async function simulateRead(
  server: SorobanRpc.Server,
  contractId: string,
  networkPassphrase: string,
  sourceAddress: string,
  method: string,
  args: xdr.ScVal[]
) {
  const contract = new Contract(contractId);
  const account = await server.getAccount(sourceAddress);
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

  return simulation.result?.retval;
}

export function useUnlockedCredits(
  address: string | null,
  config: RewardCreditsConfig = {}
): UseUnlockedCreditsResult {
  const { rpcUrl, networkPassphrase, contractId } = resolveConfig(config);

  const server = useMemo(() => new SorobanRpc.Server(rpcUrl), [rpcUrl]);
  const [credits, setCredits] = useState<ClaimableCredits | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refetch = useCallback(async () => {
    const requestId = ++requestIdRef.current;

    if (!address) {
      setCredits(null);
      setError(null);
      setIsLoading(false);
      return;
    }

    if (!contractId) {
      const message = 'Rewards contract ID is not configured (NEXT_PUBLIC_REWARDS_CONTRACT_ID).';
      console.warn(`[useUnlockedCredits] ${message}`);
      setError(message);
      setCredits(null);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const retval = await simulateRead(
        server,
        contractId,
        networkPassphrase,
        address,
        'get_claimable_credits',
        [new Address(address).toScVal()]
      );

      if (requestId !== requestIdRef.current || !mountedRef.current) return;

      if (!retval) {
        console.warn(
          '[useUnlockedCredits] Simulation returned no value for get_claimable_credits; treating balance as zero.'
        );
        setCredits({ unlocked: '0', pending: '0', totalClaimed: '0' });
        return;
      }

      setCredits(parseClaimableCredits(scValToNative(retval)));
    } catch (err) {
      if (requestId !== requestIdRef.current || !mountedRef.current) return;
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[useUnlockedCredits] Unable to load claimable credits: ${message}`);
      setError('Unable to load your unlocked CARBON credits.');
      setCredits(null);
    } finally {
      if (requestId === requestIdRef.current && mountedRef.current) {
        setIsLoading(false);
      }
    }
  }, [address, contractId, networkPassphrase, server]);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  return { credits, isLoading, error, refetch };
}

export function useClaimCredits(
  address: string | null,
  config: RewardCreditsConfig = {}
): UseClaimCreditsResult {
  const { rpcUrl, networkPassphrase, contractId, signTransaction } = resolveConfig(config);
  const server = useMemo(() => new SorobanRpc.Server(rpcUrl), [rpcUrl]);

  const [isClaiming, setIsClaiming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const claimCredits = useCallback(
    async (amount: string): Promise<ClaimCreditsResult> => {
      if (!address) {
        const message = 'Connect your wallet to claim CARBON credits.';
        console.warn(`[useClaimCredits] ${message}`);
        setError(message);
        throw new Error(message);
      }

      if (!contractId) {
        const message = 'Rewards contract ID is not configured (NEXT_PUBLIC_REWARDS_CONTRACT_ID).';
        console.warn(`[useClaimCredits] ${message}`);
        setError(message);
        throw new Error(message);
      }

      if (!signTransaction) {
        const message = 'Connected wallet does not support transaction signing.';
        console.warn(`[useClaimCredits] ${message}`);
        setError(message);
        throw new Error(message);
      }

      let baseUnits: bigint;
      try {
        baseUnits = toBaseUnits(amount);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`[useClaimCredits] ${message}`);
        setError(message);
        throw err instanceof Error ? err : new Error(message);
      }

      if (baseUnits <= 0n) {
        const message = 'No unlocked CARBON credits available to claim.';
        console.warn(`[useClaimCredits] ${message}`);
        setError(message);
        throw new Error(message);
      }

      setIsClaiming(true);
      setError(null);

      try {
        const contract = new Contract(contractId);
        const account = await server.getAccount(address);
        const tx = new TransactionBuilder(account, {
          fee: BASE_FEE,
          networkPassphrase,
        })
          .addOperation(
            contract.call(
              'claim_rewards',
              new Address(address).toScVal(),
              nativeToScVal(baseUnits, { type: 'i128' })
            )
          )
          .setTimeout(60)
          .build();

        const simulation = await server.simulateTransaction(tx);
        if (SorobanRpc.Api.isSimulationError(simulation)) {
          throw new Error(simulation.error || 'Unable to simulate claim transaction.');
        }

        const prepared = await server.prepareTransaction(tx);
        const signedXdr = await signTransaction(prepared.toXDR(), networkPassphrase);
        if (!signedXdr) {
          throw new Error('Wallet did not return a signed transaction.');
        }

        const signedTx = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);
        const sendResponse = await server.sendTransaction(signedTx);

        if (sendResponse.status === 'ERROR') {
          const detail = sendResponse.errorResult?.toXDR?.('base64') ?? 'Claim transaction failed.';
          throw new Error(detail);
        }

        const txHash = sendResponse.hash;
        let confirmed = false;

        for (let attempt = 0; attempt < DEFAULT_MAX_POLL_ATTEMPTS; attempt += 1) {
          const result = await server.getTransaction(txHash);

          if (result.status === 'SUCCESS') {
            confirmed = true;
            break;
          }
          if (result.status === 'FAILED') {
            throw new Error('Claim transaction failed on-chain.');
          }

          await new Promise((resolve) => setTimeout(resolve, DEFAULT_POLL_INTERVAL_MS));
        }

        if (!confirmed) {
          throw new Error('Timed out waiting for the claim transaction to confirm.');
        }

        return { success: true, txHash };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`[useClaimCredits] Claim failed: ${message}`);
        if (mountedRef.current) setError(message);
        throw err instanceof Error ? err : new Error(message);
      } finally {
        if (mountedRef.current) setIsClaiming(false);
      }
    },
    [address, contractId, networkPassphrase, server, signTransaction]
  );

  return { claimCredits, isClaiming, error };
}

export const __testHelpers = {
  toBaseUnits,
  formatBaseUnits,
  parseClaimableCredits,
};
