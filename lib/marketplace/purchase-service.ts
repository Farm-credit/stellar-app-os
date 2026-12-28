import type { NetworkType } from '@/lib/types/wallet';
import {
  applyPurchaseToInventory,
  findMarketplaceListingByProjectId,
  getMarketplaceListing,
  type MarketplaceListingRecord,
} from '@/lib/api/marketplace';
import {
  buildMarketplaceBuyTransaction,
  baseUnitsToDecimalString,
  extractMarketplacePurchase,
  formatMarketplaceFeeAmounts,
  getDefaultMarketplaceNetwork,
  getMarketplaceContractId,
  getMarketplaceNetworkPassphrase,
  getMarketplaceTreasuryAddress,
  getMarketplaceTransactionStatus,
  MarketplaceTransactionError,
  parseListingId,
  quoteMarketplaceFees,
  submitMarketplaceTransaction,
  type MarketplaceFeeQuote,
  type MarketplaceTransactionStatus,
  type SubmitMarketplaceTransactionOptions,
} from '@/lib/stellar/carbon-marketplace';

export interface PurchaseListingLookup {
  listingId?: string;
  projectId?: string;
}

export interface PurchaseQuoteInput extends PurchaseListingLookup {
  quantity: number;
  buyerPublicKey: string;
  network: NetworkType;
  idempotencyKey: string;
  /** Optional RPC server override used by tests. */
  rpcServer?: SubmitMarketplaceTransactionOptions['rpcServer'];
}

export interface MarketplacePurchaseContext {
  idempotencyKey: string;
  listingId: string;
  onChainListingId: string;
  projectId: string;
  projectName: string;
  sellerId: string;
  sellerName: string;
  buyerPublicKey: string;
  quantity: number;
  pricePerTon: number;
  grossAmount: number;
  protocolFee: number;
  sellerProceeds: number;
  royalty: number;
  network: NetworkType;
  feeQuote: MarketplaceFeeQuote;
  remainingQuantity: number;
  createdAt: string;
}

interface PurchaseRecord {
  hash: string;
  context: MarketplacePurchaseContext;
  network: NetworkType;
  status: 'pending' | 'confirmed' | 'failed';
  ledger?: number;
  confirmedAt?: string;
  error?: string;
  remainingQuantity?: number;
  inventoryApplied: boolean;
  listing?: MarketplaceListingRecord | null;
}

const PENDING_PURCHASES = new Map<string, MarketplacePurchaseContext>();
const PURCHASES_BY_HASH = new Map<string, PurchaseRecord>();
const HASH_BY_IDEMPOTENCY_KEY = new Map<string, string>();

export function normalizeMarketplaceNetwork(value?: string | null): NetworkType {
  return value === 'mainnet'
    ? 'mainnet'
    : value === 'testnet'
      ? 'testnet'
      : getDefaultMarketplaceNetwork();
}

export function resolveOnChainListingId(listing: MarketplaceListingRecord): string {
  const candidate = listing.stellarListingId ?? listing.id;
  try {
    return parseListingId(candidate).toString();
  } catch {
    throw new MarketplaceTransactionError(
      `Listing ${listing.id} does not have a valid on-chain listing id.`,
      'INVALID_LISTING'
    );
  }
}

export async function resolveMarketplaceListingForPurchase(
  lookup: PurchaseListingLookup
): Promise<MarketplaceListingRecord | null> {
  if (lookup.listingId?.trim()) {
    const byId = await getMarketplaceListing(lookup.listingId.trim());
    if (byId) return byId;
  }
  if (lookup.projectId?.trim()) {
    const byProject = await findMarketplaceListingByProjectId(lookup.projectId.trim());
    if (byProject) return byProject;
  }
  return null;
}

function assertListingPurchasable(listing: MarketplaceListingRecord, buyerPublicKey: string) {
  if (
    !listing.isActive ||
    (listing.status !== 'published' && listing.status !== 'archived') ||
    listing.quantity <= 0
  ) {
    if (listing.quantity <= 0 || listing.status === 'archived') {
      throw new MarketplaceTransactionError(
        `Listing ${listing.id} is sold out.`,
        'LISTING_NOT_ACTIVE'
      );
    }
    throw new MarketplaceTransactionError(
      `Listing ${listing.id} is not available for purchase.`,
      'LISTING_NOT_ACTIVE'
    );
  }
  if (listing.sellerId === buyerPublicKey) {
    throw new MarketplaceTransactionError(
      'Sellers cannot purchase their own listings.',
      'SELF_TRADE'
    );
  }
}

