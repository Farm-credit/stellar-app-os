import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Networks,
  SorobanRpc,
  TransactionBuilder,
  scValToNative,
} from '@stellar/stellar-sdk';
import {
  REASON_CODE_METADATA,
  type BlacklistAppeal,
  type BlacklistFlag,
  type BlacklistReasonCode,
  type BlacklistStatusResult,
  type OnChainBlacklistCheck,
} from './types';
import { createFlagSchema, submitAppealSchema, txHashSchema } from './schemas';
import {
  createBlacklistAppeal,
  createBlacklistFlag,
  decideBlacklistAppeal,
  getActiveFlagByAddress,
  getBlacklistAppealById,
  listBlacklistAppeals,
  listBlacklistFlags,
} from './store';
import {
  AppealNotFoundError,
  BlacklistError,
  InvalidTxProofError,
  NoActiveBlacklistFlagError,
  PlanterBlacklistedError,
} from './errors';

function getRpcConfig(): { rpcUrl: string; contractId: string; passphrase: string } | null {
  const rpcUrl =
    process.env.SOROBAN_RPC_URL ??
    process.env.STELLAR_RPC_URL ??
    process.env.NEXT_PUBLIC_SOROBAN_RPC_URL;
  const contractId = process.env.PLANTER_BLACKLIST_CONTRACT_ID;
  if (!rpcUrl || !contractId) return null;
  const passphrase =
    process.env.STELLAR_NETWORK_PASSPHRASE ??
    (process.env.STELLAR_NETWORK === 'public' || process.env.STELLAR_NETWORK === 'mainnet'
      ? Networks.PUBLIC
      : Networks.TESTNET);
  return { rpcUrl, contractId, passphrase };
}

/**
 * Reads `is_blacklisted(address)` from the on-chain `planter-blacklist`
 * contract via Soroban RPC simulation. Returns a non-configured result when
 * the contract/RPC env vars are absent so the DB mirror and UI keep working.
 */
export async function getOnChainBlacklistStatus(
  address: string
): Promise<OnChainBlacklistCheck> {
  const config = getRpcConfig();
  if (!config) {
    return { configured: false, checked: false, blacklisted: false };
  }

  try {
    const server = new SorobanRpc.Server(config.rpcUrl, { allowHttp: false });
    const contract = new Contract(config.contractId);
    const tx = new TransactionBuilder(new Account(address, '0'), {
      fee: BASE_FEE,
      networkPassphrase: config.passphrase,
    })
      .addOperation(contract.call('is_blacklisted', Address.fromString(address).toScVal()))
      .setTimeout(0)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (SorobanRpc.Api.isSimulationError(sim)) {
      return {
        configured: true,
        checked: false,
        blacklisted: false,
        contractId: config.contractId,
        error: sim.error ?? 'Soroban simulation failed',
      };
    }
    const retval = (sim as unknown as { result?: { retval?: unknown } }).result?.retval;
    const blacklisted = retval ? Boolean(scValToNative(retval as never)) : false;
    return {
      configured: true,
      checked: true,
      blacklisted,
      contractId: config.contractId,
    };
  } catch (error) {
    return {
      configured: true,
      checked: false,
      blacklisted: false,
      contractId: config.contractId,
      error: error instanceof Error ? error.message : 'On-chain blacklist check failed',
    };
  }
}

export interface TxProofVerification {
  valid: boolean;
  verifiedOnChain: boolean;
  txHash: string;
  error?: string;
}

/**
 * Validates the on-chain transaction proof supplied by an admin/governance
 * reviewer. Format is always validated; when Soroban RPC + blacklist contract
 * are configured the transaction is additionally fetched and must be SUCCESS.
 */
export async function verifyBlacklistDecisionProof(
  txHash: string
): Promise<TxProofVerification> {
  const parsed = txHashSchema.safeParse(txHash);
  if (!parsed.success) {
    return {
      valid: false,
      verifiedOnChain: false,
      txHash,
      error: parsed.error.issues[0]?.message ?? 'Invalid transaction hash',
    };
  }

  const config = getRpcConfig();
  if (!config) {
    return { valid: true, verifiedOnChain: false, txHash: parsed.data };
  }

  try {
    const server = new SorobanRpc.Server(config.rpcUrl, { allowHttp: false });
    const result = await server.getTransaction(parsed.data);
    if (result.status === SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
      return { valid: true, verifiedOnChain: true, txHash: parsed.data };
    }
    return {
      valid: false,
      verifiedOnChain: true,
      txHash: parsed.data,
      error:
        result.status === SorobanRpc.Api.GetTransactionStatus.NOT_FOUND
          ? 'Transaction not found on the configured Stellar network'
          : 'On-chain transaction did not succeed',
    };
  } catch (error) {
    return {
      valid: false,
      verifiedOnChain: false,
      txHash: parsed.data,
      error: error instanceof Error ? error.message : 'Unable to verify on-chain transaction',
    };
  }
}

function syntheticOnChainFlag(address: string, contractId?: string): BlacklistFlag {
  const now = new Date().toISOString();
  return {
    id: `onchain_${address}`,
    stellarAddress: address,
    reasonCode: 'OTHER_GOVERNANCE',
    reasonDetails: contractId
      ? `Address is blacklisted on-chain in contract ${contractId}.`
      : 'Address is blacklisted on-chain.',
    reasonHash: null,
    status: 'active',
    blacklistedBy: contractId ?? null,
    blacklistedAt: now,
    onchainTxHash: null,
    source: 'onchain',
    createdAt: now,
    updatedAt: now,
  };
}

