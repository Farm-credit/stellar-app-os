import { TransactionBuilder, Asset, Operation, Memo, hash, BASE_FEE } from '@stellar/stellar-sdk';
import { Horizon } from '@stellar/stellar-sdk';
import type { NetworkType } from '@/lib/types/wallet';
import type {
  CreditSelectionState,
  BulkPurchaseOrder,
  BulkPurchaseResult,
} from '@/lib/types/carbon';
import { BULK_PURCHASE_MIN_QUANTITY } from '@/lib/types/carbon';
import { calculateDonationAllocation } from '@/lib/constants/donation';
import { networkConfig } from '@/lib/config/network';
import {
  baseUnitsToDecimalString,
  buildMarketplaceBuyTransaction,
  getMarketplaceNetworkPassphrase,
  quoteMarketplaceFees,
  waitForMarketplaceTransactionConfirmation,
} from './carbon-marketplace';
import { getTreeAsset } from './tree-asset';
import { DEFAULT_CONVERSION_SLIPPAGE, computeSendMax, getXlmPerUsdcRate } from './conversion';
import type { DonationAsset } from '@/lib/types/donation-payment';
import { getRegionPlanterAddresses } from './region-pools';
import { getOfflineTransactionQueue, type QueuedTransaction } from './offline-transaction-queue';

// Re-export so callers can import TREE asset helper from this module
export { getTreeAsset };

export function getNetworkPassphrase(_network?: NetworkType): string {
  return networkConfig.networkPassphrase;
}

export function getUsdcAsset(_network?: NetworkType): Asset {
  return new Asset('USDC', networkConfig.usdcIssuer);
}

export function getUsdtAsset(_network?: NetworkType): Asset {
  return new Asset('USDT', networkConfig.usdtIssuer);
}

export function getEurcAsset(_network?: NetworkType): Asset {
  return new Asset('EURC', networkConfig.eurcIssuer);
}

function getDonationPaymentAsset(asset: DonationAsset, network?: NetworkType): Asset {
  switch (asset) {
    case 'USDC':
      return getUsdcAsset(network);
    case 'USDT':
      return getUsdtAsset(network);
    case 'EURC':
      return getEurcAsset(network);
    default:
      throw new Error(`No direct asset exists for ${asset}`);
  }
}

export function getCarbonCreditAsset(_network?: NetworkType): Asset {
  return new Asset('CARBON', networkConfig.carbonCreditIssuer);
}

export async function buildPaymentTransaction(
  selection: CreditSelectionState,
  sourcePublicKey: string,
  network: NetworkType,
  idempotencyKey: string
): Promise<{ transactionXdr: string; networkPassphrase: string }> {
  if (!selection.projectId || selection.quantity <= 0 || selection.calculatedPrice <= 0) {
    throw new Error('Invalid selection for transaction');
  }

  const networkPassphrase = getNetworkPassphrase(network);
  const server = new Horizon.Server(networkConfig.horizonUrl);
  const sourceAccount = await server.loadAccount(sourcePublicKey);

  const usdcAsset = getUsdcAsset(network);
  const recipientAddress = networkConfig.addresses.bulkRecipient;

  // Payment transaction: transfers USDC to the platform's bulk-recipient address.
  // TREE token minting (one TREE per credit purchased) is performed server-side
  // via buildTreeMintTransaction() in lib/stellar/tree-token.ts once this
  // transaction is confirmed on-chain.
  const transaction = new TransactionBuilder(sourceAccount, {
    fee: '100',
    networkPassphrase,
  })
    .addOperation(
      Operation.payment({
        destination: recipientAddress,
        asset: usdcAsset,
        amount: selection.calculatedPrice.toFixed(7),
      })
    )
    .addMemo(Memo.text(idempotencyKey))
    .setTimeout(300)
    .build();

  return {
    transactionXdr: transaction.toXDR(),
    networkPassphrase,
  };
}