function buildContext(
  listing: MarketplaceListingRecord,
  input: {
    quantity: number;
    buyerPublicKey: string;
    network: NetworkType;
    idempotencyKey: string;
    onChainListingId: string;
  }
): MarketplacePurchaseContext {
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
    throw new MarketplaceTransactionError(
      'Purchase quantity must be greater than zero.',
      'INVALID_QUANTITY'
    );
  }
  assertListingPurchasable(listing, input.buyerPublicKey);
  if (input.quantity > listing.quantity) {
    throw new MarketplaceTransactionError(
      `Requested quantity ${input.quantity} exceeds available inventory ${listing.quantity}.`,
      'INSUFFICIENT_LIQUIDITY'
    );
  }

  const grossAmount = input.quantity * listing.pricePerTon;
  if (!Number.isFinite(grossAmount) || grossAmount <= 0) {
    throw new MarketplaceTransactionError(
      'Purchase total must be greater than zero.',
      'INVALID_QUANTITY'
    );
  }
  const feeQuote = quoteMarketplaceFees(grossAmount);
  return {
    idempotencyKey: input.idempotencyKey,
    listingId: listing.id,
    onChainListingId: input.onChainListingId,
    projectId: listing.projectId,
    projectName: listing.projectName,
    sellerId: listing.sellerId,
    sellerName: listing.sellerName,
    buyerPublicKey: input.buyerPublicKey,
    quantity: input.quantity,
    pricePerTon: listing.pricePerTon,
    grossAmount: feeQuote.gross,
    protocolFee: feeQuote.protocolFee,
    sellerProceeds: feeQuote.sellerProceeds,
    royalty: feeQuote.royalty,
    network: input.network,
    feeQuote,
    remainingQuantity: Math.max(0, listing.quantity - input.quantity),
    createdAt: new Date().toISOString(),
  };
}

export function buildFeeBreakdown(context: MarketplacePurchaseContext) {
  const treasuryAddress = getMarketplaceTreasuryAddress(context.network);
  return {
    subtotal: context.grossAmount,
    protocolFee: context.protocolFee,
    protocolFeeRate: 0.01,
    sellerProceeds: context.sellerProceeds,
    totalAmount: context.grossAmount,
    paymentAsset: 'USDC',
    treasuryAddress,
    sellerAddress: context.sellerId,
  };
}

function serializePurchaseContext(context: MarketplacePurchaseContext) {
  const treasuryAddress = getMarketplaceTreasuryAddress(context.network);
  const amounts = formatMarketplaceFeeAmounts(context.feeQuote);
  return {
    idempotencyKey: context.idempotencyKey,
    network: context.network,
    listingId: context.listingId,
    onChainListingId: context.onChainListingId,
    projectId: context.projectId,
    projectName: context.projectName,
    quantity: context.quantity,
    pricePerTon: context.pricePerTon,
    grossAmount: amounts.grossAmount,
    totalAmount: context.grossAmount,
    feeAmount: amounts.protocolFeeAmount,
    netAmount: amounts.sellerProceedsAmount,
    protocolFee: context.protocolFee,
    protocolFeeAmount: amounts.protocolFeeAmount,
    sellerProceeds: context.sellerProceeds,
    sellerProceedsAmount: amounts.sellerProceedsAmount,
    royaltyAmount: amounts.royaltyAmount,
    treasuryAddress,
    sellerAddress: context.sellerId,
    sellerName: context.sellerName,
    remainingQuantity: context.remainingQuantity,
    feeBreakdown: buildFeeBreakdown(context),
  };
}

