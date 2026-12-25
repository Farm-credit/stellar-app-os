/**
 * Soroban client helpers for the `bonus-pool` and `farmer-bonus-pool`
 * contracts (Issue #2024).
 *
 * Reads are performed via RPC simulation and need no signer. Claim submission
 * uses the configured platform signer only when both contract + signer env
 * vars are present; otherwise callers fall back to local optimistic claim
 * settlement (used in local/demo environments without deployed contracts).
 */

import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  SorobanRpc,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';

const STROOPS_PER_UNIT = 10_000_000;

export interface BonusPoolRpcConfig {
  rpcUrl: string;
  contractId: string;
  passphrase: string;
  signerSecret?: string;
}

function getRpcUrl(): string | undefined {
  return (
    process.env.SOROBAN_RPC_URL ??
    process.env.STELLAR_RPC_URL ??
    process.env.NEXT_PUBLIC_SOROBAN_RPC_URL
  );
}

function getNetworkPassphrase(): string {
  return (
    process.env.STELLAR_NETWORK_PASSPHRASE ??
    (process.env.STELLAR_NETWORK === 'public' || process.env.STELLAR_NETWORK === 'mainnet'
      ? Networks.PUBLIC
      : Networks.TESTNET)
  );
}

function buildConfig(contractId: string | undefined, withSigner = false): BonusPoolRpcConfig | null {
  const rpcUrl = getRpcUrl();
  if (!rpcUrl || !contractId) return null;
  return {
    rpcUrl,
    contractId,
    passphrase: getNetworkPassphrase(),
    signerSecret: withSigner
      ? process.env.BONUS_POOL_SIGNER_SECRET ??
        process.env.BONUS_POOL_FARMER_SECRET ??
        process.env.STELLAR_FEE_PAYER_SECRET
      : undefined,
  };
}

export function getBonusPoolRpcConfig(): BonusPoolRpcConfig | null {
  const contractId =
    process.env.BONUS_POOL_CONTRACT_ID ??
    process.env.NEXT_PUBLIC_BONUS_POOL_CONTRACT_ID ??
    process.env.NEXT_PUBLIC_CONTRACT_BONUS_POOL;
  return buildConfig(contractId, true);
}

export function getFarmerBonusPoolRpcConfig(): BonusPoolRpcConfig | null {
  const contractId =
    process.env.FARMER_BONUS_POOL_CONTRACT_ID ??
    process.env.NEXT_PUBLIC_FARMER_BONUS_POOL_CONTRACT_ID ??
    process.env.NEXT_PUBLIC_CONTRACT_FARMER_BONUS_POOL;
  return buildConfig(contractId);
}

async function simulateContractRead(
  config: BonusPoolRpcConfig,
  method: string,
  args: xdr.ScVal[] = []
): Promise<unknown | null> {
  try {
    const server = new SorobanRpc.Server(config.rpcUrl, { allowHttp: false });
    const probe = Keypair.random().publicKey();
    const tx = new TransactionBuilder(new Account(probe, '0'), {
      fee: BASE_FEE,
      networkPassphrase: config.passphrase,
    })
      .addOperation(new Contract(config.contractId).call(method, ...args))
      .setTimeout(0)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (SorobanRpc.Api.isSimulationError(sim)) return null;
    const retval = (sim as unknown as { result?: { retval?: unknown } }).result?.retval;
    if (!retval) return null;
    return scValToNative(retval as never);
  } catch {
    return null;
  }
}

function toUnits(raw: unknown): number | null {
  const numeric =
    typeof raw === 'bigint' || typeof raw === 'number'
      ? Number(raw)
      : typeof raw === 'string'
        ? Number(raw)
        : Number.NaN;
  if (!Number.isFinite(numeric)) return null;
  return numeric / STROOPS_PER_UNIT;
}

function toInteger(raw: unknown): number | null {
  const numeric =
    typeof raw === 'bigint' || typeof raw === 'number' ? Number(raw) : Number.NaN;
  return Number.isInteger(numeric) ? numeric : null;
}

/**
 * Reads the live unallocated pool balance from `bonus-pool::get_pool_balance`.
 * Returns null when the contract/RPC is not configured or the read fails.
 */
export async function readBonusPoolBalance(): Promise<number | null> {
  const config = getBonusPoolRpcConfig();
  if (!config) return null;
  const raw = await simulateContractRead(config, 'get_pool_balance');
  return toUnits(raw);
}

export interface FarmerBonusPoolSnapshot {
  currentQuarter: number;
  quarterPoolXlm: number;
  farmerPayoutXlm: number;
  farmerDistributed: boolean;
  hasPerformance: boolean;
}

