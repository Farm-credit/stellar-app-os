// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { Keypair } from '@stellar/stellar-sdk';
import type * as VerifyModule from '@/lib/marketplace/payout-wallets/verify';

const mocks = vi.hoisted(() => ({
  verify: vi.fn(),
  get: vi.fn(),
  save: vi.fn(),
  verifyPayout: vi.fn(),
}));
vi.mock('@/lib/auth/jwt', () => ({ verifyPlanterJwt: mocks.verify }));
vi.mock('@/lib/db/client', () => ({ getPool: () => ({}) }));
vi.mock('@/lib/marketplace/payout-wallets/store', () => ({
  getPayoutConfiguration: mocks.get,
  savePayoutConfiguration: mocks.save,
}));
vi.mock('@/lib/marketplace/payout-wallets/verify', async (importOriginal) => {
  const actual = await importOriginal<typeof VerifyModule>();
  return { ...actual, verifyPayoutConfiguration: mocks.verifyPayout };
});

import { GET, PUT } from './route';
import { PayoutVerificationError } from '@/lib/marketplace/payout-wallets/verify';

const wallet = Keypair.random().publicKey();
const dest = Keypair.random().publicKey();
const config = {
  mode: 'split' as const,
  destinations: [{ address: dest, percentage: 100 }],
  multisig: null,
};
const saved = { ...config, ownerWallet: wallet, updatedAt: '2026-12-25T00:00:00.000Z' };

const request = (body?: unknown, auth = true) =>
  new NextRequest('http://localhost/api/seller/payout-wallet', {
    method: body === undefined ? 'GET' : 'PUT',
    headers: auth ? { Authorization: 'Bearer test' } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verify.mockResolvedValue({ type: 'access', sub: wallet });
  mocks.get.mockResolvedValue(saved);
  mocks.save.mockResolvedValue(saved);
  mocks.verifyPayout.mockResolvedValue({ accounts: [] });
});

describe('seller payout wallet API (#2007)', () => {
  it('requires a verified wallet', async () => {
    expect((await GET(request(undefined, false))).status).toBe(401);
    expect((await PUT(request(config, false))).status).toBe(401);
    mocks.verify.mockResolvedValue({ type: 'refresh', sub: wallet });
    expect((await PUT(request(config))).status).toBe(401);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('reads the configuration for the authenticated wallet', async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(saved);
    expect(mocks.get).toHaveBeenCalledWith({}, wallet);
  });

  it('validates splits before calling Horizon', async () => {
    const response = await PUT(
      request({
        mode: 'split',
        destinations: [{ address: dest, percentage: 40 }],
        multisig: null,
      })
    );
    expect(response.status).toBe(400);
    expect(mocks.verifyPayout).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('verifies the configuration on Horizon before saving, and audits via store', async () => {
    const response = await PUT(request(config));
    expect(response.status).toBe(200);
    expect(mocks.verifyPayout).toHaveBeenCalledWith(config);
    expect(mocks.save).toHaveBeenCalledWith(
      {},
      wallet,
      config,
      expect.objectContaining({ ip: null, userAgent: null })
    );
  });

  it('rejects a configuration that fails Horizon verification', async () => {
    mocks.verifyPayout.mockRejectedValue(
      new PayoutVerificationError(['Payout address G... was not found on Horizon.'])
    );
    const response = await PUT(request(config));
    expect(response.status).toBe(422);
    const body = (await response.json()) as { error: string; errors: string[] };
    expect(body.errors).toHaveLength(1);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('reports storage failures', async () => {
    mocks.save.mockRejectedValue(new Error('db down'));
    expect((await PUT(request(config))).status).toBe(503);
    mocks.get.mockRejectedValue(new Error('db down'));
    expect((await GET(request())).status).toBe(503);
  });
});