export async function submitTransaction(
  signedTransactionXdr: string,
  _network?: NetworkType
): Promise<string> {
  const horizonUrl = networkConfig.horizonUrl;

  const response = await fetch(`${horizonUrl}/transactions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: `tx=${encodeURIComponent(signedTransactionXdr)}`,
  });

  if (!response.ok) {
    const errorData = (await response.json()) as {
      extras?: {
        result_codes?: {
          transaction?: string;
          operations?: string[];
        };
        result_xdr?: string;
      };
      detail?: string;
      type?: string;
    };

    // Build detailed error message
    let errorMessage = 'Transaction submission failed';

    if (errorData.extras?.result_codes?.transaction) {
      errorMessage = `Transaction failed: ${errorData.extras.result_codes.transaction}`;

      // Add operation-level errors if available
      if (
        errorData.extras.result_codes.operations &&
        errorData.extras.result_codes.operations.length > 0
      ) {
        const operationErrors = errorData.extras.result_codes.operations.filter(
          (op) => op !== 'op_success'
        );
        if (operationErrors.length > 0) {
          errorMessage += ` (Operations: ${operationErrors.join(', ')})`;
        }
      }
    } else if (errorData.detail) {
      errorMessage = errorData.detail;
    } else if (errorData.type) {
      errorMessage = errorData.type;
    }

    throw new Error(errorMessage);
  }

  const result = (await response.json()) as { hash: string };
  return result.hash;
}

// Replanting buffer fund address — receives 30% of each donation
const REPLANTING_BUFFER_ADDRESS = networkConfig.addresses.replantingBuffer;

// Planting escrow address — receives 70% of each donation
const PLANTING_ADDRESS = 'GABEMKJNR4GK7M4FROGA7I7PG63N2CKE3EGDSBSISG56SVL2O3KRNDXA';

/** Maximum trees per batch — mirrors the contract's MAX_BATCH_SIZE */
export const MAX_BATCH_TREES = 50;

export interface DonationTransactionResult {
  transactionXdr: string;
  networkPassphrase: string;
  /** Payment asset the donor's account is debited in. */
  asset: DonationAsset;
  /**
   * Amount debited from the donor, in the payment asset. For USDC this is the
   * total donation; for XLM it is the `sendMax` ceiling (quote + slippage).
   */
  estimatedSourceAmount: string;
}

/**
 * Build a single Stellar transaction that funds N tree slots.
 *
 * Gas efficiency: one transaction, one fee (100 * 2N stroops), one signature.
 * Each tree produces two operations: 70% to planting escrow, 30% to buffer fund.
 *
 * Escrow accounting is always denominated in USDC. When `asset` is 'XLM' the
 * donor pays XLM and each operation becomes a strict-receive path payment that
 * converts XLM → USDC on the Stellar DEX, so the escrow receives the exact USDC
 * allocation while the donor's XLM cost is bounded by a slippage-padded `sendMax`.
 *
 * Supports:
 * - Multi-asset (USDC, USDT, EURC direct; XLM via DEX)
 * - Region-based planter pool splitting (if regionId provided)
 *
 * @param amount             - Per-tree donation amount in USD (escrow credited in USDC)
 * @param sourcePublicKey    - Donor Stellar public key
 * @param network            - testnet | mainnet
 * @param idempotencyKey     - Unique idempotency key
 * @param treeCount          - Number of trees (1–50)
 * @param asset              - Payment asset: stablecoin (direct) or XLM (converted)
 * @param slippageTolerance  - Slippage allowance for the XLM→USDC conversion
 * @param regionId           - Optional region ID for planter pool splitting
 */
export async function buildDonationTransaction(
  amount: number,
  sourcePublicKey: string,
  network: NetworkType,
  idempotencyKey: string,
  treeCount = 1,
  asset: DonationAsset = 'USDC',
  slippageTolerance: number = DEFAULT_CONVERSION_SLIPPAGE,
  regionId?: string,
  partnerAddress?: string
): Promise<DonationTransactionResult> {
  const normalizedAsset = asset.toUpperCase() as DonationAsset;
  const normalizedRegionId = regionId?.trim() || undefined;

  if (amount <= 0) {
    throw new Error('Donation amount must be greater than zero');
  }
  if (treeCount < 1 || treeCount > MAX_BATCH_TREES) {
    throw new Error(`Tree count must be between 1 and ${MAX_BATCH_TREES}`);
  }
  if (!['USDC', 'USDT', 'EURC', 'XLM'].includes(normalizedAsset)) {
    throw new Error(`Unsupported donation asset: ${asset}`);
  }

  const networkPassphrase = getNetworkPassphrase(network);
  const server = new Horizon.Server(networkConfig.horizonUrl);
  const sourceAccount = await server.loadAccount(sourcePublicKey);
  const usdcAsset = getUsdcAsset(network);

  const builder = new TransactionBuilder(sourceAccount, {
    fee: BASE_FEE,
    networkPassphrase,
  });

  let estimatedSourceAmount: string;
  const regionPlanterAddresses = partnerAddress
    ? [partnerAddress]
    : getRegionPlanterAddresses(normalizedRegionId);

  if (normalizedAsset !== 'XLM') {
    const paymentAsset = getDonationPaymentAsset(normalizedAsset, network);
    // Direct stablecoin payments: 70% to planting escrow + 30% buffer.
    for (let i = 0; i < treeCount; i++) {
      const { planting, buffer } = calculateDonationAllocation(amount);

      if (regionPlanterAddresses.length > 0) {
        const planterCount = regionPlanterAddresses.length;
        const baseShare = Math.floor((planting / planterCount) * 1e7) / 1e7;
        for (let j = 0; j < planterCount; j += 1) {
          const amountForPlanter =
            j === 0
              ? parseFloat((planting - baseShare * (planterCount - 1)).toFixed(7))
              : baseShare;
          builder.addOperation(
            Operation.payment({
              destination: regionPlanterAddresses[j],
              asset: paymentAsset,
              amount: amountForPlanter.toFixed(7),
            })
          );
        }
      } else {
        builder.addOperation(
          Operation.payment({
            destination: PLANTING_ADDRESS,
            asset: paymentAsset,
            amount: planting.toFixed(7),
          })
        );
      }

      builder.addOperation(
        Operation.payment({
          destination: REPLANTING_BUFFER_ADDRESS,
          asset: paymentAsset,
          amount: buffer.toFixed(7),
        })
      );
    }
    estimatedSourceAmount = (amount * treeCount).toFixed(7);
  } else {
    // XLM → USDC via path payments
    const totalUsdc = amount * treeCount;
    const xlmPerUsdc = await getXlmPerUsdcRate(totalUsdc, network);

    let totalSendMax = 0;

    for (let i = 0; i < treeCount; i++) {
      const { planting, buffer } = calculateDonationAllocation(amount);
      const bufferMax = computeSendMax(buffer, xlmPerUsdc, slippageTolerance);
      totalSendMax += parseFloat(bufferMax);

      if (regionPlanterAddresses.length > 0) {
        const planterCount = regionPlanterAddresses.length;
        const baseShare = Math.floor((planting / planterCount) * 1e7) / 1e7;
        for (let j = 0; j < planterCount; j += 1) {
          const amountForPlanter =
            j === 0
              ? parseFloat((planting - baseShare * (planterCount - 1)).toFixed(7))
              : baseShare;
          const planterMax = computeSendMax(amountForPlanter, xlmPerUsdc, slippageTolerance);
          totalSendMax += parseFloat(planterMax);
          builder.addOperation(
            Operation.pathPaymentStrictReceive({
              sendAsset: Asset.native(),
              sendMax: planterMax,
              destination: regionPlanterAddresses[j],
              destAsset: usdcAsset,
              destAmount: amountForPlanter.toFixed(7),
              path: [],
            })
          );
        }
      } else {
        const plantingMax = computeSendMax(planting, xlmPerUsdc, slippageTolerance);
        totalSendMax += parseFloat(plantingMax);
        builder.addOperation(
          Operation.pathPaymentStrictReceive({
            sendAsset: Asset.native(),
            sendMax: plantingMax,
            destination: PLANTING_ADDRESS,
            destAsset: usdcAsset,
            destAmount: planting.toFixed(7),
            path: [],
          })
        );
      }

      builder.addOperation(
        Operation.pathPaymentStrictReceive({
          sendAsset: Asset.native(),
          sendMax: bufferMax,
          destination: REPLANTING_BUFFER_ADDRESS,
          destAsset: usdcAsset,
          destAmount: buffer.toFixed(7),
          path: [],
        })
      );
    }
    estimatedSourceAmount = totalSendMax.toFixed(7);
  }

  const transaction = builder
    .addMemo(Memo.text(`donate:${idempotencyKey.slice(0, 20)}`))
    .setTimeout(300)
    .build();

  console.info('[stellar] Built donation transaction', {
    sourcePublicKey,
    treeCount,
    asset: normalizedAsset,
    regionId: regionId ?? 'none',
  });

  return {
    transactionXdr: transaction.toXDR(),
    networkPassphrase,
    asset: normalizedAsset,
    estimatedSourceAmount,
  };
}
export function getStellarExplorerUrl(transactionHash: string, network?: NetworkType): string {
  const net = network ?? networkConfig.network;
  const networkParam = net === 'mainnet' ? 'public' : 'testnet';
  return `https://stellar.expert/explorer/${networkParam}/tx/${transactionHash}`;
}

// ─── Bulk / Corporate Purchase ────────────────────────────────────────────────

/**
 * Builds a bulk-purchase transaction for corporate buyers (≥ 100 tokens).
 *
 * Metadata handling:
 *  - 'on-chain'  → SHA-256 hash of the JSON metadata is embedded as a Memo.hash
 *  - 'ipfs'      → caller is expected to pin the metadata first; the returned
 *                  `memoValue` is the first 28 chars of the CID for the memo text
 *  - 'none'      → plain text memo with the order reference
 */
export async function buildBulkPurchaseTransaction(
  order: BulkPurchaseOrder
): Promise<BulkPurchaseResult> {
  const { projectId, quantity, totalPrice, buyerPublicKey, network, metadata } = order;

  if (quantity < BULK_PURCHASE_MIN_QUANTITY)
    throw new Error(
      `Bulk purchase requires at least ${BULK_PURCHASE_MIN_QUANTITY.toLocaleString('en-US')} tokens`
    );
  if (totalPrice <= 0) throw new Error('Total price must be greater than zero');

  const networkPassphrase = getNetworkPassphrase(network);
  const server = new Horizon.Server(networkConfig.horizonUrl);
  const sourceAccount = await server.loadAccount(buyerPublicKey);
  const usdcAsset = getUsdcAsset(network);
  const recipient = networkConfig.addresses.bulkRecipient;

  // Build memo based on metadata storage preference
  let memo: Memo;
  let ipfsCid: string | undefined;
  let memoValue: string | undefined;

  if (metadata?.storageType === 'on-chain') {
    // Hash the metadata JSON and embed it as a 32-byte memo hash
    const metaJson = JSON.stringify({
      companyName: metadata.companyName,
      initiativeDescription: metadata.initiativeDescription,
      initiativeUrl: metadata.initiativeUrl,
      projectId,
      quantity,
    });
    const metaHash = hash(Buffer.from(metaJson, 'utf8'));
    memo = Memo.hash(metaHash.toString('hex'));
    memoValue = metaHash.toString('hex');
  } else if (metadata?.storageType === 'ipfs') {
    // The IPFS CID is provided via metadata.storageRef (pinned before calling this fn)
    const cid = metadata.storageRef ?? '';
    ipfsCid = cid;
    // Stellar memo text is max 28 bytes; prefix with 'ipfs:' and truncate
    memoValue = `ipfs:${cid}`.slice(0, 28);
    memo = Memo.text(memoValue);
  } else {
    // No metadata — simple reference memo
    memoValue = `bulk:${projectId}`.slice(0, 28);
    memo = Memo.text(memoValue);
  }

  const transaction = new TransactionBuilder(sourceAccount, {
    fee: '1000', // higher base fee for bulk ops
    networkPassphrase,
  })
    .addOperation(
      Operation.payment({
        destination: recipient,
        asset: usdcAsset,
        amount: totalPrice.toFixed(7),
      })
    )
    .addMemo(memo)
    .setTimeout(300)
    .build();

  console.info('[stellar] Built bulk purchase transaction', {
    projectId,
    quantity,
    buyerPublicKey,
  });

  return {
    transactionXdr: transaction.toXDR(),
    networkPassphrase,
    ipfsCid,
    memoValue,
  };
}

// ─── Marketplace Purchase (Soroban carbon-marketplace contract) ───────────────

/** Protocol fee charged on every marketplace purchase, in basis points (1%). */
export const MARKETPLACE_PROTOCOL_FEE_BPS = 100;

export interface MarketplacePurchaseParams {
  /** On-chain listing id in the carbon-marketplace contract. */
  listingId: number | bigint | string;
  /** Number of credits to purchase. */
  quantity: number;
  /** Total purchase price in USDC (gross, before fee split). */
  totalPrice: number;
  /** Buyer Stellar public key (transaction source). */
  buyerPublicKey: string;
  /** Target network. */
  network: NetworkType;
  /** Unique idempotency key, embedded as the transaction memo. */
  idempotencyKey: string;
  /** Optional explicit contract-token amount override. */
  amount?: number | bigint;
  /** Optional planter royalty in basis points (mirrors on-chain config). */
  royaltyBps?: number;
}

export interface MarketplacePurchaseResult {
  transactionXdr: string;
  networkPassphrase: string;
  /** Gross amount debited from the buyer, in USDC. */
  grossAmount: string;
  /** 1% protocol fee routed on-chain to the treasury contract. */
  protocolFeeAmount: string;
  /** Net proceeds transferred to the seller. */
  sellerProceedsAmount: string;
}

/**
 * Splits a gross purchase amount into the 1% protocol fee and seller proceeds.
 * Mirrors the rounding used by the carbon-marketplace contract so the UI can
 * display the exact on-chain amounts before signing.
 */
export function calculateMarketplaceFeeSplit(
  totalPrice: number,
  royaltyBps = 0
): {
  gross: number;
  protocolFee: number;
  sellerProceeds: number;
} {
  const quote = quoteMarketplaceFees(totalPrice, royaltyBps);
  return {
    gross: quote.gross,
    protocolFee: quote.protocolFee,
    sellerProceeds: quote.sellerProceeds,
  };
}

/**
 * Builds an unsigned marketplace purchase transaction that invokes the
 * `carbon-marketplace` contract's 3-argument `buy(buyer, listing_id, amount)`
 * entry point using Soroban RPC simulation and resource assembly.
 *
 * The contract settles atomically on-chain:
 *  - 1% protocol fee is routed to the treasury contract (or accrued for it)
 *  - net proceeds are transferred to the listing seller
 *  - purchased credits are transferred to the buyer and listing inventory updates
 *
 * The returned XDR is assembled and must be signed by the connected wallet
 * before being submitted via `submitMarketplaceTransaction`.
 */
export async function buildMarketplacePurchaseTransaction(
  params: MarketplacePurchaseParams
): Promise<MarketplacePurchaseResult> {
  const {
    listingId,
    quantity,
    totalPrice,
    buyerPublicKey,
    network,
    idempotencyKey,
    amount,
    royaltyBps = 0,
  } = params;

  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error('Purchase quantity must be greater than zero');
  }
  if (!Number.isFinite(totalPrice) || totalPrice <= 0) {
    throw new Error('Total price must be greater than zero');
  }
  if (!idempotencyKey) {
    throw new Error('An idempotency key is required for marketplace purchases');
  }

  const quote = quoteMarketplaceFees(totalPrice, royaltyBps);
  const built = await buildMarketplaceBuyTransaction({
    listingId,
    quantity,
    buyerPublicKey,
    network,
    idempotencyKey,
    amount: amount !== undefined ? BigInt(amount) : undefined,
  });

  console.info('[stellar] Built marketplace purchase transaction', {
    listingId: built.listingId,
    quantity,
    buyerPublicKey,
    protocolFee: baseUnitsToDecimalString(quote.protocolFeeBaseUnits),
    sellerProceeds: baseUnitsToDecimalString(quote.sellerProceedsBaseUnits),
  });

  return {
    transactionXdr: built.transactionXdr,
    networkPassphrase: built.networkPassphrase,
    grossAmount: baseUnitsToDecimalString(quote.grossBaseUnits),
    protocolFeeAmount: baseUnitsToDecimalString(quote.protocolFeeBaseUnits),
    sellerProceedsAmount: baseUnitsToDecimalString(quote.sellerProceedsBaseUnits),
  };
}

