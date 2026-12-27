import {
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  rpc,
  scValToNative,
  type xdr,
} from '@stellar/stellar-sdk';
import type { NetworkType } from '@/lib/types/wallet';

const SOROBAN_RPC: Record<NetworkType, string> = {
  testnet: 'https://soroban-testnet.stellar.org',
  mainnet: 'https://soroban-mainnet.stellar.org',
};

const GRAMS_PER_TON = 1_000_000;
const SYMBOL_PATTERN = /^[A-Za-z0-9_]{1,32}$/;

export interface CarbonCreditsContractState {
  /** Total credits ever issued, in metric tonnes of CO₂. */
  totalSupply: number;
  /** Credits still circulating (issued minus retired), in metric tonnes. */
  availableSupply: number;
  /** Permanently retired credits, in metric tonnes. */
  retiredSupply: number;
}

interface ContractRequestError extends Error {
  code?: string;
}

function withCode(message: string, code: string): ContractRequestError {
  const error = new Error(message) as ContractRequestError;
  error.code = code;
  return error;
}

function getNetwork(network?: NetworkType): NetworkType {
  if (network) return network;
  return process.env.NEXT_PUBLIC_STELLAR_NETWORK === 'mainnet' ? 'mainnet' : 'testnet';
}

function getRpcUrl(network: NetworkType): string {
  return process.env.NEXT_PUBLIC_SOROBAN_RPC_URL || SOROBAN_RPC[network];
}

function getNetworkPassphrase(network: NetworkType): string {
  return network === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;
}

function getContractId(): string {
  const id = process.env.NEXT_PUBLIC_CONTRACT_CARBON_CREDITS;
  if (!id) {
    throw new Error('NEXT_PUBLIC_CONTRACT_CARBON_CREDITS is not set');
  }
  return id;
}

function getFeePayerKeypair(): Keypair {
  const secret = process.env.STELLAR_FEE_PAYER_SECRET;
  if (!secret) {
    throw new Error('STELLAR_FEE_PAYER_SECRET is not set');
  }
  return Keypair.fromSecret(secret);
}

function simulationRetval(result: unknown): xdr.ScVal {
  const retval = (result as { result?: { retval?: xdr.ScVal } })?.result?.retval;
  if (!retval) {
    throw new Error('Carbon credits simulation returned no contract value');
  }
  return retval;
}

function toNonNegativeNumber(value: unknown): number {
  if (typeof value === 'bigint') {
    return value > 0n ? Number(value) : 0;
  }
  const numeric = Number(value ?? 0);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : 0;
}

async function simulateCreditSupply(network: NetworkType): Promise<Record<string, unknown>> {
  const server = new rpc.Server(getRpcUrl(network), { allowHttp: false });
  const feePayer = getFeePayerKeypair();
  const account = await server.getAccount(feePayer.publicKey());

  const transaction = new TransactionBuilder(account, {
    fee: '1000000',
    networkPassphrase: getNetworkPassphrase(network),
  })
    .addOperation(new Contract(getContractId()).call('credit_supply'))
    .setTimeout(30)
    .build();

  const simulation = await server.simulateTransaction(transaction);
  if (rpc.Api.isSimulationError(simulation)) {
    throw new Error(simulation.error ?? 'Carbon credits supply simulation failed');
  }

  const native = scValToNative(simulationRetval(simulation));
  if (!native || typeof native !== 'object') {
    throw new Error('Carbon credits supply returned an invalid value');
  }
  return native as Record<string, unknown>;
}

/**
 * Reads the carbon-credits contract supply snapshot for a project.
 *
 * The contract reports `CreditSupply` in grams of CO₂; the inventory API and
 * UI work in metric tonnes, so values are converted here. Returns `null` when
 * the contract has no issued or retired credits yet (including uninitialized
 * contracts) so callers can fall back to the PostgreSQL inventory.
 */
export async function getCarbonCreditsContractState(
  contractProjectId: string,
  network?: NetworkType
): Promise<CarbonCreditsContractState | null> {
  if (!SYMBOL_PATTERN.test(contractProjectId)) {
    throw withCode(`Invalid carbon project symbol: ${contractProjectId}`, 'PROJECT_NOT_FOUND');
  }

  const supply = await simulateCreditSupply(getNetwork(network));
  const issuedGrams = toNonNegativeNumber(supply.issued);
  const retiredGrams = toNonNegativeNumber(supply.retired);
  const circulatingRaw = supply.circulating;
  const circulatingGrams =
    circulatingRaw === undefined
      ? Math.max(0, issuedGrams - retiredGrams)
      : toNonNegativeNumber(circulatingRaw);

  if (issuedGrams === 0 && retiredGrams === 0 && circulatingGrams === 0) {
    return null;
  }

  return {
    totalSupply: issuedGrams / GRAMS_PER_TON,
    availableSupply: circulatingGrams / GRAMS_PER_TON,
    retiredSupply: retiredGrams / GRAMS_PER_TON,
  };
}
