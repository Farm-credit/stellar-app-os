import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';

const mocks = vi.hoisted(() => ({
  readBonusPoolBalance: vi.fn(),
  readFarmerBonusPoolSnapshot: vi.fn(),
  submitBonusPoolClaim: vi.fn(),
}));

vi.mock('@/lib/stellar/bonus-pool-client', () => ({
  readBonusPoolBalance: mocks.readBonusPoolBalance,
  readFarmerBonusPoolBalance: vi.fn(),
  readFarmerBonusPoolSnapshot: mocks.readFarmerBonusPoolSnapshot,
  submitBonusPoolClaim: mocks.submitBonusPoolClaim,
}));

import {
  claimStreakBonus,
  getStreakBonusSummary,
  resetInMemoryStreakBonusStore,
  setInMemoryVerifiedMonths,
} from '../streak-bonus';

const NOW = new Date('2026-12-17T10:00:00.000Z');

function monthsBack(count: number, now = NOW): string[] {
  const result: string[] = [];
  for (let i = count; i >= 1; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    result.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return result;
}

describe('streak bonus contract integration', () => {
  beforeEach(() => {
    delete process.env.DATABASE_URL;
    resetInMemoryStreakBonusStore(false);
    vi.clearAllMocks();
    mocks.readBonusPoolBalance.mockResolvedValue(null);
    mocks.readFarmerBonusPoolSnapshot.mockResolvedValue(null);
    mocks.submitBonusPoolClaim.mockResolvedValue(null);
  });

  it('falls back to the farmer-bonus-pool quarter balance when bonus-pool read is unavailable', async () => {
    const address = Keypair.random().publicKey();
    setInMemoryVerifiedMonths(address, monthsBack(5));
    mocks.readFarmerBonusPoolSnapshot.mockResolvedValue({
      currentQuarter: 3,
      quarterPoolXlm: 420.5,
      farmerPayoutXlm: 0,
      farmerDistributed: false,
      hasPerformance: true,
    });

    const summary = await getStreakBonusSummary(address, NOW);

    expect(summary.claimable.poolBalanceXlm).toBe(420.5);
    expect(summary.claimable.farmerPoolBalanceXlm).toBe(420.5);
    expect(summary.claimable.farmerQuarter).toBe(3);
    expect(summary.farmerBonusPool?.quarterPoolXlm).toBe(420.5);
  });

  it('submits bonus-pool::claim on-chain and immediately reflects the claimed epoch', async () => {
    const address = Keypair.random().publicKey();
    setInMemoryVerifiedMonths(address, monthsBack(6));
    const txHash = 'f'.repeat(64);
    mocks.submitBonusPoolClaim.mockResolvedValue({
      transactionHash: txHash,
      contractId: 'CBONUSPOOL',
      method: 'claim',
    });

    const { summary, claim } = await claimStreakBonus(address, NOW);

    expect(mocks.submitBonusPoolClaim).toHaveBeenCalledWith(address, 20264);
    expect(claim.contractId).toBe('CBONUSPOOL');
    expect(claim.contractMethod).toBe('claim');
    expect(claim.settlementMode).toBe('onchain');
    expect(claim.txHash).toBe(txHash);
    expect(summary.canClaim).toBe(false);
    expect(summary.claimable.alreadyClaimed).toBe(true);
    expect(summary.claimable.amountXlm).toBe(0);
    expect(summary.claimable.claimTxHash).toBe(txHash);
  });

  it('does not invoke the contract for an ineligible streak', async () => {
    const address = Keypair.random().publicKey();
    setInMemoryVerifiedMonths(address, monthsBack(1));

    await expect(claimStreakBonus(address, NOW)).rejects.toMatchObject({
      code: 'STREAK_TOO_SHORT',
      status: 409,
    });
    expect(mocks.submitBonusPoolClaim).not.toHaveBeenCalled();
  });
});
