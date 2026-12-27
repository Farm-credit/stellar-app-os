import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Memo,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  rpc,
} from '@stellar/stellar-sdk';
import type { Transaction, xdr } from '@stellar/stellar-sdk';
import type { NetworkType } from '@/lib/types/wallet';

/** Mirrors `PROTOCOL_FEE_BPS` in contracts/carbon-marketplace/src/lib.rs. */
export const MARKETPLACE_PROTOCOL_FEE_BPS = 100;
export const MARKETPLACE_BPS_DENOMINATOR = 10_000;
export const MARKETPLACE_TOKEN_DECIMALS = 7;
const BASE_UNIT_SCALE = 10n ** BigInt(MARKETPLACE_TOKEN_DECIMALS);

const FALLBACK_RPC: Record<NetworkType, string> = {
  testnet: 'https://soroban-testnet.stellar.org',
  mainnet: 'https://soroban-mainnet.stellar.org',
};

export type MarketplaceErrorCode =
  | 'CONTRACT_NOT_CONFIGURED'
  | 'INVALID_BUYER'
  | 'INVALID_LISTING'
  | 'INVALID_QUANTITY'
  | 'CONTRACT_PAUSED'
  | 'SELF_TRADE'
  | 'LISTING_NOT_FOUND'
  | 'LISTING_NOT_ACTIVE'
  | 'INSUFFICIENT_LIQUIDITY'
  | 'INSUFFICIENT_BALANCE'
  | 'RESTORE_REQUIRED'
  | 'SIMULATION_FAILED'
  | 'SUBMISSION_FAILED';

export class MarketplaceTransactionError extends Error {
  readonly code: MarketplaceErrorCode;

  constructor(message: string, code: MarketplaceErrorCode) {
    super(message);
    this.name = 'MarketplaceTransactionError';
    this.code = code;
  }
}

export function getDefaultMarketplaceNetwork(): NetworkType {
  return process.env.NEXT_PUBLIC_STELLAR_NETWORK === 'mainnet' ? 'mainnet' : 'testnet';
}

export function getMarketplaceContractId(
  network: NetworkType = getDefaultMarketplaceNetwork()
): string {
  const networkSpecific =
    network === 'mainnet'
      ? (process.env.CARBON_MARKETPLACE_CONTRACT_ID_MAINNET ??
        process.env.NEXT_PUBLIC_CONTRACT_CARBON_MARKETPLACE_MAINNET)
      : (process.env.CARBON_MARKETPLACE_CONTRACT_ID_TESTNET ??
        process.env.NEXT_PUBLIC_CONTRACT_CARBON_MARKETPLACE_TESTNET);
  const candidates = [
    networkSpecific,
    process.env.NEXT_PUBLIC_CONTRACT_CARBON_MARKETPLACE,
    process.env.CARBON_MARKETPLACE_CONTRACT_ID,
  ];
  const configured = candidates.find((value) => typeof value === 'string' && value.trim() !== '');
  if (!configured) {
    throw new MarketplaceTransactionError(
      `Carbon marketplace contract is not configured for ${network}.`,
      'CONTRACT_NOT_CONFIGURED'
    );
  }
  return configured.trim();
}

export function getMarketplaceTreasuryAddress(
  network: NetworkType = getDefaultMarketplaceNetwork()
): string {
  const networkSpecific =
    network === 'mainnet'
      ? (process.env.CARBON_MARKETPLACE_TREASURY_MAINNET ??
        process.env.NEXT_PUBLIC_CARBON_MARKETPLACE_TREASURY_MAINNET)
      : (process.env.CARBON_MARKETPLACE_TREASURY_TESTNET ??
        process.env.NEXT_PUBLIC_CARBON_MARKETPLACE_TREASURY_TESTNET);
  const candidates = [
    networkSpecific,
    process.env.NEXT_PUBLIC_CARBON_MARKETPLACE_TREASURY,
    process.env.CARBON_MARKETPLACE_TREASURY,
  ];
  return candidates.find((value) => typeof value === 'string' && value.trim() !== '')?.trim() ?? '';
}

