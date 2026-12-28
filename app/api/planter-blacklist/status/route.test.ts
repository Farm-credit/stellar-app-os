import { beforeEach, describe, expect, it } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';
import { GET } from './route';
import { resetInMemoryBlacklistStore } from '@/lib/planter-blacklist/store';

const DEMO_ADDRESS = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

describe('GET /api/planter-blacklist/status', () => {
  beforeEach(() => {
    delete process.env.DATABASE_URL;
    delete process.env.PLANTER_BLACKLIST_CONTRACT_ID;
    delete process.env.SOROBAN_RPC_URL;
    resetInMemoryBlacklistStore(true);
  });

  it('returns a detailed status for a flagged address', async () => {
    const res = await GET(
      new Request(`http://localhost/api/planter-blacklist/status?address=${DEMO_ADDRESS}`)
    );
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.blacklisted).toBe(true);
    expect(data.reasonCode).toBe('FRAUD_OR_FALSE_CERTIFICATE');
    expect(data.reasonLabel).toBeTruthy();
    expect(data.flag.id).toBe('blflag_seed_demo');
    expect(data.canAppeal).toBe(true);
  });

  it('returns blacklisted=false for a clean address', async () => {
    const clean = Keypair.random().publicKey();
    const res = await GET(
      new Request(`http://localhost/api/planter-blacklist/status?address=${clean}`)
    );
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.blacklisted).toBe(false);
    expect(data.canAppeal).toBe(false);
  });

  it('validates missing or invalid addresses', async () => {
    const missing = await GET(new Request('http://localhost/api/planter-blacklist/status'));
    expect(missing.status).toBe(400);
    const invalid = await GET(
      new Request('http://localhost/api/planter-blacklist/status?address=not-a-key')
    );
    expect(invalid.status).toBe(400);
  });
});
