/**
 * Stellar Anchor Payout Service — Issue #333, extended in Issue #2026
 *
 * Integrates with Stellar SEP-10, SEP-24, SEP-31, and SEP-38 to convert
 * USDC/XLM into local fiat (NGN, KES, GHS) for farmer payouts. Supports two
 * delivery paths:
 *   - SEP-24 interactive withdrawal: anchor opens a hosted UI for the farmer
 *   - SEP-31 direct payment: programmatic cross-border transfer (no UI required)
 *
 * Issue #2026 adds multi-currency support, anchor callback signature
 * verification, and callback payload parsing for SEP-24 / SEP-31 webhooks.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

export type OffRampMethod = 'mobile_money' | 'bank_transfer';

export type OffRampCurrency = 'NGN' | 'KES' | 'GHS';

export interface OffRampCurrencyConfig {
  currency: OffRampCurrency;
  buyAsset: string;
  countryCode: string;
  label: string;
  mobileMoneyProvider: string;
}

export const OFF_RAMP_CURRENCIES: Record<OffRampCurrency, OffRampCurrencyConfig> = {
  NGN: {
    currency: 'NGN',
    buyAsset: 'iso4217:NGN',
    countryCode: 'NG',
    label: 'Nigerian Naira',
    mobileMoneyProvider: 'auto',
  },
  KES: {
    currency: 'KES',
    buyAsset: 'iso4217:KES',
    countryCode: 'KE',
    label: 'Kenyan Shilling',
    mobileMoneyProvider: 'm-pesa',
  },
  GHS: {
    currency: 'GHS',
    buyAsset: 'iso4217:GHS',
    countryCode: 'GH',
    label: 'Ghanaian Cedi',
    mobileMoneyProvider: 'auto',
  },
};

export const SUPPORTED_OFFRAMP_CURRENCIES: OffRampCurrency[] = ['NGN', 'KES', 'GHS'];

export interface StellarToml {
  TRANSFER_SERVER_SEP0024?: string;
  DIRECT_PAYMENT_SERVER?: string;
  WEB_AUTH_ENDPOINT?: string;
  SIGNING_KEY?: string;
  ANCHOR_QUOTE_SERVER?: string;
}

export interface NairaQuote {
  quoteId: string;
  usdcAmount: number;
  currency: OffRampCurrency;
  /** Estimated local currency delivered (before anchor fees) */
  ngnAmount: number;
  /** Local currency units per 1 USDC */
  rate: number;
  feeUsdc: number;
  expiresAt: string;
}

export interface Sep24WithdrawalResult {
  anchorTransactionId: string;
  /** Hosted interactive URL — open in browser / WebView for farmer to confirm */
  interactiveUrl: string;
  status: 'pending_user_transfer_start';
}

export interface Sep31PayoutResult {
  anchorTransactionId: string;
  /** Stellar account to send USDC to */
  stellarAccountId: string;
  stellarMemoType: 'text' | 'hash' | 'id';
  stellarMemo: string;
  status: 'pending_sender';
}

export interface Sep31PayoutRequest {
  farmerPublicKey: string;
  usdcAmount: number;
  offRampMethod: OffRampMethod;
  /** E.164 mobile number, required when offRampMethod === 'mobile_money' */
  mobileNumber?: string;
  /** NUBAN account number, required when offRampMethod === 'bank_transfer' */
  bankAccountNumber?: string;
  /** CBN bank code, required when offRampMethod === 'bank_transfer' */
  bankCode?: string;
  /** Destination fiat currency (defaults to NGN) */
  currency?: OffRampCurrency;
  /** Pre-obtained JWT from SEP-10 (optional — fetched internally if omitted) */
  sep10Jwt?: string;
  quoteId?: string;
}

export type AnchorTransactionStatus =
  | 'pending_user_transfer_start'
  | 'pending_anchor'
  | 'pending_trust'
  | 'pending_sender'
  | 'pending_stellar'
  | 'pending_external'
  | 'pending_user_transfer_complete'
  | 'completed'
  | 'error'
  | 'refunded'
  | 'expired'
  | 'no_market'
  | 'too_small'
  | 'too_large';

export interface AnchorPayoutStatus {
  anchorTransactionId: string;
  status: AnchorTransactionStatus;
  message?: string;
  /** Fiat amount credited to farmer's account */
  amountOut?: string;
  externalTransactionId?: string;
}