export interface BuildMarketplacePurchaseResponse {
  transactionXdr: string;
  networkPassphrase: string;
  contractId: string;
  idempotencyKey: string;
  network: NetworkType;
  listingId: string;
  onChainListingId: string;
  projectId: string;
  projectName: string;
  sellerName: string;
  sellerAddress: string;
  treasuryAddress: string;
  quantity: number;
  pricePerTon: number;
  grossAmount: string;
  totalAmount: number;
  feeAmount: string;
  netAmount: string;
  protocolFee: number;
  protocolFeeAmount: string;
  sellerProceeds: number;
  sellerProceedsAmount: string;
  royaltyAmount: string;
  remainingQuantity: number;
  feeBreakdown: ReturnType<typeof buildFeeBreakdown>;
}

export async function buildMarketplacePurchaseQuote(
  input: PurchaseQuoteInput
): Promise<BuildMarketplacePurchaseResponse> {
  const listing = await resolveMarketplaceListingForPurchase(input);
  if (!listing) {
    const identifier = input.listingId?.trim() || input.projectId?.trim() || 'unknown';
    throw new MarketplaceTransactionError(
      `Marketplace listing ${identifier} was not found.`,
      'LISTING_NOT_FOUND'
    );
  }

  const onChainListingId = resolveOnChainListingId(listing);
  const context = buildContext(listing, {
    quantity: input.quantity,
    buyerPublicKey: input.buyerPublicKey,
    network: input.network,
    idempotencyKey: input.idempotencyKey,
    onChainListingId,
  });

  const existingHash = HASH_BY_IDEMPOTENCY_KEY.get(input.idempotencyKey);
  if (existingHash) {
    const existing = PURCHASES_BY_HASH.get(existingHash);
    if (existing?.status === 'confirmed') {
      throw new MarketplaceTransactionError(
        'This purchase has already been completed with the supplied idempotency key.',
        'SUBMISSION_FAILED'
      );
    }
  }

  const built = await buildMarketplaceBuyTransaction({
    listingId: onChainListingId,
    quantity: context.quantity,
    buyerPublicKey: context.buyerPublicKey,
    network: context.network,
    idempotencyKey: context.idempotencyKey,
    rpcServer: input.rpcServer,
  });
  PENDING_PURCHASES.set(context.idempotencyKey, context);

  return {
    transactionXdr: built.transactionXdr,
    networkPassphrase: built.networkPassphrase,
    contractId: built.contractId,
    ...serializePurchaseContext(context),
  };
}

export interface SubmitPurchaseInput {
  signedXdr: string;
  idempotencyKey?: string;
  listingId?: string;
  projectId?: string;
  quantity?: number;
  buyerPublicKey?: string;
  network?: NetworkType;
  transactionOptions?: SubmitMarketplaceTransactionOptions;
}

export interface SubmitMarketplacePurchaseResponse {
  hash: string;
  transactionHash: string;
  status: 'pending' | 'confirmed' | 'failed';
  ledger?: number;
  confirmedAt?: string;
  error?: string;
  listingId?: string;
  onChainListingId?: string;
  projectId?: string;
  projectName?: string;
  quantity?: number;
  pricePerTon?: number;
  grossAmount?: number;
  totalAmount?: number;
  protocolFee?: number;
  sellerProceeds?: number;
  remainingQuantity?: number;
  feeBreakdown?: ReturnType<typeof buildFeeBreakdown>;
  listing?: MarketplaceListingRecord | null;
}

function serializePurchaseRecord(record: PurchaseRecord): SubmitMarketplacePurchaseResponse {
  const context = record.context;
  return {
    hash: record.hash,
    transactionHash: record.hash,
    status: record.status,
    ledger: record.ledger,
    confirmedAt: record.confirmedAt,
    error: record.error,
    listingId: context.listingId,
    onChainListingId: context.onChainListingId,
    projectId: context.projectId,
    projectName: context.projectName,
    quantity: context.quantity,
    pricePerTon: context.pricePerTon,
    grossAmount: context.grossAmount,
    totalAmount: context.grossAmount,
    protocolFee: context.protocolFee,
    sellerProceeds: context.sellerProceeds,
    remainingQuantity:
      record.remainingQuantity !== undefined ? record.remainingQuantity : context.remainingQuantity,
    feeBreakdown: buildFeeBreakdown(context),
    listing: record.listing ?? null,
  };
}

