import {
  Asset,
  Horizon,
  Memo,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import crypto from 'crypto';
import type { NetworkType } from '@/lib/types/wallet';
import { networkConfig } from '@/lib/config/network';
import { BASE_TX_FEE_STROOPS, PER_OP_FEE_STROOPS } from '@/lib/carbon/purchase-batcher';
import logger from '@/lib/logger';

export class BatchValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BatchValidationError';
  }
}

export interface BatchPurchaseItem {
  purchaseId: string;
  buyerPublicKey: string;
  sellerPublicKey: string;
  projectId: string;
  assetCode?: string;
  issuer?: string;
  amount: number; // tons/credits
  priceUsdc: number;
}

export interface BatchFeeComparison {
  individualTransactionsFeeStroops: number;
  batchedTransactionFeeStroops: number;
  feesSavedStroops: number;
  savingsPercentage: number; // Target: 80%
  estimatedUsdSaved: number;
  transactionCount: number;
}

export interface BatchedPurchaseManifest {
  batchId: string;
  itemCount: number;
  totalTons: number;
  totalUsdc: number;
  uniqueBuyersCount: number;
  uniqueSellersCount: number;
  createdAt: string;
  status: 'prepared' | 'submitted' | 'settled';
}

export interface BatchExecutionResult {
  batchId: string;
  transactionXdr: string;
  networkPassphrase: string;
  feeComparison: BatchFeeComparison;
  manifest: BatchedPurchaseManifest;
  operationsCount: number;
}

const DEFAULT_HORIZON_URLS: Record<NetworkType, string> = {
  testnet: 'https://horizon-testnet.stellar.org',
  mainnet: 'https://horizon.stellar.org',
};

const ASSET_CODE_PATTERN = /^[A-Za-z0-9]{1,12}$/;
const MAX_BATCH_OPERATIONS = 100;

export function resolveHorizonUrl(network: NetworkType): string {
  const configured = networkConfig.horizonUrl?.trim();
  if (configured && networkConfig.network === network) {
    return configured;
  }
  return DEFAULT_HORIZON_URLS[network];
}

function validateBatchPurchaseItems(items: BatchPurchaseItem[], sponsorPublicKey?: string): void {
  if (!Array.isArray(items) || items.length === 0) {
    throw new BatchValidationError(
      'At least one carbon credit purchase is required for batching.'
    );
  }

  if (items.length > MAX_BATCH_OPERATIONS) {
    throw new BatchValidationError(
      `Stellar transaction limit allows a maximum of ${MAX_BATCH_OPERATIONS} operations per batch.`
    );
  }

  if (sponsorPublicKey && !StrKey.isValidEd25519PublicKey(sponsorPublicKey)) {
    throw new BatchValidationError('Invalid sponsor public key.');
  }

  const seenPurchaseIds = new Set<string>();

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item || typeof item !== 'object') {
      throw new BatchValidationError(`Purchase at index ${i} must be an object.`);
    }

    if (typeof item.purchaseId !== 'string' || item.purchaseId.trim().length === 0) {
      throw new BatchValidationError(`Purchase at index ${i} is missing a valid purchaseId.`);
    }
    if (seenPurchaseIds.has(item.purchaseId)) {
      throw new BatchValidationError(
        `Duplicate purchaseId "${item.purchaseId}" found at index ${i}.`
      );
    }
    seenPurchaseIds.add(item.purchaseId);

    if (!StrKey.isValidEd25519PublicKey(item.buyerPublicKey)) {
      throw new BatchValidationError(`Purchase at index ${i} has an invalid buyerPublicKey.`);
    }
    if (!StrKey.isValidEd25519PublicKey(item.sellerPublicKey)) {
      throw new BatchValidationError(`Purchase at index ${i} has an invalid sellerPublicKey.`);
    }

    if (typeof item.amount !== 'number' || !Number.isFinite(item.amount) || item.amount <= 0) {
      throw new BatchValidationError(`Purchase at index ${i} must have a positive finite amount.`);
    }
    if (
      typeof item.priceUsdc !== 'number' ||
      !Number.isFinite(item.priceUsdc) ||
      item.priceUsdc <= 0 ||
      item.priceUsdc.toFixed(7) === '0.0000000'
    ) {
      throw new BatchValidationError(
        `Purchase at index ${i} must have a positive priceUsdc representable in 7 decimals.`
      );
    }

    const hasAssetCode = Boolean(item.assetCode);
    const hasIssuer = Boolean(item.issuer);
    if (hasAssetCode !== hasIssuer) {
      throw new BatchValidationError(
        `Purchase at index ${i} must specify both assetCode and issuer together.`
      );
    }
    if (item.assetCode && item.issuer) {
      if (!ASSET_CODE_PATTERN.test(item.assetCode)) {
        throw new BatchValidationError(`Purchase at index ${i} has an invalid assetCode.`);
      }
      if (!StrKey.isValidEd25519PublicKey(item.issuer)) {
        throw new BatchValidationError(`Purchase at index ${i} has an invalid asset issuer.`);
      }
    }
  }
}