// ── stellar.toml ──────────────────────────────────────────────────────────────

/**
 * Fetch and parse the anchor's stellar.toml to discover service endpoints.
 */
export async function fetchStellarToml(homeDomain: string): Promise<StellarToml> {
  const url = `https://${homeDomain}/.well-known/stellar.toml`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch stellar.toml from ${homeDomain}: ${res.status}`);
  }
  const text = await res.text();
  return parseStellarToml(text);
}

function parseStellarToml(toml: string): StellarToml {
  const result: StellarToml = {};
  for (const line of toml.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const raw = trimmed
      .slice(eqIdx + 1)
      .trim()
      .replace(/^["']|["']$/g, '');
    if (key === 'TRANSFER_SERVER_SEP0024') result.TRANSFER_SERVER_SEP0024 = raw;
    if (key === 'DIRECT_PAYMENT_SERVER') result.DIRECT_PAYMENT_SERVER = raw;
    if (key === 'WEB_AUTH_ENDPOINT') result.WEB_AUTH_ENDPOINT = raw;
    if (key === 'SIGNING_KEY') result.SIGNING_KEY = raw;
    if (key === 'ANCHOR_QUOTE_SERVER') result.ANCHOR_QUOTE_SERVER = raw;
  }
  return result;
}

// ── SEP-10 Web Authentication ─────────────────────────────────────────────────

/**
 * Obtain a SEP-10 JWT for the given Stellar account.
 * `signChallengeFn` is injected so callers can use Freighter or any other signer.
 */
export async function getSep10Jwt(
  webAuthEndpoint: string,
  accountPublicKey: string,
  networkPassphrase: string,
  signChallengeFn: (xdr: string, networkPassphrase: string) => Promise<string>
): Promise<string> {
  // Step 1: Request challenge
  const challengeRes = await fetch(
    `${webAuthEndpoint}?account=${encodeURIComponent(accountPublicKey)}`
  );
  if (!challengeRes.ok) {
    throw new Error(`SEP-10 challenge request failed: ${challengeRes.status}`);
  }
  const { transaction: challengeXdr } = (await challengeRes.json()) as { transaction: string };

  // Step 2: Sign challenge
  const signedXdr = await signChallengeFn(challengeXdr, networkPassphrase);

  // Step 3: Exchange signed challenge for JWT
  const tokenRes = await fetch(webAuthEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ transaction: signedXdr }),
  });
  if (!tokenRes.ok) {
    const body = (await tokenRes.json()) as { error?: string };
    throw new Error(`SEP-10 token exchange failed: ${body.error ?? tokenRes.status}`);
  }
  const { token } = (await tokenRes.json()) as { token: string };
  return token;
}

// ── SEP-38 Quote ──────────────────────────────────────────────────────────────

/**
 * Fetch an indicative USDC → local currency quote from the anchor.
 * Supports NGN, KES and GHS. Returns a quote with rate, fee, and expiry.
 */
export async function getAnchorQuote(
  quoteServerUrl: string,
  usdcAmount: number,
  usdcIssuer: string,
  sep10Jwt: string,
  currency: OffRampCurrency = 'NGN'
): Promise<NairaQuote> {
  const config = OFF_RAMP_CURRENCIES[currency];
  if (!config) {
    throw new Error(`Unsupported off-ramp currency: ${currency}`);
  }

  const params = new URLSearchParams({
    sell_asset: `stellar:USDC:${usdcIssuer}`,
    buy_asset: config.buyAsset,
    sell_amount: usdcAmount.toFixed(7),
  });

  const res = await fetch(`${quoteServerUrl}/prices?${params.toString()}`, {
    headers: { Authorization: `Bearer ${sep10Jwt}` },
  });

  if (!res.ok) {
    throw new Error(`SEP-38 quote request failed: ${res.status}`);
  }

  const data = (await res.json()) as {
    buy_deliverable_amount: string;
    price: string;
    fee: { total: string; asset: string };
    id: string;
    expires_at: string;
  };

  const ngnAmount = parseFloat(data.buy_deliverable_amount);
  const rate = parseFloat(data.price);
  const feeUsdc = parseFloat(data.fee?.total ?? '0');

  return {
    quoteId: data.id ?? '',
    usdcAmount,
    currency,
    ngnAmount,
    rate,
    feeUsdc,
    expiresAt: data.expires_at ?? new Date(Date.now() + 5 * 60_000).toISOString(),
  };
}

/**
 * Backwards-compatible NGN quote helper.
 */
export async function getNairaQuote(
  quoteServerUrl: string,
  usdcAmount: number,
  usdcIssuer: string,
  sep10Jwt: string
): Promise<NairaQuote> {
  return getAnchorQuote(quoteServerUrl, usdcAmount, usdcIssuer, sep10Jwt, 'NGN');
}

// ── SEP-24 Interactive Withdrawal ─────────────────────────────────────────────

/**
 * Initiate a SEP-24 interactive withdrawal flow.
 * Returns an interactive URL the farmer opens to provide their NGN bank/mobile details,
 * plus the anchor transaction ID for polling.
 */
export async function initiateSep24Withdrawal(
  transferServer: string,
  farmerPublicKey: string,
  usdcAmount: number,
  usdcAssetCode: string,
  sep10Jwt: string,
  quoteId?: string
): Promise<Sep24WithdrawalResult> {
  const body: Record<string, string> = {
    asset_code: usdcAssetCode,
    account: farmerPublicKey,
    amount: usdcAmount.toFixed(7),
    lang: 'en',
  };
  if (quoteId) body.quote_id = quoteId;

  const res = await fetch(`${transferServer}/transactions/withdrawal/interactive`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sep10Jwt}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err = (await res.json()) as { error?: string };
    throw new Error(`SEP-24 withdrawal initiation failed: ${err.error ?? res.status}`);
  }

  const data = (await res.json()) as { id: string; url: string; type: string };
  return {
    anchorTransactionId: data.id,
    interactiveUrl: data.url,
    status: 'pending_user_transfer_start',
  };
}

// ── SEP-31 Direct Payment ─────────────────────────────────────────────────────

/**
 * Initiate a SEP-31 direct cross-border payment to deliver NGN to a farmer.
 * Returns the Stellar account and memo to send USDC to — the caller then
 * submits the Stellar payment transaction.
 */
export async function initiateSep31Payout(
  directPaymentServer: string,
  request: Sep31PayoutRequest,
  usdcAssetCode: string,
  usdcIssuer: string,
  sep10Jwt: string
): Promise<Sep31PayoutResult> {
  const currency = request.currency ?? 'NGN';
  const currencyConfig = OFF_RAMP_CURRENCIES[currency];
  if (!currencyConfig) {
    throw new Error(`Unsupported off-ramp currency: ${currency}`);
  }

  const transactionFields: Record<string, string> = {};

  if (request.offRampMethod === 'mobile_money' && request.mobileNumber) {
    transactionFields.mobile_number = request.mobileNumber;
    transactionFields.country_code = currencyConfig.countryCode;
    transactionFields.mobile_money_provider = currencyConfig.mobileMoneyProvider;
  } else if (request.offRampMethod === 'bank_transfer') {
    if (!request.bankAccountNumber || !request.bankCode) {
      throw new Error('Bank account number and bank code required for bank transfer');
    }
    transactionFields.bank_account_number = request.bankAccountNumber;
    transactionFields.bank_number = request.bankCode;
    transactionFields.country_code = currencyConfig.countryCode;
  } else {
    throw new Error('Invalid off-ramp method or missing required fields');
  }

  const body: Record<string, unknown> = {
    asset_code: usdcAssetCode,
    asset_issuer: usdcIssuer,
    amount: request.usdcAmount.toFixed(7),
    destination_asset: currencyConfig.buyAsset,
    sender_id: request.farmerPublicKey,
    receiver_id: request.farmerPublicKey,
    fields: {
      transaction: transactionFields,
    },
  };
  if (request.quoteId) body.quote_id = request.quoteId;

  const res = await fetch(`${directPaymentServer}/transactions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sep10Jwt}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err = (await res.json()) as { error?: string };
    throw new Error(`SEP-31 transaction initiation failed: ${err.error ?? res.status}`);
  }

  const data = (await res.json()) as {
    id: string;
    stellar_account_id: string;
    stellar_memo_type: 'text' | 'hash' | 'id';
    stellar_memo: string;
  };

  return {
    anchorTransactionId: data.id,
    stellarAccountId: data.stellar_account_id,
    stellarMemoType: data.stellar_memo_type,
    stellarMemo: data.stellar_memo,
    status: 'pending_sender',
  };
}