export function getMarketplaceRpcUrl(
  network: NetworkType = getDefaultMarketplaceNetwork()
): string {
  const networkSpecific =
    network === 'mainnet'
      ? process.env.NEXT_PUBLIC_SOROBAN_RPC_URL_MAINNET
      : process.env.NEXT_PUBLIC_SOROBAN_RPC_URL_TESTNET;
  const configured =
    networkSpecific?.trim() || process.env.NEXT_PUBLIC_SOROBAN_RPC_URL?.trim() || '';
  return configured || FALLBACK_RPC[network];
}

export function getMarketplaceNetworkPassphrase(
  network: NetworkType = getDefaultMarketplaceNetwork()
): string {
  const configured = process.env.NEXT_PUBLIC_NETWORK_PASSPHRASE?.trim();
  if (configured) {
    if (network === 'mainnet' && !/public/i.test(configured)) {
      return Networks.PUBLIC;
    }
    if (network === 'testnet' && /public/i.test(configured)) {
      return Networks.TESTNET;
    }
    return configured;
  }
  return network === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;
}

export function createMarketplaceRpcServer(
  network: NetworkType = getDefaultMarketplaceNetwork()
): rpc.Server {
  const url = getMarketplaceRpcUrl(network);
  return new rpc.Server(url, { allowHttp: url.startsWith('http://') });
}

export function parseAmountToBaseUnits(value: number | string): bigint {
  const normalized = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(normalized) || normalized < 0) {
    throw new MarketplaceTransactionError(
      'Amount must be a non-negative number.',
      'INVALID_QUANTITY'
    );
  }
  const fixed = normalized.toFixed(MARKETPLACE_TOKEN_DECIMALS);
  const [whole, fraction = ''] = fixed.split('.');
  return BigInt(whole) * BASE_UNIT_SCALE + BigInt(fraction.padEnd(MARKETPLACE_TOKEN_DECIMALS, '0'));
}

