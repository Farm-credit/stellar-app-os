// Issue #2017 — verify an X-PAYMENT proof for a metered x402 request.
//
// A client pays for a single request by submitting an XLM payment on Stellar
// and echoing the settled transaction back in the `X-PAYMENT` header as
// base64url-encoded JSON:
//
//   { "x402Version": 1, "network": "testnet", "txHash": "<64 hex chars>",
//     "payer": "G...", "resource": "GET /api/v1/trees" }
//
// Verification never trusts the claims in the payload: the transaction is
// fetched from the network and must have succeeded, must be sourced by the
// claimed payer, and must contain a native XLM payment to the configured
// recipient that covers the price of the requested resource. Each transaction
// hash can be consumed exactly once (replay rejection).

import { z } from 'zod';
import {
  FeeBumpTransaction,
  Networks,
  StrKey,
  TransactionBuilder,
  rpc,
  type xdr,
} from '@stellar/stellar-sdk';

export const X402_VERSION = 1;

export const StellarNetworkSchema = z.enum(['testnet', 'public']);
export type StellarNetwork = z.infer<typeof StellarNetworkSchema>;

const TX_HASH_REGEX = /^[0-9a-f]{64}$/i;
const STROOPS_PER_XLM = 10_000_000n;

export const PaymentProofSchema = z.object({
  x402Version: z.literal(X402_VERSION),
  network: StellarNetworkSchema.optional(),
  txHash: z.string().regex(TX_HASH_REGEX, 'txHash must be a 64-character hex string'),
  payer: z
    .string()
    .refine((value) => StrKey.isValidEd25519PublicKey(value), 'payer must be a Stellar public key'),
  resource: z.string().min(1, 'resource must not be empty'),
});

export type PaymentProof = z.infer<typeof PaymentProofSchema>;

export type VerificationFailureReason =
  | 'malformed_proof'
  | 'network_mismatch'
  | 'resource_mismatch'
  | 'payment_unverifiable'
  | 'tx_not_found'
  | 'tx_failed'
  | 'payer_mismatch'
  | 'payment_missing'
  | 'payment_insufficient'
  | 'replay_rejected';

export interface VerifiedPayment {
  /** Hash of the settled Stellar transaction that paid for this request. */
  txHash: string;
  /** Source account of the paying transaction. */
  payer: string;
  /** Resource the payment unlocks, e.g. `GET /api/v1/trees`. */
  resource: string;
  network: StellarNetwork;
  /** Total XLM paid to the recipient in stroops (1 XLM = 10^7 stroops). */
  amountStroops: bigint;
  /** Same amount as a decimal XLM string. */
  amountXlm: string;
  ledger?: number;
}

export type VerificationResult =
  | { ok: true; payment: VerifiedPayment }
  | { ok: false; reason: VerificationFailureReason; message: string };

/** Minimal view of a network transaction used by verification. */
export interface ChainTransaction {
  status: 'SUCCESS' | 'FAILED' | 'NOT_FOUND';
  envelopeXdr?: xdr.TransactionEnvelope | string;
  ledger?: number;
}

export type TransactionLookup = (txHash: string) => Promise<ChainTransaction>;

/** Convert a decimal XLM amount (max 7 fractional digits) into stroops. */
export function xlmToStroops(amountXlm: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(amountXlm.trim());
  if (!match) {
    throw new Error(`Invalid XLM amount: "${amountXlm}"`);
  }
  const whole = BigInt(match[1]);
  const fraction = BigInt((match[2] ?? '').padEnd(7, '0'));
  return whole * STROOPS_PER_XLM + fraction;
}