// ── Status Polling ────────────────────────────────────────────────────────────

/**
 * Poll the anchor for the status of a withdrawal or direct payment transaction.
 * Compatible with both SEP-24 and SEP-31 transaction status endpoints.
 */
export async function getAnchorPayoutStatus(
  serverUrl: string,
  anchorTransactionId: string,
  sep10Jwt: string
): Promise<AnchorPayoutStatus> {
  const res = await fetch(
    `${serverUrl}/transaction?id=${encodeURIComponent(anchorTransactionId)}`,
    { headers: { Authorization: `Bearer ${sep10Jwt}` } }
  );

  if (!res.ok) {
    throw new Error(`Anchor status check failed: ${res.status}`);
  }

  const data = (await res.json()) as {
    transaction: {
      id: string;
      status: AnchorTransactionStatus;
      message?: string;
      amount_out?: string;
      external_transaction_id?: string;
    };
  };

  const tx = data.transaction;
  return {
    anchorTransactionId: tx.id,
    status: tx.status,
    message: tx.message,
    amountOut: tx.amount_out,
    externalTransactionId: tx.external_transaction_id,
  };
}

// -- Anchor Callback Signature Verification (Issue #2026) ---------------------

/** Header the anchor uses to deliver the callback signature. */
export const ANCHOR_CALLBACK_SIGNATURE_HEADER = 'x-anchor-signature';
export const ANCHOR_CALLBACK_TIMESTAMP_HEADER = 'x-anchor-timestamp';