/**
 * Reads the live state of `farmer-bonus-pool` for the farmer address:
 * the open quarter, its accrued pool, and the farmer's recorded
 * performance / payout / distribution status for that quarter.
 * Returns null when the contract/RPC is not configured or the read fails.
 */
export async function readFarmerBonusPoolSnapshot(
  farmerAddress: string
): Promise<FarmerBonusPoolSnapshot | null> {
  const config = getFarmerBonusPoolRpcConfig();
  if (!config) return null;
  if (!/^G[A-Z2-7]{55}$/.test(farmerAddress)) return null;

  const currentQuarterRaw = await simulateContractRead(config, 'current_quarter');
  const currentQuarter = toInteger(currentQuarterRaw);
  if (currentQuarter === null || currentQuarter < 0) return null;

  const quarterArg = nativeToScVal(currentQuarter, { type: 'u32' });
  const farmerArg = Address.fromString(farmerAddress).toScVal();

  const [poolRaw, payoutRaw, distributedRaw, performanceRaw] = await Promise.all([
    simulateContractRead(config, 'quarter_pool', [quarterArg]),
    simulateContractRead(config, 'payout', [quarterArg, farmerArg]),
    simulateContractRead(config, 'is_distributed', [quarterArg]),
    simulateContractRead(config, 'performance', [quarterArg, farmerArg]),
  ]);

  return {
    currentQuarter,
    quarterPoolXlm: toUnits(poolRaw) ?? 0,
    farmerPayoutXlm: toUnits(payoutRaw) ?? 0,
    farmerDistributed: Boolean(distributedRaw),
    hasPerformance: performanceRaw !== null && performanceRaw !== undefined,
  };
}

/**
 * Reads the current open quarter's accrued balance from `farmer-bonus-pool`.
 * Returns null when the contract/RPC is not configured or the read fails.
 */
export async function readFarmerBonusPoolBalance(): Promise<number | null> {
  const config = getFarmerBonusPoolRpcConfig();
  if (!config) return null;

  const currentQuarter = toInteger(await simulateContractRead(config, 'current_quarter'));
  if (currentQuarter === null || currentQuarter < 0) return null;

  const raw = await simulateContractRead(config, 'quarter_pool', [
    nativeToScVal(currentQuarter, { type: 'u32' }),
  ]);
  return toUnits(raw);
}

export interface OnChainClaimResult {
  transactionHash: string;
  contractId: string;
  method: 'claim';
}

/**
 * Submits `bonus-pool::claim(farmer, period)` on-chain when a contract and
 * signer are configured. Returns null when on-chain submission is unavailable
 * so the caller can settle the claim locally.
 */
export async function submitBonusPoolClaim(
  farmerAddress: string,
  period: number
): Promise<OnChainClaimResult | null> {
  const config = getBonusPoolRpcConfig();
  if (!config || !config.signerSecret) return null;

  try {
    const server = new SorobanRpc.Server(config.rpcUrl, { allowHttp: false });
    const signer = Keypair.fromSecret(config.signerSecret);
    // bonus-pool::claim requires the farmer's own authorization. Refuse to
    // submit with a mismatched signer so we never record an optimistic local
    // claim while the on-chain claim is rejected.
    if (signer.publicKey() !== farmerAddress) return null;
    const sourceAccount = await server.getAccount(signer.publicKey());
    const contract = new Contract(config.contractId);

    const tx = new TransactionBuilder(sourceAccount, {
      fee: BASE_FEE,
      networkPassphrase: config.passphrase,
    })
      .addOperation(
        contract.call(
          'claim',
          Address.fromString(farmerAddress).toScVal(),
          nativeToScVal(period, { type: 'u32' })
        )
      )
      .setTimeout(30)
      .build();

    const simulation = await server.simulateTransaction(tx);
    if (SorobanRpc.Api.isSimulationError(simulation)) return null;

    const prepared = SorobanRpc.assembleTransaction(tx, simulation).build();
    prepared.sign(signer);

    const sent = await server.sendTransaction(prepared);
    if (sent.status === 'ERROR') return null;

    for (let attempt = 0; attempt < 10; attempt++) {
      const result = await server.getTransaction(sent.hash);
      if (result.status === SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
        return {
          transactionHash: sent.hash,
          contractId: config.contractId,
          method: 'claim',
        };
      }
      if (result.status === SorobanRpc.Api.GetTransactionStatus.FAILED) {
        return null;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return null;
  } catch {
    return null;
  }
}
