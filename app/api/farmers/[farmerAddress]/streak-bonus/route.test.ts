import { beforeEach, describe, expect, it } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';
import { GET } from './route';
import { POST as claimPOST } from './claim/route';
import {
  resetInMemoryStreakBonusStore,
  setInMemoryVerifiedMonths,
} from '@/lib/rewards/streak-bonus';

const seededAddress = 'GA7GX3BXQ3KSOBAMZ5CQ7J7Q6JYJ7G7Y6X5Y5V5W5U5T5S5R5Q5P5O5N';

function params(farmerAddress: string) {
  return { params: Promise.resolve({ farmerAddress }) };
}

describe('/api/farmers/[farmerAddress]/streak-bonus', () => {
  beforeEach(() => {
    delete process.env.DATABASE_URL;
    delete process.env.BONUS_POOL_CONTRACT_ID;
    delete process.env.SOROBAN_RPC_URL;
    resetInMemoryStreakBonusStore(true);
  });

  it('returns active streak, next tier and claimable balance', async () => {
    const res = await GET(
      new Request(`http://localhost/api/farmers/${seededAddress}/streak-bonus`),
      params(seededAddress)
    );
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.summary.activeStreak).toBe(5);
    expect(data.summary.nextBonusTier.months).toBe(6);
    expect(data.summary.claimable.amountXlm).toBe(5);
    expect(data.summary.claimable.poolBalanceXlm).toBeGreaterThan(0);
    expect(data.summary.canClaim).toBe(true);
  });

  it('claims in one request and updates the balance immediately', async () => {
    const res = await claimPOST(
      new Request(`http://localhost/api/farmers/${seededAddress}/streak-bonus/claim`, {
        method: 'POST',
      }),
      params(seededAddress)
    );
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.claim.rewardXlm).toBe(5);
    expect(data.claim.rewardCarbon).toBe(10);
    expect(data.claim.txHash).toMatch(/^[0-9a-f]{64}$/);
    expect(data.summary.claimable.alreadyClaimed).toBe(true);
    expect(data.summary.claimable.amountXlm).toBe(0);
    expect(data.summary.canClaim).toBe(false);

    const second = await claimPOST(
      new Request(`http://localhost/api/farmers/${seededAddress}/streak-bonus/claim`, {
        method: 'POST',
      }),
      params(seededAddress)
    );
    const secondData = await second.json();
    expect(second.status).toBe(409);
    expect(secondData.code).toBe('ALREADY_CLAIMED');
  });

  it('returns disabled/status data for ineligible farmers and rejects their claims', async () => {
    const address = Keypair.random().publicKey();
    setInMemoryVerifiedMonths(address, []);

    const getRes = await GET(
      new Request(`http://localhost/api/farmers/${address}/streak-bonus`),
      params(address)
    );
    const getData = await getRes.json();
    expect(getRes.status).toBe(200);
    expect(getData.summary.canClaim).toBe(false);
    expect(getData.summary.claimable.reasonCode).toBe('NO_VERIFIED_CHECKINS');
    expect(getData.summary.claimable.reason).toBeTruthy();

    const claimRes = await claimPOST(
      new Request(`http://localhost/api/farmers/${address}/streak-bonus/claim`, {
        method: 'POST',
      }),
      params(address)
    );
    const claimData = await claimRes.json();
    expect(claimRes.status).toBe(409);
    expect(claimData.success).toBe(false);
    expect(claimData.code).toBe('NO_VERIFIED_CHECKINS');
  });

  it('rejects invalid farmer addresses with 400', async () => {
    const res = await GET(
      new Request('http://localhost/api/farmers/not-an-address/streak-bonus'),
      params('not-an-address')
    );
    expect(res.status).toBe(400);

    const claim = await claimPOST(
      new Request('http://localhost/api/farmers/not-an-address/streak-bonus/claim', {
        method: 'POST',
      }),
      params('not-an-address')
    );
    expect(claim.status).toBe(400);
  });
});