/** Default replay tolerance in seconds. */
export const ANCHOR_CALLBACK_TOLERANCE_SECONDS = 300;

function safeEqualHex(a: string, b: string): boolean {
  try {
    const bufA = Buffer.from(a, 'hex');
    const bufB = Buffer.from(b, 'hex');
    if (bufA.length === 0 || bufA.length !== bufB.length) return false;
    return timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

function hmacHex(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('hex');
}

/**
 * Compute a raw HMAC-SHA256 hex digest over a callback body.
 */
export function computeAnchorCallbackSignature(rawBody: string, secret: string): string {
  return hmacHex(rawBody, secret);
}

/**
 * Build the `X-Anchor-Signature` header value for an outgoing callback (used by
 * tests and anchor simulators): `t=<unixSeconds>,v1=<hex(timestamp.body)>`.
 */
export function buildAnchorCallbackSignature(
  rawBody: string,
  secret: string,
  timestamp: number = Math.floor(Date.now() / 1000)
): string {
  return `t=${timestamp},v1=${hmacHex(`${timestamp}.${rawBody}`, secret)}`;
}

export interface VerifyAnchorCallbackOptions {
  /** Replay tolerance in seconds (default 300). */
  toleranceSeconds?: number;
  /** Override "now" in unix seconds for deterministic tests. */
  now?: number;
  /** Separate timestamp header value (e.g. X-Anchor-Timestamp). */
  timestampHeader?: string | null;
}

/**
 * Verify an incoming anchor callback signature using constant-time comparison.
 *
 * Supported header formats:
 *   - `t=<unixSeconds>,v1=<hmac(timestamp.body)>` (preferred)
 *   - `v1=<hmac(timestamp.body)>` with timestamp supplied separately
 *   - `sha256=<hmac(body)>`
 *   - raw `<hmac(body)>` hex
 */
export function verifyAnchorCallbackSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
  options: VerifyAnchorCallbackOptions = {}
): boolean {
  if (!secret || !signatureHeader) return false;

  const {
    toleranceSeconds = ANCHOR_CALLBACK_TOLERANCE_SECONDS,
    now = Math.floor(Date.now() / 1000),
    timestampHeader,
  } = options;

  const header = signatureHeader.trim();
  if (!header) return false;

  // Parse `key=value` pairs (comma-separated)
  const parts = header.split(',').map((part) => part.trim()).filter(Boolean);
  const pairs = new Map<string, string>();
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) {
      pairs.set('__raw', part);
    } else {
      pairs.set(part.slice(0, eqIdx).trim(), part.slice(eqIdx + 1).trim());
    }
  }

  const tsValue = pairs.get('t') ?? timestampHeader ?? undefined;

  // If a timestamp is present, enforce the replay tolerance window.
  if (tsValue !== undefined && tsValue !== null && tsValue !== '') {
    const timestamp = Number(tsValue);
    if (!Number.isFinite(timestamp)) return false;
    if (Math.abs(now - timestamp) > toleranceSeconds) return false;
  }

  const candidate =
    pairs.get('v1') ??
    pairs.get('sha256') ??
    pairs.get('__raw') ??
    undefined;

  if (!candidate) return false;

  // Strip optional scheme prefixes from candidate values.
  const normalized = candidate.replace(/^(v1|sha256)=/, '');

  if (tsValue !== undefined && tsValue !== null && tsValue !== '') {
    const expectedWithTs = hmacHex(`${tsValue}.${rawBody}`, secret);
    if (safeEqualHex(expectedWithTs, normalized)) return true;
    // Some anchors send the timestamp header but sign only the raw body.
    if (pairs.has('t')) return false;
  }

  const expectedBody = hmacHex(rawBody, secret);
  return safeEqualHex(expectedBody, normalized);
}