export async function lookupBlacklistStatus(address: string): Promise<BlacklistStatusResult> {
  const [flag, appeals, onChain] = await Promise.all([
    getActiveFlagByAddress(address),
    listBlacklistAppeals({ address, limit: 20 }),
    getOnChainBlacklistStatus(address),
  ]);

  const blacklisted = Boolean(flag) || onChain.blacklisted;
  const effectiveFlag = flag ?? (onChain.blacklisted ? syntheticOnChainFlag(address, onChain.contractId) : null);
  const activeAppeal =
    appeals.find((a) => a.status === 'pending' || a.status === 'under_review') ?? null;
  const latestAppeal = appeals[0] ?? null;
  const meta = effectiveFlag ? REASON_CODE_METADATA[effectiveFlag.reasonCode] : null;

  return {
    address,
    blacklisted,
    flag: effectiveFlag,
    reasonCode: effectiveFlag?.reasonCode ?? null,
    reasonLabel: meta?.label ?? null,
    reasonDescription: meta?.description ?? null,
    appealGuidance: meta?.appealGuidance ?? null,
    activeAppeal,
    latestAppeal,
    canAppeal: blacklisted && !activeAppeal,
    onChain,
  };
}

function parseSubmitInput(input: unknown): {
  address: string;
  statement: string;
  evidenceIds: string[];
} {
  const parsed = submitAppealSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new BlacklistError(
      'VALIDATION_ERROR',
      first?.message ?? 'Invalid appeal payload',
      400
    );
  }
  return parsed.data;
}

export async function submitBlacklistAppeal(input: unknown): Promise<BlacklistAppeal> {
  const data = parseSubmitInput(input);

  // If the address is only flagged on-chain, mirror the flag off-chain first
  // so the appeal has a persistent flag row to reference.
  let flag = await getActiveFlagByAddress(data.address);
  if (!flag) {
    const onChain = await getOnChainBlacklistStatus(data.address);
    if (!onChain.blacklisted) {
      throw new NoActiveBlacklistFlagError(data.address);
    }
    flag = await createBlacklistFlag({
      address: data.address,
      reasonCode: 'OTHER_GOVERNANCE',
      reasonDetails: onChain.contractId
        ? `Synced from on-chain contract ${onChain.contractId}.`
        : 'Synced from on-chain blacklist contract.',
      source: 'onchain',
    });
  }

  return createBlacklistAppeal({
    address: data.address,
    statement: data.statement,
    evidenceIds: data.evidenceIds,
  });
}

export async function reviewBlacklistAppeal(input: {
  appealId: string;
  decision: 'reinstate' | 'uphold';
  txHash: string;
  reviewerAddress: string;
  notes?: string;
}): Promise<{ appeal: BlacklistAppeal; flag: BlacklistFlag | null; proof: TxProofVerification }> {
  const existing = await getBlacklistAppealById(input.appealId);
  if (!existing) throw new AppealNotFoundError(input.appealId);

  const proof = await verifyBlacklistDecisionProof(input.txHash);
  if (!proof.valid) {
    throw new InvalidTxProofError(proof.error ?? 'Invalid on-chain transaction proof');
  }

  const result = await decideBlacklistAppeal(input);
  return { ...result, proof };
}

export async function recordBlacklistFlag(input: unknown): Promise<BlacklistFlag> {
  const parsed = createFlagSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new BlacklistError(
      'VALIDATION_ERROR',
      first?.message ?? 'Invalid blacklist flag payload',
      400
    );
  }
  if (parsed.data.onchainTxHash) {
    const proof = await verifyBlacklistDecisionProof(parsed.data.onchainTxHash);
    if (!proof.valid) {
      throw new InvalidTxProofError(proof.error ?? 'Invalid on-chain transaction proof');
    }
  }
  return createBlacklistFlag({
    address: parsed.data.address,
    reasonCode: parsed.data.reasonCode,
    reasonDetails: parsed.data.reasonDetails ?? null,
    reasonHash: parsed.data.reasonHash ?? null,
    blacklistedBy: parsed.data.blacklistedBy ?? null,
    onchainTxHash: parsed.data.onchainTxHash ?? null,
    source: parsed.data.source,
  });
}

export async function listAppealsForAdmin(filters?: {
  status?: 'pending' | 'under_review' | 'reinstated' | 'upheld' | 'withdrawn' | 'all';
  search?: string;
}) {
  const appeals = await listBlacklistAppeals({
    status: filters?.status ?? 'all',
    search: filters?.search,
    limit: 100,
  });
  const flags = await listBlacklistFlags({ limit: 100 });
  const flagMap = new Map(flags.map((f) => [f.id, f]));
  return appeals.map((appeal) => ({
    ...appeal,
    flag: flagMap.get(appeal.flagId) ?? null,
  }));
}

export function reasonMetadata(code: BlacklistReasonCode) {
  return REASON_CODE_METADATA[code];
}

export async function isAddressBlacklisted(address: string): Promise<boolean> {
  const status = await lookupBlacklistStatus(address);
  return status.blacklisted;
}

/**
 * Guard used before creating/releasing escrow disbursements. Throws a
 * PlanterBlacklistedError (HTTP 403) with the reason code when blocked.
 */
export async function assertAddressAllowedForEscrow(
  address: string
): Promise<BlacklistStatusResult> {
  const status = await lookupBlacklistStatus(address);
  if (status.blacklisted) {
    throw new PlanterBlacklistedError(
      address,
      status.reasonCode,
      `Address ${address} is blacklisted (${status.reasonCode ?? 'ONCHAIN'}): new escrow disbursements are blocked`
    );
  }
  return status;
}