export interface TransactionConfirmation {
  hash: string;
  status: 'confirmed' | 'failed' | 'pending';
  ledger?: number;
  resultXdr?: string;
  confirmedAt?: string;
  error?: string;
}

/**
 * Polls Soroban RPC until a submitted marketplace transaction is confirmed,
 * failed, or the timeout elapses. Returns the final confirmation state.
 */
export async function waitForTransactionConfirmation(
  transactionHash: string,
  options: {
    timeoutMs?: number;
    pollIntervalMs?: number;
    network?: NetworkType;
  } = {}
): Promise<TransactionConfirmation> {
  const { timeoutMs = 60_000, pollIntervalMs = 2_000, network = 'testnet' } = options;
  const confirmation = await waitForMarketplaceTransactionConfirmation(transactionHash, {
    network,
    timeoutMs,
    pollIntervalMs,
  });
  return {
    hash: confirmation.hash,
    status: confirmation.status,
    ledger: confirmation.ledger,
    resultXdr: confirmation.resultXdr,
    confirmedAt: confirmation.confirmedAt,
    error: confirmation.error,
  };
}

/**
 * Reads the remaining on-chain inventory for a marketplace listing from the
 * carbon-marketplace contract's `get_listing` view.
 */
export async function fetchMarketplaceInventory(
  listingId: string | number | bigint,
  network: NetworkType = 'testnet'
): Promise<number> {
  const { fetchMarketplaceListingInventory } = await import('./carbon-marketplace');
  return fetchMarketplaceListingInventory(listingId, network);
}