// -- Callback Payload Parsing (Issue #2026) -----------------------------------

const anchorCallbackSchema = z
  .object({
    id: z.string().min(1).optional(),
    status: z.string().min(1).optional(),
    message: z.string().optional(),
    amount_in: z.string().optional(),
    amount_out: z.string().optional(),
    amount_fee: z.string().optional(),
    external_transaction_id: z.string().optional(),
    stellar_transaction_id: z.string().optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    account: z.string().optional(),
    stellar_address: z.string().optional(),
    currency: z.string().optional(),
    sep: z.union([z.literal(24), z.literal(31), z.string(), z.number()]).optional(),
    kind: z.string().optional(),
    kyc: z
      .object({ status: z.string().optional() })
      .passthrough()
      .optional(),
    transaction: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

export interface AnchorCallbackPayload {
  id: string;
  status: AnchorTransactionStatus;
  rawStatus: string;
  message?: string;
  amountIn?: string;
  amountOut?: string;
  amountFee?: string;
  externalTransactionId?: string;
  stellarTransactionId?: string;
  account?: string;
  currency?: OffRampCurrency;
  sep?: 24 | 31;
  kycStatus?: string;
}

function isOffRampCurrency(value: string | undefined): value is OffRampCurrency {
  return value === 'NGN' || value === 'KES' || value === 'GHS';
}

/**
 * Parse a SEP-24 / SEP-31 callback body. Accepts either a flat transaction
 * payload or a `{ transaction: { ... } }` wrapper and returns a normalised
 * structure. Throws when required fields (`id`, `status`) are missing.
 */
export function parseAnchorCallback(rawBody: string): AnchorCallbackPayload {
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    throw new Error('Anchor callback body must be valid JSON');
  }

  const root = anchorCallbackSchema.safeParse(json);
  if (!root.success) {
    throw new Error('Invalid anchor callback payload');
  }

  const raw = root.data;
  const nested =
    raw.transaction && typeof raw.transaction === 'object'
      ? anchorCallbackSchema.safeParse(raw.transaction)
      : null;
  const merged = nested?.success
    ? { ...raw, ...nested.data }
    : raw;

  if (!merged.id || typeof merged.id !== 'string') {
    throw new Error('Anchor callback payload is missing transaction id');
  }
  if (!merged.status || typeof merged.status !== 'string') {
    throw new Error('Anchor callback payload is missing status');
  }

  const currencyValue = merged.currency?.toUpperCase();
  const sepValue =
    typeof merged.sep === 'number'
      ? merged.sep
      : typeof merged.sep === 'string' && /^\d+$/.test(merged.sep)
        ? Number(merged.sep)
        : undefined;

  return {
    id: merged.id,
    status: merged.status as AnchorTransactionStatus,
    rawStatus: merged.status,
    message: merged.message,
    amountIn: merged.amount_in,
    amountOut: merged.amount_out,
    amountFee: merged.amount_fee,
    externalTransactionId: merged.external_transaction_id,
    stellarTransactionId: merged.stellar_transaction_id,
    account: merged.account ?? merged.stellar_address ?? merged.to,
    currency: isOffRampCurrency(currencyValue) ? currencyValue : undefined,
    sep: sepValue === 24 || sepValue === 31 ? sepValue : undefined,
    kycStatus: merged.kyc?.status,
  };
}
