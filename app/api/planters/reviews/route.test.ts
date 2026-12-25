import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ verify: vi.fn() }));
vi.mock('@/lib/auth/jwt', () => ({ verifyPlanterJwt: mocks.verify }));

import { POST } from './route';

const wallet = 'GBXFXNDLV4LSWA4VB7YIL5GBD7BVNR22SGBTDKMO2SBZZHDXSKZYCP7L';

function request(planterId: string, authorization?: string) {
  return new Request('http://localhost/api/planters/reviews', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(authorization ? { authorization } : {}),
    },
    body: JSON.stringify({
      planterId, rating: 5, quality: 4, responsiveness: 5, treeHealth: 4, comment: 'Great work',
    }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verify.mockResolvedValue({ sub: wallet, role: 'planter', type: 'access' });
});

describe('POST /api/planters/reviews', () => {
  it('rejects submissions without a verified wallet token', async () => {
    const response = await POST(request('planter-unauthenticated'));
    expect(response.status).toBe(401);
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it('rejects refresh tokens and non-planter sessions', async () => {
    mocks.verify.mockResolvedValueOnce({ sub: wallet, role: 'planter', type: 'refresh' });
    const response = await POST(request('planter-refresh', 'Bearer refresh-token'));
    expect(response.status).toBe(401);
  });

  it('uses the verified wallet as the reviewer identity', async () => {
    const response = await POST(request('planter-authenticated', 'Bearer access-token'));
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.sponsorId).toBe(wallet);
  });

  it('prevents the same verified wallet reviewing the same planter twice', async () => {
    await POST(request('planter-duplicate', 'Bearer access-token'));
    const response = await POST(request('planter-duplicate', 'Bearer access-token'));
    expect(response.status).toBe(409);
  });
});
