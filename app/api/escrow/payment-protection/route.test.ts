import { beforeEach, describe, expect, it } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';
import { POST } from './route';
import { resetInMemoryBlacklistStore } from '@/lib/planter-blacklist/store';

const DEMO_ADDRESS = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

function request(body: unknown): Request {
  return new Request('http://localhost/api/escrow/payment-protection', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/escrow/payment-protection blacklist guard', () => {
  beforeEach(() => {
    delete process.env.DATABASE_URL;
    delete process.env.PLANTER_BLACKLIST_CONTRACT_ID;
    delete process.env.SOROBAN_RPC_URL;
    resetInMemoryBlacklistStore(true);
  });

  it('blocks new escrow disbursements to a blacklisted recipient', async () => {
    const res = await POST(
      request({
        verificationStatus: 'retired',
        verificationPeriodEndsAt: '2026-01-01T00:00:00.000Z',
        recipientAddress: DEMO_ADDRESS,
      })
    );
    const data = await res.json();
    expect(res.status).toBe(403);
    expect(data.code).toBe('PLANTER_BLACKLISTED');
    expect(data.reasonCode).toBe('FRAUD_OR_FALSE_CERTIFICATE');
    expect(data.blacklisted).toBe(true);
  });

  it('allows payment protection evaluation for clean recipients', async () => {
    const clean = Keypair.random().publicKey();
    const res = await POST(
      request({
        verificationStatus: 'retired',
        verificationPeriodEndsAt: '2026-01-01T00:00:00.000Z',
        recipientAddress: clean,
      })
    );
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.eligible).toBe(true);
    expect(data.status).toBe('released');
  });

  it('still supports requests without a recipient address', async () => {
    const res = await POST(
      request({
        verificationStatus: 'pending',
        verificationPeriodEndsAt: '2026-01-01T00:00:00.000Z',
      })
    );
    expect(res.status).toBe(200);
  });
});
