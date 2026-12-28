// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { Keypair } from '@stellar/stellar-sdk';

const mocks = vi.hoisted(() => ({ verify: vi.fn(), get: vi.fn(), save: vi.fn() }));
vi.mock('@/lib/auth/jwt', () => ({ verifyPlanterJwt: mocks.verify }));
vi.mock('@/lib/db/client', () => ({ getPool: () => ({}) }));
vi.mock('@/lib/newsletter/forest-health/store', () => ({
  getNewsletterPreferences: mocks.get,
  saveNewsletterPreferences: mocks.save,
}));

import { GET, PUT } from './route';

const wallet = Keypair.random().publicKey();
const subscribed = { optedIn: true, email: 'alice@example.org' };
const request = (body?: unknown, auth = true) =>
  new NextRequest('http://localhost/api/sponsor/newsletter-preferences', {
    method: body === undefined ? 'GET' : 'PUT',
    headers: auth ? { Authorization: 'Bearer test' } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verify.mockResolvedValue({ type: 'access', sub: wallet });
  mocks.get.mockResolvedValue(subscribed);
  mocks.save.mockResolvedValue(undefined);
});

describe('newsletter preferences API (#1703)', () => {
  it('requires a verified wallet', async () => {
    expect((await GET(request(undefined, false))).status).toBe(401);
    expect((await PUT(request(subscribed, false))).status).toBe(401);
    mocks.verify.mockResolvedValue({ type: 'refresh', sub: wallet });
    expect((await PUT(request(subscribed))).status).toBe(401);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('reads and saves preferences for the authenticated wallet only', async () => {
    const read = await GET(request());
    expect(await read.json()).toEqual(subscribed);
    expect(mocks.get).toHaveBeenCalledWith({}, wallet);

    expect((await PUT(request({ ...subscribed, wallet: 'GSOMEONEELSE' }))).status).toBe(400);
    const saved = await PUT(request(subscribed));
    expect(saved.status).toBe(200);
    expect(saved.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.save).toHaveBeenCalledWith({}, wallet, subscribed);
  });

  it('requires an email to opt in but allows opting out without one', async () => {
    expect((await PUT(request({ optedIn: true, email: '' }))).status).toBe(400);
    expect((await PUT(request({ optedIn: false, email: '' }))).status).toBe(200);
  });

  it('reports storage failures', async () => {
    mocks.save.mockRejectedValue(new Error('db down'));
    expect((await PUT(request(subscribed))).status).toBe(503);
  });
});