export interface PurchaseMarketplaceListingParams {
  listingId: string;
  buyer?: string;
  quantity?: number;
  pricePerTon?: number;
  network?: NetworkType;
  idempotencyKey?: string;
  signTransaction: (transactionXdr: string, networkPassphrase: string) => Promise<string>;
  onStatusChange?: (status: 'signing' | 'submitting' | 'confirming' | 'confirmed') => void;
}

export interface MarketplaceListingPurchaseResult {
  txHash: string;
  transactionHash: string;
  status: 'confirmed';
  listingId: string;
  quantity: number;
  pricePerTon: number;
  grossAmount: number;
  totalPrice: number;
  protocolFee: number;
  sellerProceeds: number;
  remainingQuantity: number;
  ledger?: number;
  confirmedAt?: string;
}

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `mkt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function parseAmount(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

/**
 * End-to-end browser checkout helper used by the marketplace detail page:
 * builds the Soroban transaction server-side, requests a wallet signature,
 * submits the signed envelope, and waits for on-chain confirmation.
 */
export async function purchaseMarketplaceListing(
  params: PurchaseMarketplaceListingParams
): Promise<MarketplaceListingPurchaseResult> {
  const {
    listingId,
    buyer,
    quantity = 1,
    pricePerTon = 0,
    signTransaction,
    onStatusChange,
  } = params;
  if (!listingId) throw new Error('Listing ID is required');
  if (!buyer) throw new Error('Connect a Stellar wallet before purchasing');
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error('Purchase quantity must be greater than zero');
  }
  if (typeof signTransaction !== 'function') {
    throw new Error('A wallet signer is required to purchase a listing');
  }

  const network = params.network ?? networkConfig.network ?? 'testnet';
  const idempotencyKey = params.idempotencyKey ?? createIdempotencyKey();
  const requestedTotal = quantity * pricePerTon;

  onStatusChange?.('signing');
  const buildResponse = await fetch('/api/marketplace/purchase', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      listingId,
      quantity,
      buyerPublicKey: buyer,
      network,
      idempotencyKey,
      totalAmount: Number.isFinite(requestedTotal) ? requestedTotal : undefined,
    }),
  });
  const buildBody = (await buildResponse.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!buildResponse.ok) {
    const message =
      buildBody && typeof buildBody.error === 'string'
        ? buildBody.error
        : 'Failed to build marketplace purchase transaction.';
    throw new Error(message);
  }
  const transactionXdr = buildBody?.transactionXdr;
  if (typeof transactionXdr !== 'string' || !transactionXdr) {
    throw new Error('Purchase transaction was not returned by the server.');
  }
  const networkPassphrase =
    (typeof buildBody?.networkPassphrase === 'string' && buildBody.networkPassphrase) ||
    getMarketplaceNetworkPassphrase(network);

  const signedXdr = await signTransaction(transactionXdr, networkPassphrase);
  if (!signedXdr) {
    throw new Error('Wallet did not return a signed transaction.');
  }

  onStatusChange?.('submitting');
  const submitResponse = await fetch('/api/marketplace/purchase/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      signedXdr,
      idempotencyKey,
      listingId,
      quantity,
      network,
    }),
  });
  const submitBody = (await submitResponse.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!submitResponse.ok) {
    const message =
      submitBody && typeof submitBody.error === 'string'
        ? submitBody.error
        : 'Failed to submit marketplace purchase transaction.';
    throw new Error(message);
  }
  const rawHash =
    (typeof submitBody?.hash === 'string' && submitBody.hash) ||
    (typeof submitBody?.transactionHash === 'string' && submitBody.transactionHash) ||
    '';
  if (!rawHash) {
    throw new Error('Transaction hash was not returned after submission.');
  }

  let status = typeof submitBody?.status === 'string' ? submitBody.status : 'pending';
  let finalBody = submitBody;
  let lastError = submitBody && typeof submitBody.error === 'string' ? submitBody.error : undefined;

  if (status !== 'confirmed') {
    onStatusChange?.('confirming');
    for (let attempt = 0; attempt < 40 && status !== 'confirmed'; attempt += 1) {
      if (status === 'failed') {
        throw new Error(lastError ?? 'Marketplace transaction failed on the network.');
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const statusResponse = await fetch(
        `/api/marketplace/purchase/status?hash=${encodeURIComponent(rawHash)}&network=${encodeURIComponent(network)}`
      );
      if (!statusResponse.ok) continue;
      const statusBody = (await statusResponse.json().catch(() => null)) as Record<
        string,
        unknown
      > | null;
      if (!statusBody) continue;
      status = typeof statusBody.status === 'string' ? statusBody.status : 'pending';
      finalBody = statusBody;
      if (typeof statusBody.error === 'string') lastError = statusBody.error;
    }
  }
  if (status !== 'confirmed') {
    throw new Error(lastError ?? 'Timed out waiting for marketplace transaction confirmation.');
  }

  onStatusChange?.('confirmed');
  const price = parseAmount(finalBody?.pricePerTon ?? buildBody?.pricePerTon, pricePerTon);
  const grossAmount = parseAmount(
    finalBody?.grossAmount ??
      finalBody?.totalAmount ??
      buildBody?.grossAmount ??
      buildBody?.totalAmount,
    quantity * price
  );
  const protocolFee = parseAmount(
    finalBody?.protocolFee ?? buildBody?.protocolFee,
    calculateMarketplaceFeeSplit(grossAmount).protocolFee
  );
  const sellerProceeds = parseAmount(
    finalBody?.sellerProceeds ?? buildBody?.sellerProceeds,
    Math.max(0, grossAmount - protocolFee)
  );
  const remainingQuantity = parseAmount(
    finalBody?.remainingQuantity ?? buildBody?.remainingQuantity,
    0
  );
  const resolvedListingId =
    (typeof finalBody?.listingId === 'string' && finalBody.listingId) ||
    (typeof buildBody?.listingId === 'string' && buildBody.listingId) ||
    listingId;

  return {
    txHash: rawHash,
    transactionHash: rawHash,
    status: 'confirmed',
    listingId: resolvedListingId,
    quantity,
    pricePerTon: price,
    grossAmount,
    totalPrice: grossAmount,
    protocolFee,
    sellerProceeds,
    remainingQuantity,
    ledger: typeof finalBody?.ledger === 'number' ? finalBody.ledger : undefined,
    confirmedAt: typeof finalBody?.confirmedAt === 'string' ? finalBody.confirmedAt : undefined,
  };
}

// ─── Offline transaction queueing (Issue #2020) ─────────────────────────────
//
// Signed XDRs can be queued in IndexedDB when the device is offline and
// broadcast automatically once connectivity resumes. The queue lives in
// `./offline-transaction-queue`; these helpers expose it from the transaction
// module so callers don't need to import the queue directly.

export interface EnqueueSignedTransactionOptions {
  signedXdr: string;
  networkPassphrase: string;
  network?: NetworkType;
  sourcePublicKey: string;
  description?: string;
}

/**
 * Queues a signed transaction XDR for later broadcast. Use this when the
 * device is offline or when `submitTransaction` fails due to a network error.
 */
export async function enqueueSignedTransaction(
  options: EnqueueSignedTransactionOptions
): Promise<QueuedTransaction> {
  return getOfflineTransactionQueue().enqueue(options);
}

/** Lists all transactions currently in the offline queue. */
export async function listQueuedTransactions(): Promise<QueuedTransaction[]> {
  return getOfflineTransactionQueue().list();
}

/**
 * Attempts to broadcast a single queued transaction. Returns the updated
 * record (status `broadcast`, `failed`, or `needs_resign`).
 */
export async function broadcastQueuedTransaction(id: string): Promise<QueuedTransaction> {
  return getOfflineTransactionQueue().broadcast(id);
}

/** Removes a queued transaction (cancel before broadcast). */
export async function cancelQueuedTransaction(id: string): Promise<boolean> {
  return getOfflineTransactionQueue().cancel(id);
}

/** Broadcasts every pending/failed queued transaction. Call on reconnect. */
export async function flushQueuedTransactions(): Promise<QueuedTransaction[]> {
  return getOfflineTransactionQueue().flushPending();
}

/**
 * Submits a signed transaction directly; if submission fails with a network
 * error, the XDR is queued for later broadcast. Horizon-level failures
 * (e.g. `tx_bad_seq`) are thrown to the caller.
 */
export async function submitOrQueueTransaction(
  options: EnqueueSignedTransactionOptions
): Promise<{ hash?: string; queued?: QueuedTransaction }> {
  try {
    const hash = await submitTransaction(options.signedXdr, options.network);
    return { hash };
  } catch (error) {
    // Network-level failures (no response / non-Horizon error) → queue it.
    const message = error instanceof Error ? error.message : String(error);
    const isNetworkFailure =
      error instanceof TypeError ||
      /network|failed to fetch|fetch failed|ENOTFOUND|ECONNREFUSED/i.test(message);
    if (isNetworkFailure) {
      const queued = await enqueueSignedTransaction(options);
      return { queued };
    }
    throw error;
  }
}