/** Render stroops as a decimal XLM string without trailing zeros. */
export function stroopsToXlm(stroops: bigint): string {
  const whole = stroops / STROOPS_PER_XLM;
  const fraction = (stroops % STROOPS_PER_XLM).toString().padStart(7, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

/** Encode a proof for use in the `X-PAYMENT` request header. */
export function encodePaymentProof(proof: PaymentProof): string {
  return Buffer.from(JSON.stringify(proof), 'utf8').toString('base64url');
}

/** Decode the `X-PAYMENT` header; returns null when it is not a valid proof. */
export function decodePaymentProof(headerValue: string | null | undefined): PaymentProof | null {
  if (!headerValue) return null;
  try {
    const parsed = PaymentProofSchema.safeParse(
      JSON.parse(Buffer.from(headerValue, 'base64url').toString('utf8'))
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * One-shot claim store keyed by transaction hash. `consume` atomically claims
 * a key; a claim is released when verification fails so the client can retry
 * with a corrected proof for the same transaction.
 */
export interface ReplayStore {
  consume(key: string): boolean;
  release(key: string): void;
}

export interface ReplayStoreOptions {
  /** How long a consumed hash stays claimed (default 24h). */
  ttlMs?: number;
  /** Upper bound on tracked hashes before oldest claims are evicted (default 10k). */
  maxEntries?: number;
}

const DEFAULT_REPLAY_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_REPLAY_MAX_ENTRIES = 10_000;

export function createReplayStore(options: ReplayStoreOptions = {}): ReplayStore {
  const ttlMs = options.ttlMs ?? DEFAULT_REPLAY_TTL_MS;
  const maxEntries = options.maxEntries ?? DEFAULT_REPLAY_MAX_ENTRIES;
  const claims = new Map<string, number>();

  function prune(now: number): void {
    for (const [key, expiresAt] of claims) {
      if (expiresAt <= now) claims.delete(key);
    }
  }

  return {
    consume(key: string): boolean {
      const now = Date.now();
      prune(now);
      if (claims.has(key)) return false;
      while (claims.size >= maxEntries) {
        const oldest = claims.keys().next().value;
        if (oldest === undefined) break;
        claims.delete(oldest);
      }
      claims.set(key, now + ttlMs);
      return true;
    },
    release(key: string): void {
      claims.delete(key);
    },
  };
}

/** Process-wide replay store used when callers do not inject their own. */
export const defaultReplayStore = createReplayStore();

function networkPassphrase(network: StellarNetwork): string {
  return network === 'public' ? Networks.PUBLIC : Networks.TESTNET;
}

export function defaultRpcUrl(network: StellarNetwork): string {
  return network === 'public'
    ? 'https://soroban.stellar.org'
    : 'https://soroban-testnet.stellar.org';
}

/** Look up transactions through a Stellar RPC endpoint. */
export function createRpcTransactionLookup(rpcUrl: string): TransactionLookup {
  return async (txHash: string): Promise<ChainTransaction> => {
    const server = new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith('http:') });
    const response = await server.getTransaction(txHash);
    if (response.status === 'NOT_FOUND') {
      return { status: 'NOT_FOUND' };
    }
    if (response.status === 'FAILED') {
      return { status: 'FAILED', envelopeXdr: response.envelopeXdr, ledger: response.ledger };
    }
    return { status: 'SUCCESS', envelopeXdr: response.envelopeXdr, ledger: response.ledger };
  };
}

export interface VerifyPaymentOptions {
  /** Resource the payment unlocks, e.g. `GET /api/v1/trees`. */
  resource: string;
  /** Price of one request in XLM (decimal string, e.g. `0.001`). */
  priceXlm: string;
  /** Account that must receive the XLM payment. */
  recipient: string;
  /** Network the payment must have settled on. */
  network: StellarNetwork;
  /** RPC endpoint used when no lookup is injected (defaults per network). */
  rpcUrl?: string;
  /** Injectable transaction lookup; defaults to the Stellar RPC. */
  lookup?: TransactionLookup;
  /** Injectable replay store; defaults to the process-wide store. */
  replayStore?: ReplayStore;
}

function fail(reason: VerificationFailureReason, message: string): VerificationResult {
  return { ok: false, reason, message };
}

async function verifyClaimedProof(
  proof: PaymentProof,
  options: VerifyPaymentOptions
): Promise<VerificationResult> {
  if (proof.network && proof.network !== options.network) {
    return fail(
      'network_mismatch',
      `Proof targets network "${proof.network}" but this API serves "${options.network}".`
    );
  }

  if (proof.resource !== options.resource) {
    return fail(
      'resource_mismatch',
      `Proof pays for "${proof.resource}" but this request is "${options.resource}".`
    );
  }

  const lookup =
    options.lookup ?? createRpcTransactionLookup(options.rpcUrl ?? defaultRpcUrl(options.network));

  let chainTx: ChainTransaction;
  try {
    chainTx = await lookup(proof.txHash);
  } catch {
    return fail(
      'payment_unverifiable',
      `Could not reach the Stellar network to verify transaction ${proof.txHash}.`
    );
  }

  if (chainTx.status === 'NOT_FOUND') {
    return fail('tx_not_found', `Transaction ${proof.txHash} was not found on the network.`);
  }
  if (chainTx.status === 'FAILED') {
    return fail('tx_failed', `Transaction ${proof.txHash} did not succeed.`);
  }
  if (!chainTx.envelopeXdr) {
    return fail(
      'payment_unverifiable',
      `Transaction ${proof.txHash} was found but its envelope could not be read.`
    );
  }

  const decoded = TransactionBuilder.fromXDR(
    chainTx.envelopeXdr,
    networkPassphrase(options.network)
  );
  const transaction = decoded instanceof FeeBumpTransaction ? decoded.innerTransaction : decoded;

  if (transaction.source !== proof.payer) {
    return fail(
      'payer_mismatch',
      `Transaction source ${transaction.source} does not match proof payer ${proof.payer}.`
    );
  }

  const priceStroops = xlmToStroops(options.priceXlm);
  let paidStroops = 0n;
  let hasRecipientPayment = false;

  for (const operation of transaction.operations) {
    if (operation.type !== 'payment') continue;
    if (operation.destination !== options.recipient) continue;
    if (!operation.asset.isNative()) continue;
    hasRecipientPayment = true;
    // Parsed payment ops carry the amount as a decimal XLM string.
    paidStroops += xlmToStroops(operation.amount);
  }

  if (!hasRecipientPayment) {
    return fail(
      'payment_missing',
      `Transaction ${proof.txHash} does not contain an XLM payment to ${options.recipient}.`
    );
  }
  if (paidStroops < priceStroops) {
    return fail(
      'payment_insufficient',
      `Transaction ${proof.txHash} paid ${stroopsToXlm(paidStroops)} XLM but ${options.priceXlm} XLM is required.`
    );
  }

  return {
    ok: true,
    payment: {
      txHash: proof.txHash,
      payer: proof.payer,
      resource: proof.resource,
      network: options.network,
      amountStroops: paidStroops,
      amountXlm: stroopsToXlm(paidStroops),
      ledger: chainTx.ledger,
    },
  };
}

/**
 * Verify an `X-PAYMENT` header value against network state.
 *
 * On success the transaction hash is claimed in the replay store; on any
 * failure the claim is released so the same proof can be corrected and retried
 * (except when it was already consumed, which is a replay).
 */
export async function verifyStellarPayment(
  headerValue: string | null | undefined,
  options: VerifyPaymentOptions
): Promise<VerificationResult> {
  const proof = decodePaymentProof(headerValue);
  if (!proof) {
    return fail(
      'malformed_proof',
      'X-PAYMENT header is missing or is not a valid base64url x402 payment proof.'
    );
  }

  const replayStore = options.replayStore ?? defaultReplayStore;
  if (!replayStore.consume(proof.txHash)) {
    return fail(
      'replay_rejected',
      `Transaction ${proof.txHash} has already been used to pay for a request.`
    );
  }

  const result = await verifyClaimedProof(proof, options);
  if (!result.ok) {
    replayStore.release(proof.txHash);
  }
  return result;
}
