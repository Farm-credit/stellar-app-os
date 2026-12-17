import { beforeEach, describe, expect, it } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';
import {
  STREAK_BONUS_TIERS,
  claimStreakBonus,
  computeCheckInStreak,
  currentEpoch,
  getClaimButtonState,
  getCurrentBonusTier,
  getNextBonusTier,
  getStreakBonusSummary,
  resetInMemoryStreakBonusStore,
  setInMemoryVerifiedMonths,
  StreakBonusError,
} from '../streak-bonus';

const NOW = new Date('2026-12-17T10:00:00.000Z');
const DEMO_ADDRESS = 'GA7GX3BXQ3KSOBAMZ5CQ7J7Q6JYJ7G7Y6X5Y5V5W5U5T5S5R5Q5P5O5N';

function monthsBack(count: number, now = NOW): string[] {
  const result: string[] = [];
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  for (let i = count; i >= 1; i--) {
    const d = new Date(Date.UTC(year, month - i, 1));
    result.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return result;
}

describe('streak computation', () => {
  it('counts consecutive verified months ending in the previous or current month', () => {
    const months = monthsBack(5);
    const result = computeCheckInStreak(months, NOW);
    expect(result.activeStreak).toBe(5);
    expect(result.longestStreak).toBe(5);
  });

  it('breaks the active streak when the latest check-in is stale', () => {
    const months = ['2026-01', '2026-02', '2026-03', '2026-04'];
    const result = computeCheckInStreak(months, NOW);
    expect(result.activeStreak).toBe(0);
    expect(result.longestStreak).toBe(4);
  });

  it('tracks the longest run separately from the active run', () => {
    const months = [
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
      '2026-09',
      '2026-10',
      '2026-11',
    ];
    const result = computeCheckInStreak(months, NOW);
    expect(result.longestStreak).toBe(4);
    expect(result.activeStreak).toBe(3);
  });

  it('deduplicates and ignores malformed month strings', () => {
    const result = computeCheckInStreak(
      ['2026-11', '2026-11', 'bad', '2026-10'],
      NOW
    );
    expect(result.normalizedMonths).toEqual(['2026-10', '2026-11']);
    expect(result.activeStreak).toBe(2);
  });
});

describe('bonus tiers and epoch', () => {
  it('returns the current and next bonus tiers', () => {
    expect(getCurrentBonusTier(2)).toBeNull();
    expect(getCurrentBonusTier(3)?.months).toBe(3);
    expect(getCurrentBonusTier(5)?.months).toBe(3);
    expect(getCurrentBonusTier(6)?.months).toBe(6);
    expect(getCurrentBonusTier(12)?.months).toBe(12);
    expect(getNextBonusTier(5)?.months).toBe(6);
    expect(getNextBonusTier(12)).toBeNull();
    expect(STREAK_BONUS_TIERS[0].rewardXlm).toBeGreaterThan(0);
  });

  it('computes the quarterly epoch and contract period', () => {
    const epoch = currentEpoch(NOW);
    expect(epoch.id).toBe('2026-Q4');
    expect(epoch.period).toBe(20264);
    expect(epoch.label).toBe('Q4 2026');
  });
});

describe('streak bonus service', () => {
  beforeEach(() => {
    delete process.env.DATABASE_URL;
    delete process.env.BONUS_POOL_CONTRACT_ID;
    delete process.env.SOROBAN_RPC_URL;
    resetInMemoryStreakBonusStore(false);
  });

  it('reports ineligible for addresses with no verified check-ins', async () => {
    const address = Keypair.random().publicKey();
    const summary = await getStreakBonusSummary(address, NOW);
    expect(summary.activeStreak).toBe(0);
    expect(summary.canClaim).toBe(false);
    expect(summary.claimable.reasonCode).toBe('NO_VERIFIED_CHECKINS');
    const state = getClaimButtonState(summary);
    expect(state.disabled).toBe(true);
    expect(state.label).toContain('No verified check-ins');
  });

  it('reports streak too short with remaining months guidance', async () => {
    const address = Keypair.random().publicKey();
    setInMemoryVerifiedMonths(address, monthsBack(2));
    const summary = await getStreakBonusSummary(address, NOW);
    expect(summary.activeStreak).toBe(2);
    expect(summary.canClaim).toBe(false);
    expect(summary.claimable.reasonCode).toBe('STREAK_TOO_SHORT');
    expect(summary.claimable.reason).toContain('1 more consecutive');
    expect(getClaimButtonState(summary).disabled).toBe(true);
  });

  it('computes claimable balance and next tier for eligible streaks', async () => {
    const address = Keypair.random().publicKey();
    setInMemoryVerifiedMonths(address, monthsBack(5));
    const summary = await getStreakBonusSummary(address, NOW);
    expect(summary.activeStreak).toBe(5);
    expect(summary.currentTier?.months).toBe(3);
    expect(summary.nextBonusTier?.months).toBe(6);
    expect(summary.canClaim).toBe(true);
    expect(summary.claimable.amountXlm).toBe(5);
    expect(summary.claimable.amountCarbon).toBe(10);
    expect(summary.claimable.poolBalanceXlm).toBeGreaterThan(0);
    expect(getClaimButtonState(summary)).toMatchObject({
      disabled: false,
      label: 'Claim 5 XLM + 10 CARBON',
    });
  });

  it('claims once per epoch and immediately zeroes the claimable balance', async () => {
    const address = Keypair.random().publicKey();
    setInMemoryVerifiedMonths(address, monthsBack(6));
    const before = await getStreakBonusSummary(address, NOW);
    expect(before.currentTier?.months).toBe(6);
    expect(before.claimable.amountXlm).toBe(15);

    const { summary, claim } = await claimStreakBonus(address, NOW);
    expect(claim.epoch).toBe('2026-Q4');
    expect(claim.period).toBe(20264);
    expect(claim.rewardXlm).toBe(15);
    expect(claim.rewardCarbon).toBe(30);
    expect(claim.txHash).toMatch(/^[0-9a-f]{64}$/);
    expect(claim.settlementMode).toBe('local');

    expect(summary.canClaim).toBe(false);
    expect(summary.claimable.alreadyClaimed).toBe(true);
    expect(summary.claimable.amountXlm).toBe(0);
    expect(summary.claimable.amountCarbon).toBe(0);
    expect(summary.claimable.claimedAmount).toEqual({ xlm: 15, carbon: 30 });
    expect(summary.claimable.reasonCode).toBe('ALREADY_CLAIMED');
    expect(summary.claimable.claimTxHash).toBe(claim.txHash);

    const button = getClaimButtonState(summary);
    expect(button.disabled).toBe(true);
    expect(button.label).toBe('Already claimed for Q4 2026');

    await expect(claimStreakBonus(address, NOW)).rejects.toMatchObject({
      code: 'ALREADY_CLAIMED',
      status: 409,
    });
  });

  it('rejects claims for ineligible streaks', async () => {
    const address = Keypair.random().publicKey();
    setInMemoryVerifiedMonths(address, monthsBack(1));
    await expect(claimStreakBonus(address, NOW)).rejects.toBeInstanceOf(StreakBonusError);
    await expect(claimStreakBonus(address, NOW)).rejects.toMatchObject({
      code: 'STREAK_TOO_SHORT',
      status: 409,
    });
  });

  it('uses the seeded demo farmer when the store is reset with seed data', async () => {
    resetInMemoryStreakBonusStore(true);
    const summary = await getStreakBonusSummary(DEMO_ADDRESS);
    expect(summary.activeStreak).toBeGreaterThanOrEqual(3);
    expect(summary.canClaim).toBe(true);
  });
});