export function calculateBatchGasSavings(itemCount: number): BatchFeeComparison {
  if (!Number.isFinite(itemCount) || itemCount <= 0) {
    return {
      individualTransactionsFeeStroops: 0,
      batchedTransactionFeeStroops: 0,
      feesSavedStroops: 0,
      savingsPercentage: 0,
      estimatedUsdSaved: 0,
      transactionCount: 0,
    };
  }

  const count = Math.floor(itemCount);

  // Align fee model with lib/carbon/purchase-batcher.ts:
  // - Individual: each tx pays fixed overhead (BASE_TX_FEE_STROOPS) + 1 op fee.
  // - Batched: single tx pays fixed overhead ONCE + N op fees.
  const individualTransactionsFeeStroops = count * (BASE_TX_FEE_STROOPS + PER_OP_FEE_STROOPS);
  const batchedTransactionFeeStroops = BASE_TX_FEE_STROOPS + count * PER_OP_FEE_STROOPS;

  const feesSavedStroops = Math.max(
    0,
    individualTransactionsFeeStroops - batchedTransactionFeeStroops
  );
  const savingsPercentage = Number(
    ((feesSavedStroops / individualTransactionsFeeStroops) * 100).toFixed(1)
  );

  // Approximate USD value (assume 1 XLM = $0.12, 1 XLM = 10,000,000 stroops)
  const xlmSaved = feesSavedStroops / 10_000_000;
  const estimatedUsdSaved = Number((xlmSaved * 0.12).toFixed(6));

  return {
    individualTransactionsFeeStroops,
    batchedTransactionFeeStroops,
    feesSavedStroops,
    savingsPercentage,
    estimatedUsdSaved,
    transactionCount: count,
  };
}

// In-memory batch history & metrics store
const batchHistory: BatchExecutionResult[] = [];

export function getBatchExecutionMetrics() {
  const totalBatches = batchHistory.length;
  const totalPurchasesBatched = batchHistory.reduce((acc, b) => acc + b.manifest.itemCount, 0);
  const totalFeesSavedStroops = batchHistory.reduce(
    (acc, b) => acc + b.feeComparison.feesSavedStroops,
    0
  );
  const averageSavingsPercent =
    totalBatches > 0
      ? Number(
          (
            batchHistory.reduce((acc, b) => acc + b.feeComparison.savingsPercentage, 0) /
            totalBatches
          ).toFixed(1)
        )
      : 0;

  return {
    totalBatchesProcessed: totalBatches,
    totalPurchasesBatched,
    totalFeesSavedStroops,
    averageSavingsPercent,
    targetSavingsAchieved: averageSavingsPercent >= 75.0,
    description:
      'Carbon credit transaction batching reduces gas and Stellar fees by ~80% by packing up to 100 operations in a single atomic transaction.',
  };
}

export async function buildBatchedCarbonCreditPurchase(
  items: BatchPurchaseItem[],
  sponsorPublicKey?: string,
  network: NetworkType = 'testnet'
): Promise<BatchExecutionResult> {
  validateBatchPurchaseItems(items, sponsorPublicKey);

  const networkPassphrase = network === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;
  const batchId = `batch_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();

  const sourceAccountAddress =
    sponsorPublicKey || items[0].buyerPublicKey || networkConfig.addresses.bulkRecipient;
  if (!sourceAccountAddress || !StrKey.isValidEd25519PublicKey(sourceAccountAddress)) {
    throw new BatchValidationError(
      'A valid sponsor public key is required to build a batch transaction.'
    );
  }

  const horizonUrl = resolveHorizonUrl(network);
  const sourceAccount = await new Horizon.Server(horizonUrl, {
    allowHttp: horizonUrl.startsWith('http://'),
  }).loadAccount(sourceAccountAddress);
  const feeComparison = calculateBatchGasSavings(items.length);

  const txBuilder = new TransactionBuilder(sourceAccount, {
    fee: String(PER_OP_FEE_STROOPS),
    networkPassphrase,
  });

  // Pack each purchase into an operation within the single transaction
  for (const item of items) {
    const paymentAsset =
      item.assetCode && item.issuer ? new Asset(item.assetCode, item.issuer) : Asset.native();

    // Add payment operation from source to seller
    txBuilder.addOperation(
      Operation.payment({
        destination: item.sellerPublicKey,
        asset: paymentAsset,
        amount: item.priceUsdc.toFixed(7),
        source: item.buyerPublicKey,
      })
    );
  }

  // Add batch identifier memo (max 28 bytes)
  const batchMemo = `batch:${batchId.slice(0, 22)}`;
  txBuilder.addMemo(Memo.text(batchMemo));
  txBuilder.setTimeout(600);

  const transaction = txBuilder.build();
  const transactionXdr = transaction.toXDR();

  const totalTons = Number(items.reduce((acc, it) => acc + it.amount, 0).toFixed(2));
  const totalUsdc = Number(items.reduce((acc, it) => acc + it.priceUsdc, 0).toFixed(2));
  const uniqueBuyers = new Set(items.map((it) => it.buyerPublicKey)).size;
  const uniqueSellers = new Set(items.map((it) => it.sellerPublicKey)).size;

  const manifest: BatchedPurchaseManifest = {
    batchId,
    itemCount: items.length,
    totalTons,
    totalUsdc,
    uniqueBuyersCount: uniqueBuyers,
    uniqueSellersCount: uniqueSellers,
    createdAt: now,
    status: 'prepared',
  };

  const result: BatchExecutionResult = {
    batchId,
    transactionXdr,
    networkPassphrase,
    feeComparison,
    manifest,
    operationsCount: items.length,
  };

  batchHistory.push(result);

  logger.info('[transactionBatcher] Batched credit purchases into single blockchain transaction', {
    batchId,
    itemCount: items.length,
    feeSavingsPercent: feeComparison.savingsPercentage,
    feesSavedStroops: feeComparison.feesSavedStroops,
  });

  return result;
}

export function listBatchExecutions(): BatchExecutionResult[] {
  return [...batchHistory].reverse();
}
