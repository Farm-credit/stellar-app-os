import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Account,
  FeeBumpTransaction,
  Keypair,
  Networks,
  TransactionBuilder,
} from '@stellar/stellar-sdk';

const mockLoadAccount = vi.fn();

vi.mock('@stellar/stellar-sdk', async () => {
  const actual = await vi.importActual<typeof import('@stellar/stellar-sdk')>(
    '@stellar/stellar-sdk'
  );
  return {
    ...actual,
    Horizon: {
      ...actual.Horizon,
      Server: vi.fn().mockImplementation(() => ({
        loadAccount: mockLoadAccount,
      })),
    },
  };
});

import {
  BatchValidationError,
  buildBatchedCarbonCreditPurchase,
  calculateBatchGasSavings,
  getBatchExecutionMetrics,
  resolveHorizonUrl,
  type BatchPurchaseItem,
} from '../transactionBatcher';

function makeItem(index: number, overrides: Partial<BatchPurchaseItem> = {}): BatchPurchaseItem {
  return {
    purchaseId: `purchase_${index}`,
    buyerPublicKey: Keypair.random().publicKey(),
    sellerPublicKey: Keypair.random().publicKey(),
    projectId: `proj-${index}`,
    amount: 10,
    priceUsdc: 25,
    ...overrides,
  };
}

describe('transactionBatcher (#1266)', () => {
  beforeEach(() => {
    mockLoadAccount.mockReset();
  });

  describe('calculateBatchGasSavings', () => {
    it('returns zeros for non-positive counts', () => {
      expect(calculateBatchGasSavings(0)).toEqual({
        individualTransactionsFeeStroops: 0,
        batchedTransactionFeeStroops: 0,
        feesSavedStroops: 0,
        savingsPercentage: 0,
        estimatedUsdSaved: 0,
        transactionCount: 0,
      });
      expect(calculateBatchGasSavings(-3).transactionCount).toBe(0);
    });

    it('reports 0% savings for a single unbatched purchase', () => {
      const result = calculateBatchGasSavings(1);
      expect(result.individualTransactionsFeeStroops).toBe(3_700);
      expect(result.batchedTransactionFeeStroops).toBe(3_700);
      expect(result.feesSavedStroops).toBe(0);
      expect(result.savingsPercentage).toBe(0);
    });

    it('achieves ~80%+ fee savings as batch size grows', () => {
      const five = calculateBatchGasSavings(5);
      expect(five.savingsPercentage).toBeGreaterThanOrEqual(75);

      const ten = calculateBatchGasSavings(10);
      expect(ten.individualTransactionsFeeStroops).toBe(37_000);
      expect(ten.batchedTransactionFeeStroops).toBe(4_600);
      expect(ten.feesSavedStroops).toBe(32_400);
      expect(ten.savingsPercentage).toBeCloseTo(87.6, 1);
      expect(ten.transactionCount).toBe(10);

      const fifty = calculateBatchGasSavings(50);
      expect(fifty.savingsPercentage).toBeGreaterThanOrEqual(90);
    });
  });

  describe('resolveHorizonUrl', () => {
    it('returns matching default Horizon URLs for testnet and mainnet', () => {
      expect(resolveHorizonUrl('mainnet')).toContain('horizon');
      expect(resolveHorizonUrl('testnet')).toContain('horizon');
      expect(resolveHorizonUrl('mainnet')).not.toBe(resolveHorizonUrl('testnet'));
    });
  });

  describe('getBatchExecutionMetrics', () => {
    it('reports 0% average savings before any batches have run', () => {
      const metrics = getBatchExecutionMetrics();
      if (metrics.totalBatchesProcessed === 0) {
        expect(metrics.averageSavingsPercent).toBe(0);
        expect(metrics.targetSavingsAchieved).toBe(false);
      }
    });
  });

  describe('buildBatchedCarbonCreditPurchase', () => {
    it('builds a valid multi-operation Stellar transaction XDR', async () => {
      const sponsor = Keypair.random().publicKey();
      const issuer = Keypair.random().publicKey();
      mockLoadAccount.mockResolvedValue(new Account(sponsor, '100'));

      const items = Array.from({ length: 6 }, (_, i) =>
        makeItem(i + 1, { assetCode: 'USDC', issuer })
      );

      const result = await buildBatchedCarbonCreditPurchase(items, sponsor, 'testnet');

      expect(mockLoadAccount).toHaveBeenCalledWith(sponsor);
      expect(result.networkPassphrase).toBe(Networks.TESTNET);
      expect(result.operationsCount).toBe(6);
      expect(result.manifest.itemCount).toBe(6);
      expect(result.manifest.totalTons).toBe(60);
      expect(result.manifest.totalUsdc).toBe(150);
      expect(result.feeComparison.savingsPercentage).toBeGreaterThanOrEqual(80);

      const parsedTx = TransactionBuilder.fromXDR(result.transactionXdr, Networks.TESTNET);
      expect(parsedTx).not.toBeInstanceOf(FeeBumpTransaction);
      if (parsedTx instanceof FeeBumpTransaction) {
        throw new Error('Expected a standard Stellar Transaction');
      }
      expect(parsedTx.operations).toHaveLength(6);
      expect(parsedTx.memo.type).toBe('text');
      expect(String(parsedTx.memo.value).length).toBeLessThanOrEqual(28);
    });

    it('rejects invalid inputs with BatchValidationError', async () => {
      await expect(buildBatchedCarbonCreditPurchase([])).rejects.toBeInstanceOf(
        BatchValidationError
      );

      const tooMany = Array.from({ length: 101 }, (_, i) => makeItem(i));
      await expect(buildBatchedCarbonCreditPurchase(tooMany)).rejects.toBeInstanceOf(
        BatchValidationError
      );

      await expect(
        buildBatchedCarbonCreditPurchase([makeItem(1, { buyerPublicKey: 'INVALID' })])
      ).rejects.toBeInstanceOf(BatchValidationError);

      await expect(
        buildBatchedCarbonCreditPurchase([makeItem(1, { amount: 0 })])
      ).rejects.toBeInstanceOf(BatchValidationError);

      await expect(
        buildBatchedCarbonCreditPurchase([makeItem(1, { priceUsdc: -5 })])
      ).rejects.toBeInstanceOf(BatchValidationError);

      await expect(
        buildBatchedCarbonCreditPurchase([makeItem(1, { assetCode: 'USDC' })])
      ).rejects.toBeInstanceOf(BatchValidationError);

      await expect(
        buildBatchedCarbonCreditPurchase([
          makeItem(1, { purchaseId: 'dup_1' }),
          makeItem(2, { purchaseId: 'dup_1' }),
        ])
      ).rejects.toBeInstanceOf(BatchValidationError);

      expect(mockLoadAccount).not.toHaveBeenCalled();
    });
  });
});
