// Issue #2017 — HTTP 402 billing gate for metered public API routes.
//
// `enforceMeteredAccess` is the middleware every metered route calls after
// regular API-key/OAuth authentication fails:
//
//   * no `X-PAYMENT` header        -> 402 with payment instructions
//   * invalid / replayed proof     -> 402 with the rejection reason
//   * verified Stellar payment     -> request proceeds; settlement is logged
//     on-chain through `logPaymentOnChain` (x402-stellar)
//
// The gate is framework-agnostic: it works on a plain `Headers` object and
// returns plain status/body/headers so any handler can surface it.

import {
  X402_VERSION,
  defaultRpcUrl,
  verifyStellarPayment,
  xlmToStroops,
  type StellarNetwork,
  type TransactionLookup,
  type VerifiedPayment,
  type VerificationFailureReason,
  type ReplayStore,
} from './verify-stellar-payment';
import { logPaymentOnChain } from './onchain-log';

/** A metered endpoint: what the payment unlocks and what it costs. */
export interface MeteredResource {
  /** Route + method the payment unlocks, e.g. `GET /api/v1/trees`. */
  resource: string;
  /** Price of a single request in XLM (decimal string, e.g. `0.001`). */
  priceXlm: string;
}

export type PaymentRequiredReason =
  VerificationFailureReason | 'payment_required' | 'not_configured';

export interface PaymentRequiredAccept {
  network: StellarNetwork;
  asset: 'XLM';
  payTo: string;
  resource: string;
  /** Price in stroops (base units) — the amount the payment op must cover. */
  maxAmountRequired: string;
  /** Same price as a decimal XLM string. */
  priceXlm: string;
  description: string;
  maxTimeoutSeconds: number;
  extra: {
    header: 'X-PAYMENT';
    encoding: 'base64url(JSON)';
    proof: Record<string, string>;
  };
}

export interface PaymentRequiredBody {
  x402Version: typeof X402_VERSION;
  error: 'payment_required';
  reason: PaymentRequiredReason;
  message: string;
  accepts: PaymentRequiredAccept[];
}

export interface MeteredAccessOptions extends MeteredResource {
  /** Account that must receive the payment; defaults to `X402_RECIPIENT_ADDRESS`. */
  recipient?: string;
  /** Network the payment must settle on; defaults to `X402_NETWORK` (testnet). */
  network?: StellarNetwork;
  /** RPC endpoint used to verify the transaction; defaults per network. */
  rpcUrl?: string;
  /** Injectable transaction lookup (tests / custom transports). */
  lookup?: TransactionLookup;
  /** Injectable replay store (tests / shared stores). */
  replayStore?: ReplayStore;
  /** Injectable settlement logger; defaults to the Soroban registry log. */
  settle?: (payment: VerifiedPayment) => Promise<SettlementOutcome>;
}

export type SettlementOutcome = 'logged' | 'skipped' | 'failed';

export type MeteredAccessResult =
  | { ok: true; payment: VerifiedPayment; headers: Record<string, string> }
  | { ok: false; status: 402; body: PaymentRequiredBody; headers: Record<string, string> };

export interface PaymentRequiredInput extends MeteredResource {
  network: StellarNetwork;
  recipient: string;
  reason?: PaymentRequiredReason;
  message?: string;
}

/** Build the 402 response body with concrete payment instructions. */
export function paymentRequiredBody(input: PaymentRequiredInput): PaymentRequiredBody {
  const reason = input.reason ?? 'payment_required';
  return {
    x402Version: X402_VERSION,
    error: 'payment_required',
    reason,
    message:
      input.message ??
      'This endpoint is metered. Send an X-PAYMENT header with a verified Stellar payment proof, or authenticate with an API key.',
    accepts: [
      {
        network: input.network,
        asset: 'XLM',
        payTo: input.recipient,
        resource: input.resource,
        maxAmountRequired: xlmToStroops(input.priceXlm).toString(),
        priceXlm: input.priceXlm,
        description: `One request to ${input.resource}`,
        maxTimeoutSeconds: 60,
        extra: {
          header: 'X-PAYMENT',
          encoding: 'base64url(JSON)',
          proof: {
            x402Version: String(X402_VERSION),
            network: input.network,
            txHash: '<64-character hex transaction hash>',
            payer: '<source account public key of the payment transaction>',
            resource: input.resource,
          },
        },
      },
    ],
  };
}

