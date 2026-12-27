import {
  TransactionBuilder,
  Asset,
  Operation,
  Memo,
  hash,
  BASE_FEE,
  Address,
  Contract,
  nativeToScVal,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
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
  regionId?: string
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
  const regionPlanterAddresses = getRegionPlanterAddresses(normalizedRegionId);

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

/** Basis-point denominator used by the carbon-marketplace contract. */
const BPS_DENOMINATOR = 10_000;

export interface MarketplacePurchaseParams {
  /** On-chain listing id in the carbon-marketplace contract. */
  listingId: number | bigint;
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
export function calculateMarketplaceFeeSplit(totalPrice: number): {
  gross: number;
  protocolFee: number;
  sellerProceeds: number;
} {
  if (!Number.isFinite(totalPrice) || totalPrice <= 0) {
    throw new Error('Total price must be greater than zero');
  }
  // Work in stroops (7 decimal places) to avoid floating point drift.
  const grossStroops = Math.round(totalPrice * 1e7);
  const feeStroops = Math.floor((grossStroops * MARKETPLACE_PROTOCOL_FEE_BPS) / BPS_DENOMINATOR);
  const sellerStroops = grossStroops - feeStroops;
  return {
    gross: grossStroops / 1e7,
    protocolFee: feeStroops / 1e7,
    sellerProceeds: sellerStroops / 1e7,
  };
}

/**
 * Builds a marketplace purchase transaction that invokes the
 * `carbon-marketplace` contract's `buy` operation.
 *
 * The contract performs the settlement atomically:
 *  - 1% protocol fee is routed on-chain to the treasury contract
 *  - net proceeds are transferred to the listing seller
 *  - the buyer's credit balance / inventory is updated
 *
 * The returned XDR is unsigned and must be signed by the connected wallet
 * before being submitted via `submitTransaction`.
 */
export async function buildMarketplacePurchaseTransaction(
  params: MarketplacePurchaseParams
): Promise<MarketplacePurchaseResult> {
  const { listingId, quantity, totalPrice, buyerPublicKey, network, idempotencyKey } = params;

  if (quantity <= 0 || !Number.isInteger(quantity)) {
    throw new Error('Purchase quantity must be a positive integer');
  }
  if (totalPrice <= 0) {
    throw new Error('Total price must be greater than zero');
  }
  if (!idempotencyKey) {
    throw new Error('An idempotency key is required for marketplace purchases');
  }

  const marketplaceContractId = networkConfig.addresses.carbonMarketplace;
  if (!marketplaceContractId) {
    throw new Error('Carbon marketplace contract address is not configured');
  }

  const { gross, protocolFee, sellerProceeds } = calculateMarketplaceFeeSplit(totalPrice);

  const networkPassphrase = getNetworkPassphrase(network);
  const server = new Horizon.Server(networkConfig.horizonUrl);
  const sourceAccount = await server.loadAccount(buyerPublicKey);

  const contract = new Contract(marketplaceContractId);
  const buyOperation = contract.call(
    'buy',
    Address.fromString(buyerPublicKey).toScVal(),
    nativeToScVal(BigInt(listingId), { type: 'u64' }),
    nativeToScVal(BigInt(quantity), { type: 'u64' }),
    nativeToScVal(BigInt(Math.round(gross * 1e7)), { type: 'i128' })
  );

  const transaction = new TransactionBuilder(sourceAccount, {
    fee: BASE_FEE,
    networkPassphrase,
  })
    .addOperation(buyOperation)
    .addMemo(Memo.text(`mkt:${idempotencyKey}`.slice(0, 28)))
    .setTimeout(300)
    .build();

  console.info('[stellar] Built marketplace purchase transaction', {
    listingId: String(listingId),
    quantity,
    buyerPublicKey,
    protocolFee: protocolFee.toFixed(7),
    sellerProceeds: sellerProceeds.toFixed(7),
  });

  return {
    transactionXdr: transaction.toXDR(),
    networkPassphrase,
    grossAmount: gross.toFixed(7),
    protocolFeeAmount: protocolFee.toFixed(7),
    sellerProceedsAmount: sellerProceeds.toFixed(7),
  };
}

export interface TransactionConfirmation {
  hash: string;
  status: 'confirmed' | 'failed' | 'pending';
  ledger?: number;
  resultXdr?: string;
}

/**
 * Polls Horizon until a submitted transaction is confirmed, failed, or the
 * timeout elapses. Returns the final confirmation state.
 */
export async function waitForTransactionConfirmation(
  transactionHash: string,
  options: { timeoutMs?: number; pollIntervalMs?: number } = {}
): Promise<TransactionConfirmation> {
  const { timeoutMs = 60_000, pollIntervalMs = 2_000 } = options;
  const horizonUrl = networkConfig.horizonUrl;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const response = await fetch(`${horizonUrl}/transactions/${transactionHash}`);

    if (response.ok) {
      const tx = (await response.json()) as {
        hash: string;
        successful: boolean;
        ledger?: number;
        result_xdr?: string;
      };
      return {
        hash: tx.hash,
        status: tx.successful ? 'confirmed' : 'failed',
        ledger: tx.ledger,
        resultXdr: tx.result_xdr,
      };
    }

    if (response.status !== 404) {
      throw new Error(`Failed to poll transaction ${transactionHash}: ${response.status}`);
    }

    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  return { hash: transactionHash, status: 'pending' };
}

/**
 * Reads the buyer's on-chain credit inventory from the carbon-marketplace
 * contract after a purchase so the UI can display updated holdings.
 */
export async function fetchMarketplaceInventory(
  accountPublicKey: string,
  network: NetworkType
): Promise<number> {
  const marketplaceContractId = networkConfig.addresses.carbonMarketplace;
  if (!marketplaceContractId) {
    throw new Error('Carbon marketplace contract address is not configured');
  }

  const server = new Horizon.Server(networkConfig.horizonUrl);
  const contract = new Contract(marketplaceContractId);
  const call = contract.call(
    'balance',
    Address.fromString(accountPublicKey).toScVal()
  );

  const simulated = await server.simulateTransaction(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    call as any
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sim = simulated as any;
  if (sim?.error) {
    throw new Error(`Failed to read marketplace inventory: ${String(sim.error)}`);
  }

  const retval: xdr.ScVal | undefined = sim?.result?.retval;
  if (!retval) return 0;

  const native = scValToNative(retval);
  return typeof native === 'bigint' ? Number(native) : Number(native ?? 0);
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