export function baseUnitsToDecimalString(baseUnits: bigint): string {
  const negative = baseUnits < 0n;
  const abs = negative ? -baseUnits : baseUnits;
  const whole = abs / BASE_UNIT_SCALE;
  const fraction = (abs % BASE_UNIT_SCALE).toString().padStart(MARKETPLACE_TOKEN_DECIMALS, '0');
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

export function baseUnitsToNumber(baseUnits: bigint): number {
  return Number(baseUnitsToDecimalString(baseUnits));
}

export function parseListingId(listingId: string | number | bigint): bigint {
  if (typeof listingId === 'bigint') {
    if (listingId < 0n) {
      throw new MarketplaceTransactionError('Listing ID must be non-negative.', 'INVALID_LISTING');
    }
    return listingId;
  }
  if (typeof listingId === 'number') {
    if (!Number.isSafeInteger(listingId) || listingId < 0) {
      throw new MarketplaceTransactionError(
        'Listing ID must be a non-negative integer.',
        'INVALID_LISTING'
      );
    }
    return BigInt(listingId);
  }
  const trimmed = listingId.trim();
  if (/^\d+$/.test(trimmed)) {
    return BigInt(trimmed);
  }
  const suffix = trimmed.match(/(\d+)$/);
  if (suffix) {
    return BigInt(suffix[1]);
  }
  throw new MarketplaceTransactionError(`Invalid listing ID: ${listingId}`, 'INVALID_LISTING');
}

export interface MarketplaceFeeQuote {
  /** Gross purchase amount before any split, in human units. */
  gross: number;
  /** Optional planter royalty deducted before the protocol fee. */
  royalty: number;
  /** 1% protocol fee routed on-chain to the treasury. */
  protocolFee: number;
  /** Net proceeds transferred to the seller. */
  sellerProceeds: number;
  grossBaseUnits: bigint;
  royaltyBaseUnits: bigint;
  protocolFeeBaseUnits: bigint;
  sellerProceedsBaseUnits: bigint;
}

/**
 * Mirrors `compute_fee_split` in contracts/carbon-marketplace/src/lib.rs.
 * The protocol fee is 1% of the post-royalty payment, rounded down.
 */
export function quoteMarketplaceFees(grossAmount: number, royaltyBps = 0): MarketplaceFeeQuote {
  if (!Number.isFinite(grossAmount) || grossAmount <= 0) {
    throw new MarketplaceTransactionError(
      'Gross amount must be greater than zero.',
      'INVALID_QUANTITY'
    );
  }
  if (!Number.isFinite(royaltyBps) || royaltyBps < 0 || royaltyBps > MARKETPLACE_BPS_DENOMINATOR) {
    throw new MarketplaceTransactionError(
      'Royalty must be between 0 and 10000 bps.',
      'INVALID_LISTING'
    );
  }
  const grossBaseUnits = parseAmountToBaseUnits(grossAmount);
  const royaltyBaseUnits =
    royaltyBps > 0
      ? (grossBaseUnits * BigInt(Math.round(royaltyBps))) / BigInt(MARKETPLACE_BPS_DENOMINATOR)
      : 0n;
  const postRoyalty = grossBaseUnits - royaltyBaseUnits;
  const protocolFeeBaseUnits =
    postRoyalty > 0n
      ? (postRoyalty * BigInt(MARKETPLACE_PROTOCOL_FEE_BPS)) / BigInt(MARKETPLACE_BPS_DENOMINATOR)
      : 0n;
  const sellerProceedsBaseUnits = postRoyalty - protocolFeeBaseUnits;

  return {
    gross: baseUnitsToNumber(grossBaseUnits),
    royalty: baseUnitsToNumber(royaltyBaseUnits),
    protocolFee: baseUnitsToNumber(protocolFeeBaseUnits),
    sellerProceeds: baseUnitsToNumber(sellerProceedsBaseUnits),
    grossBaseUnits,
    royaltyBaseUnits,
    protocolFeeBaseUnits,
    sellerProceedsBaseUnits,
  };
}

export function formatMarketplaceFeeAmounts(quote: MarketplaceFeeQuote): {
  grossAmount: string;
  royaltyAmount: string;
  protocolFeeAmount: string;
  sellerProceedsAmount: string;
} {
  return {
    grossAmount: baseUnitsToDecimalString(quote.grossBaseUnits),
    royaltyAmount: baseUnitsToDecimalString(quote.royaltyBaseUnits),
    protocolFeeAmount: baseUnitsToDecimalString(quote.protocolFeeBaseUnits),
    sellerProceedsAmount: baseUnitsToDecimalString(quote.sellerProceedsBaseUnits),
  };
}

function mapSimulationError(raw: string): MarketplaceTransactionError {
  const detail = raw.trim() || 'unknown simulation error';
  if (/ContractPaused|paused|Error\(Contract, #4\)/i.test(detail)) {
    return new MarketplaceTransactionError(
      `Carbon marketplace is paused (${detail}).`,
      'CONTRACT_PAUSED'
    );
  }
  if (/SelfTrade|#104/i.test(detail)) {
    return new MarketplaceTransactionError(
      `Sellers cannot purchase their own listing (${detail}).`,
      'SELF_TRADE'
    );
  }
  if (/ListingNotFound|#108/i.test(detail)) {
    return new MarketplaceTransactionError(
      `Marketplace listing was not found on-chain (${detail}).`,
      'LISTING_NOT_FOUND'
    );
  }
  if (/ListingNotActive|#109/i.test(detail)) {
    return new MarketplaceTransactionError(
      `Marketplace listing is no longer active (${detail}).`,
      'LISTING_NOT_ACTIVE'
    );
  }
  if (/InsufficientLiquidity|#105|remaining|available/i.test(detail)) {
    return new MarketplaceTransactionError(
      `Insufficient listing liquidity for the requested quantity (${detail}).`,
      'INSUFFICIENT_LIQUIDITY'
    );
  }
  if (/BuyAmountMustBePositive|#101/i.test(detail)) {
    return new MarketplaceTransactionError(
      `Purchase quantity must be greater than zero (${detail}).`,
      'INVALID_QUANTITY'
    );
  }
  if (/insufficient|balance|trustline/i.test(detail)) {
    return new MarketplaceTransactionError(
      `Insufficient payment token balance for this purchase (${detail}).`,
      'INSUFFICIENT_BALANCE'
    );
  }
  return new MarketplaceTransactionError(
    `Failed to simulate marketplace purchase (${detail}).`,
    'SIMULATION_FAILED'
  );
}

/**
 * Converts a listing quantity into the integer amount expected by the
 * contract's `buy(buyer, listing_id, amount)` entry point. Whole quantities
 * map one-to-one to contract token units; fractional quantities are scaled by
 * the token's 7 decimal places.
 */
export function quantityToContractAmount(quantity: number): bigint {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new MarketplaceTransactionError(
      'Purchase quantity must be greater than zero.',
      'INVALID_QUANTITY'
    );
  }
  if (Number.isInteger(quantity)) {
    return BigInt(quantity);
  }
  return BigInt(Math.round(quantity * Number(BASE_UNIT_SCALE)));
}

export interface BuildMarketplaceBuyTransactionParams {
  listingId: string | number | bigint;
  quantity: number;
  buyerPublicKey: string;
  network?: NetworkType;
  idempotencyKey?: string;
  /** Optional explicit contract amount override, in raw token units. */
  amount?: string | number | bigint;
  /** Optional RPC server override (used by tests). */
  rpcServer?: rpc.Server;
}

export interface BuiltMarketplaceBuyTransaction {
  /** Assembled, unsigned transaction XDR ready for wallet signing. */
  transactionXdr: string;
  networkPassphrase: string;
  contractId: string;
  listingId: string;
  amount: string;
  quantity: number;
  buyerPublicKey: string;
  network: NetworkType;
}

export async function buildMarketplaceBuyTransaction(
  params: BuildMarketplaceBuyTransactionParams
): Promise<BuiltMarketplaceBuyTransaction> {
  const network = params.network ?? getDefaultMarketplaceNetwork();
  const buyerPublicKey = params.buyerPublicKey?.trim();
  if (!buyerPublicKey) {
    throw new MarketplaceTransactionError('Buyer wallet address is required.', 'INVALID_BUYER');
  }
  let buyerAddress: Address;
  try {
    buyerAddress = new Address(buyerPublicKey);
  } catch {
    throw new MarketplaceTransactionError('Buyer wallet address is invalid.', 'INVALID_BUYER');
  }

  const listingId = parseListingId(params.listingId);
  const quantity = params.quantity;
  const amount =
    params.amount !== undefined ? BigInt(params.amount) : quantityToContractAmount(quantity);
  if (amount <= 0n) {
    throw new MarketplaceTransactionError(
      'Purchase quantity must be greater than zero.',
      'INVALID_QUANTITY'
    );
  }

  const contractId = getMarketplaceContractId(network);
  const networkPassphrase = getMarketplaceNetworkPassphrase(network);
  const server = params.rpcServer ?? createMarketplaceRpcServer(network);

  const sourceAccount = await server.getAccount(buyerPublicKey);
  const contract = new Contract(contractId);
  const buyOperation = contract.call(
    'buy',
    buyerAddress.toScVal(),
    nativeToScVal(listingId, { type: 'u64' }),
    nativeToScVal(amount, { type: 'i128' })
  );

  const builder = new TransactionBuilder(sourceAccount, {
    fee: BASE_FEE,
    networkPassphrase,
  }).addOperation(buyOperation);

  if (params.idempotencyKey) {
    const memoValue = `mkt:${params.idempotencyKey}`.slice(0, 28);
    builder.addMemo(Memo.text(memoValue));
  }

  const transaction = builder.setTimeout(300).build();
  const simulation = await server.simulateTransaction(transaction);

  if (rpc.Api.isSimulationError(simulation)) {
    throw mapSimulationError(simulation.error ?? '');
  }
  if (rpc.Api.isSimulationRestore(simulation)) {
    throw new MarketplaceTransactionError(
      'Marketplace ledger entries need restoration before this purchase can be submitted.',
      'RESTORE_REQUIRED'
    );
  }
  if (!rpc.Api.isSimulationSuccess(simulation)) {
    throw new MarketplaceTransactionError(
      'Marketplace purchase simulation did not return a success response.',
      'SIMULATION_FAILED'
    );
  }

  const prepared = rpc.assembleTransaction(transaction, simulation).build();

  return {
    transactionXdr: prepared.toXDR(),
    networkPassphrase,
    contractId,
    listingId: listingId.toString(),
    amount: amount.toString(),
    quantity,
    buyerPublicKey,
    network,
  };
}

export interface SubmitMarketplaceTransactionOptions {
  network?: NetworkType;
  rpcServer?: rpc.Server;
  timeoutMs?: number;
  pollIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface MarketplaceTransactionStatus {
  hash: string;
  transactionHash: string;
  status: 'pending' | 'confirmed' | 'failed';
  ledger?: number;
  confirmedAt?: string;
  error?: string;
  resultXdr?: string;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function serializeResultXdr(resultXdr: unknown): string | undefined {
  if (!resultXdr) return undefined;
  if (typeof resultXdr === 'string') return resultXdr;
  const candidate = resultXdr as { toXDR?: (encoding?: string) => string };
  if (typeof candidate.toXDR === 'function') {
    try {
      return candidate.toXDR('base64');
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export async function getMarketplaceTransactionStatus(
  hash: string,
  options: NetworkType | { network?: NetworkType; rpcServer?: rpc.Server } = {}
): Promise<MarketplaceTransactionStatus> {
  if (!hash || !hash.trim()) {
    throw new MarketplaceTransactionError('Transaction hash is required.', 'SUBMISSION_FAILED');
  }
  const opts = typeof options === 'string' ? { network: options } : options;
  const network = opts.network ?? getDefaultMarketplaceNetwork();
  const server = opts.rpcServer ?? createMarketplaceRpcServer(network);
  const response = await server.getTransaction(hash);

  if (response.status === rpc.Api.GetTransactionStatus.SUCCESS) {
    const createdAt =
      'createdAt' in response && typeof response.createdAt === 'number'
        ? new Date(response.createdAt * 1000).toISOString()
        : new Date().toISOString();
    return {
      hash,
      transactionHash: hash,
      status: 'confirmed',
      ledger: 'ledger' in response ? response.ledger : undefined,
      confirmedAt: createdAt,
      resultXdr: serializeResultXdr('resultXdr' in response ? response.resultXdr : undefined),
    };
  }

  if (response.status === rpc.Api.GetTransactionStatus.FAILED) {
    const resultXdr = serializeResultXdr('resultXdr' in response ? response.resultXdr : undefined);
    return {
      hash,
      transactionHash: hash,
      status: 'failed',
      ledger: 'ledger' in response ? response.ledger : undefined,
      error: resultXdr
        ? `Marketplace transaction failed on ledger (${resultXdr}).`
        : 'Marketplace transaction failed on ledger.',
      resultXdr,
    };
  }

  return {
    hash,
    transactionHash: hash,
    status: 'pending',
  };
}

export async function waitForMarketplaceTransactionConfirmation(
  hash: string,
  options: SubmitMarketplaceTransactionOptions = {}
): Promise<MarketplaceTransactionStatus> {
  const {
    network = getDefaultMarketplaceNetwork(),
    rpcServer,
    timeoutMs = 30_000,
    pollIntervalMs = 1_500,
    sleep = defaultSleep,
  } = options;
  const server = rpcServer ?? createMarketplaceRpcServer(network);
  const deadline = Date.now() + Math.max(0, timeoutMs);
  let lastError: string | undefined;

  for (;;) {
    try {
      const status = await getMarketplaceTransactionStatus(hash, { network, rpcServer: server });
      if (status.status !== 'pending') {
        return status;
      }
      lastError = undefined;
    } catch (error) {
      lastError = error instanceof Error ? error.message : 'Unable to query transaction status.';
    }
    if (Date.now() >= deadline) {
      return {
        hash,
        transactionHash: hash,
        status: 'pending',
        ...(lastError ? { error: lastError } : {}),
      };
    }
    const waitMs = Math.min(Math.max(1, pollIntervalMs), Math.max(0, deadline - Date.now()));
    await sleep(waitMs);
  }
}

export async function submitMarketplaceTransaction(
  signedXdr: string,
  options: SubmitMarketplaceTransactionOptions = {}
): Promise<MarketplaceTransactionStatus> {
  if (!signedXdr || !signedXdr.trim()) {
    throw new MarketplaceTransactionError(
      'Signed transaction XDR is required.',
      'SUBMISSION_FAILED'
    );
  }
  const {
    network = getDefaultMarketplaceNetwork(),
    rpcServer,
    timeoutMs = 30_000,
    pollIntervalMs = 1_500,
    sleep = defaultSleep,
  } = options;
  const passphrase = getMarketplaceNetworkPassphrase(network);
  const server = rpcServer ?? createMarketplaceRpcServer(network);

  let signedTransaction: Transaction;
  try {
    const parsed = TransactionBuilder.fromXDR(signedXdr, passphrase);
    signedTransaction = parsed as Transaction;
  } catch (error) {
    throw new MarketplaceTransactionError(
      `Signed transaction could not be decoded: ${
        error instanceof Error ? error.message : 'invalid XDR'
      }`,
      'SUBMISSION_FAILED'
    );
  }

  let submitted;
  try {
    submitted = await server.sendTransaction(signedTransaction);
  } catch (error) {
    throw new MarketplaceTransactionError(
      `Marketplace transaction submission failed: ${
        error instanceof Error ? error.message : 'RPC error'
      }`,
      'SUBMISSION_FAILED'
    );
  }

  if (submitted.status === 'ERROR') {
    const errorXdr = serializeResultXdr(submitted.errorResult);
    throw new MarketplaceTransactionError(
      `Marketplace transaction was rejected by the network${errorXdr ? ` (${errorXdr})` : ''}.`,
      'SUBMISSION_FAILED'
    );
  }

  const hash = submitted.hash;
  if (submitted.status === 'TRY_AGAIN_LATER') {
    return {
      hash,
      transactionHash: hash,
      status: 'pending',
      error: 'The network asked to retry later; poll for confirmation.',
    };
  }

  return waitForMarketplaceTransactionConfirmation(hash, {
    network,
    rpcServer: server,
    timeoutMs,
    pollIntervalMs,
    sleep,
  });
}

export interface ExtractedMarketplacePurchase {
  buyerPublicKey?: string;
  listingId?: string;
  amount?: string;
  contractId?: string;
  idempotencyKey?: string;
}

/**
 * Best-effort extraction of marketplace buy invocation details from a signed
 * transaction envelope. Used server-side to reconcile pending purchases
 * without trusting client-supplied totals.
 */
export function extractMarketplacePurchase(
  transactionXdr: string,
  network: NetworkType = getDefaultMarketplaceNetwork()
): ExtractedMarketplacePurchase | null {
  try {
    const passphrase = getMarketplaceNetworkPassphrase(network);
    const tx = TransactionBuilder.fromXDR(transactionXdr, passphrase);
    const extracted: ExtractedMarketplacePurchase = {};

    if (tx.memo && tx.memo.type === 'text' && tx.memo.value) {
      const memoText = tx.memo.value.toString();
      const match = memoText.match(/^mkt:(.+)$/);
      if (match) extracted.idempotencyKey = match[1];
    }

    const operation = tx.operations?.find((op) => op.type === 'invokeHostFunction') as
      | {
          func?: xdr.HostFunction;
        }
      | undefined;
    if (!operation?.func) return Object.keys(extracted).length > 0 ? extracted : null;

    const hostFunction = operation.func;
    if (hostFunction.switch().name !== 'hostFunctionTypeInvokeContract') {
      return Object.keys(extracted).length > 0 ? extracted : null;
    }
    const invokeContract = hostFunction.invokeContract();
    extracted.contractId = Address.fromScAddress(invokeContract.contractAddress()).toString();
    const functionName = invokeContract.functionName().toString();
    if (functionName !== 'buy') {
      return Object.keys(extracted).length > 0 ? extracted : null;
    }
    const args = invokeContract.args();
    if (args.length < 3) return extracted;
    extracted.buyerPublicKey = Address.fromScVal(args[0]).toString();
    extracted.listingId = String(scValToNative(args[1]));
    extracted.amount = String(scValToNative(args[2]));
    return extracted;
  } catch {
    return null;
  }
}

export interface OnChainMarketplaceListing {
  id: string;
  seller?: string;
  planter?: string;
  amount: string;
  filled: string;
  remaining: string;
  pricePerToken?: string;
  status?: string;
}

export async function fetchMarketplaceListingOnChain(
  listingId: string | number | bigint,
  network: NetworkType = getDefaultMarketplaceNetwork(),
  rpcServer?: rpc.Server
): Promise<OnChainMarketplaceListing | null> {
  const id = parseListingId(listingId);
  const contractId = getMarketplaceContractId(network);
  const passphrase = getMarketplaceNetworkPassphrase(network);
  const server = rpcServer ?? createMarketplaceRpcServer(network);
  const probe = new Account(Keypair.random().publicKey(), '0');
  const transaction = new TransactionBuilder(probe, {
    fee: BASE_FEE,
    networkPassphrase: passphrase,
  })
    .addOperation(new Contract(contractId).call('get_listing', nativeToScVal(id, { type: 'u64' })))
    .setTimeout(30)
    .build();

  const simulation = await server.simulateTransaction(transaction);
  if (rpc.Api.isSimulationError(simulation)) {
    throw mapSimulationError(simulation.error ?? '');
  }
  if (!rpc.Api.isSimulationSuccess(simulation) || !simulation.result) {
    return null;
  }
  const native = scValToNative(simulation.result.retval) as Record<string, unknown> | null;
  if (!native) return null;
  const amount = BigInt(String(native.amount ?? 0));
  const filled = BigInt(String(native.filled ?? 0));
  return {
    id: id.toString(),
    seller: typeof native.seller === 'string' ? native.seller : undefined,
    planter: typeof native.planter === 'string' ? native.planter : undefined,
    amount: amount.toString(),
    filled: filled.toString(),
    remaining: (amount - filled > 0n ? amount - filled : 0n).toString(),
    pricePerToken:
      native.price_per_token !== undefined ? String(native.price_per_token) : undefined,
    status: typeof native.status === 'string' ? native.status : undefined,
  };
}

export async function fetchMarketplaceListingInventory(
  listingId: string | number | bigint,
  network: NetworkType = getDefaultMarketplaceNetwork(),
  rpcServer?: rpc.Server
): Promise<number> {
  const listing = await fetchMarketplaceListingOnChain(listingId, network, rpcServer);
  if (!listing) return 0;
  return Number(listing.remaining);
}