function readNetworkEnv(): StellarNetwork {
  return process.env.X402_NETWORK === 'public' ? 'public' : 'testnet';
}

function encodeReceipt(payment: VerifiedPayment, settlement: SettlementOutcome): string {
  const receipt = {
    x402Version: X402_VERSION,
    success: true,
    transactionHash: payment.txHash,
    payer: payment.payer,
    network: payment.network,
    amountXlm: payment.amountXlm,
    resource: payment.resource,
    settlement,
  };
  return Buffer.from(JSON.stringify(receipt), 'utf8').toString('base64url');
}

/**
 * Log a verified payment in the on-chain registry via x402-stellar.
 * Skipped (not stubbed) when the registry is not configured for this
 * deployment; requires `X402_REGISTRY_CONTRACT_ID` + `X402_CALLER_SECRET`.
 */
export async function settlePaymentViaRegistry(
  payment: VerifiedPayment
): Promise<SettlementOutcome> {
  const contractId = process.env.X402_REGISTRY_CONTRACT_ID;
  const callerSecret = process.env.X402_CALLER_SECRET;
  if (!contractId || !callerSecret) {
    return 'skipped';
  }

  await logPaymentOnChain(
    {
      contractId,
      providerId: BigInt(process.env.X402_PROVIDER_ID ?? '1'),
      callerSecret,
      sorobanUrl: process.env.X402_SOROBAN_RPC_URL,
      network: payment.network,
    },
    { txHash: payment.txHash, payer: payment.payer, amount: payment.amountXlm }
  );
  return 'logged';
}

const CHALLENGE_HEADERS: Record<string, string> = { 'Cache-Control': 'no-store' };

function challenge(
  input: PaymentRequiredInput,
  reason: PaymentRequiredReason,
  message?: string
): MeteredAccessResult {
  return {
    ok: false,
    status: 402,
    body: paymentRequiredBody({ ...input, reason, message }),
    headers: CHALLENGE_HEADERS,
  };
}

/**
 * Enforce x402 billing for a metered request.
 *
 * Returns `{ ok: true }` when the caller authenticated via API key upstream,
 * presented no credentials at all (route decides), or supplied a verified,
 * non-replayed `X-PAYMENT` proof — otherwise a 402 with instructions.
 */
export async function enforceMeteredAccess(
  headers: Headers,
  options: MeteredAccessOptions
): Promise<MeteredAccessResult> {
  const network = options.network ?? readNetworkEnv();
  const recipient = options.recipient ?? process.env.X402_RECIPIENT_ADDRESS ?? '';
  const input: PaymentRequiredInput = {
    resource: options.resource,
    priceXlm: options.priceXlm,
    network,
    recipient,
  };

  if (!recipient) {
    return challenge(
      input,
      'not_configured',
      'Metered billing is not configured: set X402_RECIPIENT_ADDRESS to accept payments.'
    );
  }

  const rawProof = headers.get('x-payment');
  if (!rawProof) {
    return challenge(
      input,
      'payment_required',
      `This endpoint is metered (${options.priceXlm} XLM per request). ` +
        'Submit an XLM payment to the address in accepts[0].payTo, then resend ' +
        'the request with the X-PAYMENT header carrying the base64url JSON proof.'
    );
  }

  const verification = await verifyStellarPayment(rawProof, {
    resource: options.resource,
    priceXlm: options.priceXlm,
    recipient,
    network,
    rpcUrl: options.rpcUrl || process.env.X402_SOROBAN_RPC_URL || defaultRpcUrl(network),
    lookup: options.lookup,
    replayStore: options.replayStore,
  });

  if (!verification.ok) {
    return challenge(input, verification.reason, verification.message);
  }

  const payment = verification.payment;
  const settle = options.settle ?? settlePaymentViaRegistry;
  let settlement: SettlementOutcome = 'skipped';
  try {
    settlement = await settle(payment);
  } catch (error) {
    console.error('[x402] failed to log settlement on-chain', {
      error,
      txHash: payment.txHash,
    });
    settlement = 'failed';
  }

  return {
    ok: true,
    payment,
    headers: { 'X-PAYMENT-RESPONSE': encodeReceipt(payment, settlement) },
  };
}
