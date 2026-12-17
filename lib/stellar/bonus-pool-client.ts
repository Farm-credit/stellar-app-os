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
} from '@stellar/stellar-sdk';

const STROOPS_PER_UNIT = 10_000_000;

export interface BonusPoolRpcConfig {
  rpcUrl: string;
  contractId: string;
  passphrase: string;
  signerSecret?: string;
}

export function getBonusPoolRpcConfig(): BonusPoolRpcConfig | null {
  const rpcUrl =
    process.env.SOROBAN_RPC_URL ??
    process.env.STELLAR_RPC_URL ??
    process.env.NEXT_PUBLIC_SOROBAN_RPC_URL;
  const contractId = process.env.BONUS_POOL_CONTRACT_ID;
  if (!rpcUrl || !contractId) return null;
  const passphrase =
    process.env.STELLAR_NETWORK_PASSPHRASE ??
    (process.env.STELLAR_NETWORK === 'public' || process.env.STELLAR_NETWORK === 'mainnet'
      ? Networks.PUBLIC
      : Networks.TESTNET);
  return {
    rpcUrl,
    contractId,
    passphrase,
    signerSecret:
      process.env.BONUS_POOL_SIGNER_SECRET ?? process.env.STELLAR_FEE_PAYER_SECRET,
  };
}

/**
 * Reads the live unallocated pool balance from `bonus-pool::get_pool_balance`.
 * Returns null when the contract/RPC is not configured or the read fails.
 */
export async function readBonusPoolBalance(): Promise<number | null> {
  const config = getBonusPoolRpcConfig();
  if (!config) return null;

  try {
    const server = new SorobanRpc.Server(config.rpcUrl, { allowHttp: false });
    const probe = Keypair.random().publicKey();
    const tx = new TransactionBuilder(new Account(probe, '0'), {
      fee: BASE_FEE,
      networkPassphrase: config.passphrase,
    })
      .addOperation(new Contract(config.contractId).call('get_pool_balance'))
      .setTimeout(0)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (SorobanRpc.Api.isSimulationError(sim)) return null;
    const retval = (sim as unknown as { result?: { retval?: unknown } }).result?.retval;
    if (!retval) return null;
    const raw = scValToNative(retval as never);
    const numeric = typeof raw === 'bigint' ? Number(raw) : Number(raw);
    if (!Number.isFinite(numeric)) return null;
    return numeric / STROOPS_PER_UNIT;
  } catch {
    return null;
  }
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