async function resolveContextForSubmit(
  input: SubmitPurchaseInput,
  network: NetworkType,
  extracted: ReturnType<typeof extractMarketplacePurchase>
): Promise<MarketplacePurchaseContext | null> {
  const idempotencyKey = input.idempotencyKey ?? extracted?.idempotencyKey;
  if (idempotencyKey) {
    const pending = PENDING_PURCHASES.get(idempotencyKey);
    if (pending) return pending;
  }

  const listingLookup: PurchaseListingLookup = {
    listingId: input.listingId,
    projectId: input.projectId,
  };
  if (!listingLookup.listingId && !listingLookup.projectId && extracted?.listingId) {
    listingLookup.listingId = extracted.listingId;
  }
  const listing = await resolveMarketplaceListingForPurchase(listingLookup);
  if (!listing) return null;

  const quantity =
    input.quantity ??
    (extracted?.amount && /^\d+$/.test(extracted.amount) ? Number(extracted.amount) : undefined);
  if (!quantity || quantity <= 0) return null;
  const buyerPublicKey = input.buyerPublicKey ?? extracted?.buyerPublicKey ?? '';
  if (!buyerPublicKey) return null;
  const onChainListingId = extracted?.listingId ?? resolveOnChainListingId(listing);
  return buildContext(listing, {
    quantity,
    buyerPublicKey,
    network,
    idempotencyKey: idempotencyKey ?? `submit-${listing.id}-${Date.now()}`,
    onChainListingId,
  });
}

function recordConfirmedInventory(
  context: MarketplacePurchaseContext,
  hash: string,
  ledger?: number,
  confirmedAt?: string
): PurchaseRecord {
  const listing = applyPurchaseToInventory(context.listingId, context.quantity, hash);
  const remainingQuantity = listing ? listing.quantity : context.remainingQuantity;
  const record: PurchaseRecord = {
    hash,
    context,
    network: context.network,
    status: 'confirmed',
    ledger,
    confirmedAt: confirmedAt ?? new Date().toISOString(),
    remainingQuantity,
    inventoryApplied: true,
    listing: listing ?? null,
  };
  PURCHASES_BY_HASH.set(hash, record);
  HASH_BY_IDEMPOTENCY_KEY.set(context.idempotencyKey, hash);
  PENDING_PURCHASES.delete(context.idempotencyKey);
  return record;
}

export async function submitMarketplacePurchase(
  input: SubmitPurchaseInput
): Promise<SubmitMarketplacePurchaseResponse> {
  const network = normalizeMarketplaceNetwork(input.network);
  const extracted = extractMarketplacePurchase(input.signedXdr, network);
  const idempotencyKey = input.idempotencyKey ?? extracted?.idempotencyKey;

  if (idempotencyKey) {
    const existingHash = HASH_BY_IDEMPOTENCY_KEY.get(idempotencyKey);
    if (existingHash) {
      const existing = PURCHASES_BY_HASH.get(existingHash);
      if (existing) return serializePurchaseRecord(existing);
    }
  }

  const context = await resolveContextForSubmit(input, network, extracted);
  if (context && extracted?.buyerPublicKey && extracted.buyerPublicKey !== context.buyerPublicKey) {
    throw new MarketplaceTransactionError(
      'Signed transaction buyer does not match the quoted purchase.',
      'SUBMISSION_FAILED'
    );
  }
  if (context && extracted?.listingId && extracted.listingId !== context.onChainListingId) {
    throw new MarketplaceTransactionError(
      'Signed transaction listing does not match the quoted purchase.',
      'SUBMISSION_FAILED'
    );
  }
  if (context && extracted?.contractId) {
    const expectedContract = getMarketplaceContractId(network);
    if (extracted.contractId !== expectedContract) {
      throw new MarketplaceTransactionError(
        'Signed transaction does not target the configured carbon marketplace contract.',
        'SUBMISSION_FAILED'
      );
    }
  }

  const submission = await submitMarketplaceTransaction(input.signedXdr, {
    network,
    ...input.transactionOptions,
  });

  const hash = submission.hash;
  if (submission.status === 'confirmed') {
    if (context) {
      const existing = PURCHASES_BY_HASH.get(hash);
      if (existing?.status === 'confirmed' && existing.inventoryApplied) {
        return serializePurchaseRecord(existing);
      }
      return serializePurchaseRecord(
        recordConfirmedInventory(context, hash, submission.ledger, submission.confirmedAt)
      );
    }
    return {
      hash,
      transactionHash: hash,
      status: 'confirmed',
      ledger: submission.ledger,
      confirmedAt: submission.confirmedAt,
    };
  }

  if (submission.status === 'failed') {
    if (context) {
      const record: PurchaseRecord = {
        hash,
        context,
        network,
        status: 'failed',
        ledger: submission.ledger,
        error: submission.error ?? 'Marketplace transaction failed on the network.',
        inventoryApplied: false,
      };
      PURCHASES_BY_HASH.set(hash, record);
      return serializePurchaseRecord(record);
    }
    return {
      hash,
      transactionHash: hash,
      status: 'failed',
      ledger: submission.ledger,
      error: submission.error ?? 'Marketplace transaction failed on the network.',
    };
  }

  if (context) {
    const record: PurchaseRecord = {
      hash,
      context,
      network,
      status: 'pending',
      error: submission.error,
      inventoryApplied: false,
    };
    PURCHASES_BY_HASH.set(hash, record);
    return serializePurchaseRecord(record);
  }
  return {
    hash,
    transactionHash: hash,
    status: 'pending',
    error: submission.error,
  };
}

