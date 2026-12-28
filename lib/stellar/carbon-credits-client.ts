/**
 * Soroban RPC client for the carbon-credits contract.
 *
 * Read calls (estimateOffset, totalOffsetForSponsor) simulate only — no
 * transaction submission required.
 *
 * Write calls (setRate, recordCredit) are admin-only and use the platform
 * fee-payer keypair (STELLAR_FEE_PAYER_SECRET) to build, sign, and submit.
 */

import {
  Address,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import type { NetworkType } from '@/lib/types/wallet';

// ── Config ────────────────────────────────────────────────────────────────────

const SOROBAN_RPC: Record<NetworkType, string> = {
  testnet: 'https://soroban-testnet.stellar.org',
  mainnet: 'https://soroban-mainnet.stellar.org',
};

function getContractId(_network: NetworkType): string {
  const id = process.env.NEXT_PUBLIC_CONTRACT_CARBON_CREDITS;
  if (!id) throw new Error('NEXT_PUBLIC_CONTRACT_CARBON_CREDITS is not set');
  return id;
}

function getNetworkPassphrase(network: NetworkType): string {
  return network === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;
}

function getFeePayerKeypair(): Keypair {
  const secret = process.env.STELLAR_FEE_PAYER_SECRET;
  if (!secret) throw new Error('STELLAR_FEE_PAYER_SECRET is not set');
  return Keypair.fromSecret(secret);
}

// ── XDR helpers ───────────────────────────────────────────────────────────────

function symbolToScVal(slug: string): xdr.ScVal {
  return xdr.ScVal.scvSymbol(slug);
}

function u32ToScVal(n: number): xdr.ScVal {
  return xdr.ScVal.scvU32(n);
}

function i128ToScVal(n: number): xdr.ScVal {
  return nativeToScVal(BigInt(n), { type: 'i128' });
}

function addressToScVal(pubKey: string): xdr.ScVal {
  return new Address(pubKey).toScVal();
}

// ── Shared simulation helper ──────────────────────────────────────────────────

async function simulate(
  network: NetworkType,
  method: string,
  args: xdr.ScVal[]
): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
  const server = new rpc.Server(SOROBAN_RPC[network], { allowHttp: false });
  const contractId = getContractId(network);
  const feePayer = getFeePayerKeypair();
  const account = await server.getAccount(feePayer.publicKey());

  const tx = new TransactionBuilder(account, {
    fee: '1000000',
    networkPassphrase: getNetworkPassphrase(network),
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();

  const result = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(result)) {
    throw new Error(result.error ?? 'Simulation failed');
  }
  return result as rpc.Api.SimulateTransactionSuccessResponse;
}

function simulationRetval(result: rpc.Api.SimulateTransactionSuccessResponse): xdr.ScVal {
  const retval = result.result?.retval;
  if (!retval) throw new Error('Soroban simulation returned no contract value.');
  return retval;
}

// ── Shared write helper ───────────────────────────────────────────────────────

async function invokeWrite(
  network: NetworkType,
  method: string,
  args: xdr.ScVal[]
): Promise<string> {
  const server = new rpc.Server(SOROBAN_RPC[network], { allowHttp: false });
  const contractId = getContractId(network);
  const feePayer = getFeePayerKeypair();
  const account = await server.getAccount(feePayer.publicKey());

  const tx = new TransactionBuilder(account, {
    fee: '1000000',
    networkPassphrase: getNetworkPassphrase(network),
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();

  const simResult = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(simResult)) {
    throw new Error(simResult.error ?? 'Simulation failed');
  }

  const prepared = rpc.assembleTransaction(tx, simResult).build();
  prepared.sign(feePayer);

  const sendResult = await server.sendTransaction(prepared);
  if (sendResult.status === 'ERROR') {
    throw new Error(
      `Transaction submission failed: ${sendResult.errorResult?.toXDR('base64') ?? 'unknown'}`
    );
  }
  if (sendResult.status === 'TRY_AGAIN_LATER') {
    throw new Error('Soroban RPC is busy; retry the settlement shortly');
  }

  await pollForConfirmation(server, sendResult.hash);
  return sendResult.hash;
}

async function pollForConfirmation(
  server: rpc.Server,
  txHash: string,
  maxAttempts = 20,
  intervalMs = 1500
): Promise<void> {
  for (let i = 0; i < maxAttempts; i++) {
    await new Promise((r) => setTimeout(r, intervalMs));
    const result = await server.getTransaction(txHash);
    if (result.status === rpc.Api.GetTransactionStatus.SUCCESS) return;
    if (result.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Transaction failed: ${result.resultMetaXdr?.toXDR('base64') ?? 'unknown'}`);
    }
  }
  throw new Error('Transaction confirmation timeout');
}

// ── Public API ────────────────────────────────────────────────────────────────

/** Returns lifetime grams CO₂ offset for one tree of `slug` at `ageYears`. */
export async function estimateOffset(
  slug: string,
  ageYears: number,
  network: NetworkType
): Promise<bigint> {
  const sim = await simulate(network, 'estimate_offset', [
    symbolToScVal(slug),
    u32ToScVal(ageYears),
  ]);
  return scValToNative(simulationRetval(sim)) as bigint;
}

/** Returns total accumulated grams CO₂ offset for `sponsorPubKey`. */
export async function totalOffsetForSponsor(
  sponsorPubKey: string,
  network: NetworkType
): Promise<bigint> {
  const sim = await simulate(network, 'total_offset_for_sponsor', [addressToScVal(sponsorPubKey)]);
  return scValToNative(simulationRetval(sim)) as bigint;
}

/** Admin-only: accumulate CO₂ credits for a sponsor. */
export async function recordCredit(
  sponsorPubKey: string,
  slug: string,
  treeCount: number,
  ageYears: number,
  network: NetworkType
): Promise<void> {
  await invokeWrite(network, 'record_credit', [
    addressToScVal(sponsorPubKey),
    symbolToScVal(slug),
    u32ToScVal(treeCount),
    u32ToScVal(ageYears),
  ]);
}

export interface SettleSponsorPaymentParams {
  /** Stellar public key of the sponsor receiving the credits. */
  sponsorPubKey: string;
  /** Amount of CO₂ grams to settle, as a positive safe integer. */
  amountGrams: number;
  /** Stable Symbol (1-32 chars of [A-Za-z0-9_]) used to make settlement idempotent. */
  idempotencyKey: string;
  /** Project Symbol recorded with the settlement. Defaults to `sponsor_impact`. */
  projectId?: string;
  network: NetworkType;
}

export interface SettleSponsorPaymentResult {
  /** Hash of the submitted transaction, or null when the settlement already existed on-chain. */
  txHash: string | null;
  /** True when the settlement was already recorded on-chain and no new tx was sent. */
  alreadySettled: boolean;
  /** Contract payment reference used for the settlement. */
  paymentRef: string;
  projectId: string;
  amountGrams: number;
}

export interface SponsorSettlementRecord {
  paymentRef: string;
  sponsor: string;
  projectId: string;
  grams: number;
  settledAt: number;
  ledger: number;
}

const SYMBOL_PATTERN = /^[A-Za-z0-9_]{1,32}$/;
const DEFAULT_SPONSOR_PROJECT = 'sponsor_impact';

function assertSymbol(value: string, label: string): void {
  if (!SYMBOL_PATTERN.test(value)) {
    throw new Error(`${label} must be 1-32 chars of [A-Za-z0-9_] (Soroban Symbol)`);
  }
}

function isSettlementNotFoundError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /SettlementNotFound|Error\(Contract, #30\)/.test(message);
}

function normalizeSettlementRecord(
  raw: Record<string, unknown>,
  paymentRef: string
): SponsorSettlementRecord {
  return {
    paymentRef: String(raw.payment_ref ?? paymentRef),
    sponsor: String(raw.sponsor ?? ''),
    projectId: String(raw.project_id ?? ''),
    grams: Number(raw.grams ?? 0),
    settledAt: Number(raw.settled_at ?? 0),
    ledger: Number(raw.ledger ?? 0),
  };
}

/**
 * Reads an existing settlement by payment reference. Returns null when the
 * contract has no settlement recorded for that reference.
 */
export async function getSponsorSettlement(
  paymentRef: string,
  network: NetworkType
): Promise<SponsorSettlementRecord | null> {
  assertSymbol(paymentRef, 'paymentRef');

  try {
    const result = await simulate(network, 'get_sponsor_settlement', [symbolToScVal(paymentRef)]);
    const raw = scValToNative(simulationRetval(result)) as Record<string, unknown>;
    return normalizeSettlementRecord(raw, paymentRef);
  } catch (error) {
    if (isSettlementNotFoundError(error)) return null;
    throw error;
  }
}

/**
 * Admin-only: settle a sponsor payment on-chain.
 *
 * Calls the contract's `settle_sponsor_payment(payment_ref, sponsor,
 * project_id, amount_grams)` entry point. Idempotency is enforced twice: the
 * client first checks `get_sponsor_settlement` and short-circuits when the
 * payment reference already exists, and the contract itself returns the
 * original record without minting additional credits if replayed.
 */
export async function settleSponsorPayment(
  params: SettleSponsorPaymentParams
): Promise<SettleSponsorPaymentResult> {
  const { sponsorPubKey, amountGrams, idempotencyKey, network } = params;
  const projectId = params.projectId ?? DEFAULT_SPONSOR_PROJECT;

  if (!sponsorPubKey || !/^G[A-Z2-7]{55}$/.test(sponsorPubKey)) {
    throw new Error('sponsorPubKey must be a valid Stellar public key');
  }
  if (!Number.isSafeInteger(amountGrams) || amountGrams <= 0) {
    throw new Error('amountGrams must be a positive safe integer');
  }
  assertSymbol(idempotencyKey, 'idempotencyKey');
  assertSymbol(projectId, 'projectId');

  const existing = await getSponsorSettlement(idempotencyKey, network);
  if (existing) {
    return {
      txHash: null,
      alreadySettled: true,
      paymentRef: existing.paymentRef,
      projectId: existing.projectId,
      amountGrams: existing.grams,
    };
  }

  const txHash = await invokeWrite(network, 'settle_sponsor_payment', [
    symbolToScVal(idempotencyKey),
    addressToScVal(sponsorPubKey),
    symbolToScVal(projectId),
    nativeToScVal(BigInt(amountGrams), { type: 'u64' }),
  ]);

  return {
    txHash,
    alreadySettled: false,
    paymentRef: idempotencyKey,
    projectId,
    amountGrams,
  };
}

/** XLM converted to CO₂ grams at 1 XLM = 1 kg CO₂. */
export const GRAMS_PER_XLM = 1_000;

export interface SettleCarbonCreditsParams {
  sponsor: string;
  xlmAmount: number;
  idempotencyKey: string;
  paymentIntentId?: string;
  projectId?: string;
  network?: NetworkType;
  amountGrams?: number;
}

export interface SettleCarbonCreditsResult extends SettleSponsorPaymentResult {
  amountGrams: number;
}

function getDefaultStellarNetwork(): NetworkType {
  return process.env.STELLAR_NETWORK === 'mainnet' ||
    process.env.NEXT_PUBLIC_STELLAR_NETWORK === 'mainnet'
    ? 'mainnet'
    : 'testnet';
}

/**
 * Settles a successful Stripe sponsor payment against the CarbonCredits
 * contract, converting the XLM-equivalent amount into CO₂ grams.
 */
export async function settleCarbonCredits(
  params: SettleCarbonCreditsParams
): Promise<SettleCarbonCreditsResult> {
  const amountGrams =
    params.amountGrams ?? Math.max(1, Math.round(params.xlmAmount * GRAMS_PER_XLM));

  if (!Number.isSafeInteger(amountGrams) || amountGrams <= 0) {
    throw new Error('amountGrams must be a positive safe integer');
  }

  const result = await settleSponsorPayment({
    sponsorPubKey: params.sponsor,
    amountGrams,
    idempotencyKey: params.idempotencyKey,
    projectId: params.projectId,
    network: params.network ?? getDefaultStellarNetwork(),
  });

  return { ...result, amountGrams };
}

/** Admin-only: issue a measured field-data delta with a write-once evidence digest. */
export async function recordFieldCredit(
  sponsorPubKey: string,
  projectId: string,
  amountGrams: number,
  evidenceDigest: string,
  network: NetworkType
): Promise<string> {
  if (!Number.isSafeInteger(amountGrams) || amountGrams <= 0) {
    throw new Error('amountGrams must be a positive safe integer');
  }
  if (!/^[a-f0-9]{64}$/.test(evidenceDigest)) {
    throw new Error('evidenceDigest must be a lowercase SHA-256 hex digest');
  }

  return invokeWrite(network, 'record_field_credit', [
    addressToScVal(sponsorPubKey),
    symbolToScVal(projectId),
    nativeToScVal(BigInt(amountGrams), { type: 'u64' }),
    xdr.ScVal.scvBytes(Buffer.from(evidenceDigest, 'hex')),
  ]);
}

export interface VerifiedFieldRetailLot {
  id: number;
  projectId: string;
  seller: string;
  totalGrams: number;
  remainingGrams: number;
  pricePerTon: string;
  active: boolean;
  openedAt: number;
  evidenceDigest: string;
}

export interface VerifiedFieldCreditDetails {
  sponsor: string;
  projectId: string;
  issuedGrams: number;
  availableGrams: number;
  evidenceDigest: string;
}

/** Read an on-chain evidence record and its currently unlisted balance. */
export async function getVerifiedFieldCreditDetails(
  evidenceDigest: string,
  network: NetworkType
): Promise<VerifiedFieldCreditDetails> {
  if (!/^[a-f0-9]{64}$/.test(evidenceDigest)) {
    throw new Error('evidenceDigest must be a lowercase SHA-256 hex digest');
  }
  const digest = xdr.ScVal.scvBytes(Buffer.from(evidenceDigest, 'hex'));
  const [recordSim, availableSim] = await Promise.all([
    simulate(network, 'get_field_credit', [digest]),
    simulate(network, 'get_field_credit_available', [digest]),
  ]);
  const record = scValToNative(simulationRetval(recordSim)) as Record<string, unknown>;
  return {
    sponsor: String(record.sponsor),
    projectId: String(record.project_id),
    issuedGrams: Number(record.grams),
    availableGrams: Number(scValToNative(simulationRetval(availableSim))),
    evidenceDigest,
  };
}

/** Returns active retail lots that have a field-issuance evidence digest. */
export async function listVerifiedFieldRetailLots(
  network: NetworkType,
  maxLots = 100
): Promise<VerifiedFieldRetailLot[]> {
  const countSim = await simulate(network, 'retail_lot_count', []);
  const count = Number(scValToNative(simulationRetval(countSim)));
  if (!Number.isSafeInteger(count) || count <= 0) return [];

  const cappedCount = Math.min(Math.max(maxLots, 1), 100);
  const firstId = Math.max(1, count - cappedCount + 1);
  const ids = Array.from({ length: count - firstId + 1 }, (_, index) => firstId + index).reverse();
  const lots: VerifiedFieldRetailLot[] = [];
  for (let offset = 0; offset < ids.length; offset += 5) {
    const batch = await Promise.all(
      ids.slice(offset, offset + 5).map(async (id): Promise<VerifiedFieldRetailLot | null> => {
        const [lotSim, digestSim] = await Promise.all([
          simulate(network, 'get_retail_lot', [nativeToScVal(BigInt(id), { type: 'u64' })]),
          simulate(network, 'get_field_retail_lot_digest', [
            nativeToScVal(BigInt(id), { type: 'u64' }),
          ]),
        ]);
        const lot = scValToNative(simulationRetval(lotSim)) as Record<string, unknown>;
        const rawDigest = scValToNative(simulationRetval(digestSim)) as Uint8Array | null;
        if (!rawDigest || lot.active !== true) return null;
        return {
          id: Number(lot.id),
          projectId: String(lot.project_id),
          seller: String(lot.seller),
          totalGrams: Number(lot.total),
          remainingGrams: Number(lot.remaining),
          pricePerTon: String(lot.price_per_ton),
          active: true,
          openedAt: Number(lot.opened_at),
          evidenceDigest: Buffer.from(rawDigest).toString('hex'),
        } satisfies VerifiedFieldRetailLot;
      })
    );
    lots.push(...batch.filter((lot): lot is VerifiedFieldRetailLot => lot !== null));
  }
  return lots;
}

/** Admin-only: register or update a species sequestration rate. */
export async function setRate(
  slug: string,
  co2ScaledX100: number,
  maturityYears: number,
  network: NetworkType
): Promise<void> {
  await invokeWrite(network, 'set_rate', [
    symbolToScVal(slug),
    i128ToScVal(co2ScaledX100),
    u32ToScVal(maturityYears),
  ]);
}
