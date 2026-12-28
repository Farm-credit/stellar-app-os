import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';

const mocks = vi.hoisted(() => ({ query: vi.fn(), limit: vi.fn() }));
vi.mock('@/lib/db/client', () => ({ getPool: () => ({ query: mocks.query }) }));
vi.mock('@/lib/rate-limit', () => ({
  MemoryRateLimiter: class {
    limit(...args: unknown[]) { return mocks.limit(...args); }
  },
}));

import { POST } from './route';

function request(body: unknown, ip = '198.51.100.10') {
  return new Request('http://localhost/api/planters/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

function validPayload() {
  return {
    walletPublicKey: Keypair.random().publicKey(),
    displayName: 'Amina Farmer',
    bio: 'Community tree planter',
    profilePhotoIpfsCid: '',
    countryCode: 'NG',
    regions: ['west-africa'],
    termsAccepted: true,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.limit.mockResolvedValue({ success: true, limit: 5, remaining: 4, reset: Date.now() + 900000 });
  mocks.query.mockResolvedValue({ rows: [{ id: 42, kyc_status: 'pending' }] });
});

describe('POST /api/planters/register', () => {
  it('persists a validated planter and returns the database id', async () => {
    const payload = validPayload();
    const response = await POST(request(payload));
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ planterId: '42', status: 'pending' });
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO planters'),
      [payload.walletPublicKey, payload.displayName, 'NG', 'west-africa', payload.bio, null]
    );
  });

  it('returns 409 when the Stellar address already exists', async () => {
    mocks.query.mockRejectedValueOnce(Object.assign(new Error('duplicate'), { code: '23505' }));
    const response = await POST(request(validPayload()));
    expect(response.status).toBe(409);
  });

  it('rejects an invalid country code before touching the database', async () => {
    const payload = { ...validPayload(), countryCode: 'Nigeria' };
    const response = await POST(request(payload));
    expect(response.status).toBe(422);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('rate limits registration attempts by client IP', async () => {
    mocks.limit.mockResolvedValueOnce({
      success: false, limit: 5, remaining: 0, reset: Date.now() + 60000, retryAfter: 60,
    });
    const response = await POST(request(validPayload()));
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('60');
    expect(mocks.query).not.toHaveBeenCalled();
  });
});