export interface PurchaseStatusInput {
  hash: string;
  network?: NetworkType;
  rpcServer?: SubmitMarketplaceTransactionOptions['rpcServer'];
}

export async function getMarketplacePurchaseStatus(
  input: PurchaseStatusInput
): Promise<SubmitMarketplacePurchaseResponse> {
  const network = normalizeMarketplaceNetwork(input.network);
  const existing = PURCHASES_BY_HASH.get(input.hash);
  if (existing?.status === 'confirmed') {
    return serializePurchaseRecord(existing);
  }

  const chainStatus: MarketplaceTransactionStatus = await getMarketplaceTransactionStatus(
    input.hash,
    { network, rpcServer: input.rpcServer }
  );

  if (chainStatus.status === 'confirmed') {
    if (existing?.context) {
      if (existing.inventoryApplied) {
        return serializePurchaseRecord(existing);
      }
      return serializePurchaseRecord(
        recordConfirmedInventory(
          existing.context,
          input.hash,
          chainStatus.ledger,
          chainStatus.confirmedAt
        )
      );
    }
    return {
      hash: input.hash,
      transactionHash: input.hash,
      status: 'confirmed',
      ledger: chainStatus.ledger,
      confirmedAt: chainStatus.confirmedAt,
      listingId: existing?.context?.listingId,
      quantity: existing?.context?.quantity,
    };
  }

  if (chainStatus.status === 'failed') {
    if (existing) {
      existing.status = 'failed';
      existing.error = chainStatus.error ?? 'Marketplace transaction failed on the ledger.';
      existing.ledger = chainStatus.ledger;
      return serializePurchaseRecord(existing);
    }
    return {
      hash: input.hash,
      transactionHash: input.hash,
      status: 'failed',
      ledger: chainStatus.ledger,
      error: chainStatus.error ?? 'Marketplace transaction failed on the ledger.',
    };
  }

  if (existing) {
    existing.error = chainStatus.error ?? existing.error;
    return serializePurchaseRecord(existing);
  }
  return {
    hash: input.hash,
    transactionHash: input.hash,
    status: 'pending',
    error: chainStatus.error,
  };
}

export function getMarketplaceNetworkPassphraseForResponse(network?: NetworkType): string {
  return getMarketplaceNetworkPassphrase(normalizeMarketplaceNetwork(network));
}

export function getMarketplaceContractIdForResponse(network?: NetworkType): string {
  return getMarketplaceContractId(normalizeMarketplaceNetwork(network));
}

export function __resetMarketplacePurchasesForTests(): void {
  PENDING_PURCHASES.clear();
  PURCHASES_BY_HASH.clear();
  HASH_BY_IDEMPOTENCY_KEY.clear();
}

export { baseUnitsToDecimalString };
