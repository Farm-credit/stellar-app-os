import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import type { Pool } from 'pg';
import { POST, clearRetryIdempotencyCache } from './route';
import { isAdminRequest } from '@/lib/auth/admin';
import * as dbClient from '@/lib/db/client';
import * as dispatch from '@/lib/webhook/dispatch';
import type { WebhookDeliveryRow } from '@/lib/webhook/types';

vi.mock('@/lib/auth/admin', () => ({ isAdminRequest: vi.fn() }));
vi.mock('@/lib/db/client');
vi.mock('@/lib/webhook/dispatch');

const mockedAdmin = vi.mocked(isAdminRequest);
const mockedGetPool = vi.mocked(dbClient.getPool);
const mockedRetryDelivery = vi.mocked(dispatch.retryDelivery);

const fakePool = {} as Pool;

function makeDelivery(overrides: Partial<WebhookDeliveryRow> = {}): WebhookDeliveryRow {
  return {
    id: 42,
    event_id: '22222222-2222-2222-2222-222222222222',
    subscription_id: 5,
    event_type: 'milestone.payout.approved',
    payload: { loanId: 'loan_1' },
    status: 'retrying',
    http_status: 503,
    response_body: 'unavailable',
    error_message: 'Endpoint responded 503',
    attempt_count: 2,
    max_attempts: 6,
    next_attempt_at: new Date('2026-05-01T12:02:00.000Z'),
    delivered_at: null,
    created_at: new Date('2026-05-01T12:00:00.000Z'),
    updated_at: new Date('2026-05-01T12:01:00.000Z'),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  clearRetryIdempotencyCache();
  mockedAdmin.mockResolvedValue(true);
  mockedGetPool.mockReturnValue(fakePool);
});

describe('POST /api/webhooks/retry', () => {
  it('returns 401 when caller is not admin', async () => {
    mockedAdmin.mockResolvedValueOnce(false);
    const req = new NextRequest('https://app.example/api/webhooks/retry', {
      method: 'POST',
      body: JSON.stringify({ deliveryId: 1 }),
    });
    const res = await POST(req);
    expect(res.status).toBe(401);
    expect(mockedRetryDelivery).not.toHaveBeenCalled();
  });

  it('re-dispatches a failed webhook with exponential backoff and idempotency key', async () => {
    mockedRetryDelivery.mockResolvedValue(makeDelivery());

    const req = new NextRequest('http://localhost/api/webhooks/retry', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem-key-123',
      },
      body: JSON.stringify({ deliveryId: 42 }),
    });

    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockedRetryDelivery).toHaveBeenCalledWith(fakePool, 42, {
      idempotencyKey: 'idem-key-123',
      force: true,
    });
    expect(body).toMatchObject({
      success: false,
      deliveryId: 42,
      eventId: '22222222-2222-2222-2222-222222222222',
      status: 'retrying',
      attemptCount: 2,
      maxAttempts: 6,
      httpStatus: 503,
      idempotencyKey: 'idem-key-123',
    });
    expect(body.nextAttemptAt).toBe('2026-05-01T12:02:00.000Z');
  });

  it('replays cached response for duplicate Idempotency-Key without double-dispatching', async () => {
    mockedRetryDelivery.mockResolvedValue(makeDelivery({ status: 'success', http_status: 200 }));

    const makeReq = () =>
      new NextRequest('http://localhost/api/webhooks/retry', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'idem-dedup-1',
        },
        body: JSON.stringify({ deliveryId: 42 }),
      });

    const first = await POST(makeReq());
    const firstBody = await first.json();
    expect(first.status).toBe(200);
    expect(firstBody.success).toBe(true);
    expect(firstBody.replayed).toBeUndefined();

    const second = await POST(makeReq());
    const secondBody = await second.json();
    expect(second.status).toBe(200);
    expect(secondBody.replayed).toBe(true);
    expect(secondBody.deliveryId).toBe(42);
    expect(mockedRetryDelivery).toHaveBeenCalledTimes(1);
  });

  it('returns 400 when deliveryId is missing or non-numeric', async () => {
    const req = new NextRequest('http://localhost/api/webhooks/retry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deliveryId: 'not-a-number' }),
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
    expect(mockedRetryDelivery).not.toHaveBeenCalled();
  });

  it('returns 404 when delivery is not found or already succeeded', async () => {
    mockedRetryDelivery.mockResolvedValue(null);

    const req = new NextRequest('http://localhost/api/webhooks/retry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deliveryId: 999 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(404);
  });

  it('returns 500 when retryDelivery throws an unexpected error', async () => {
    mockedRetryDelivery.mockRejectedValue(new Error('db timeout'));

    const req = new NextRequest('http://localhost/api/webhooks/retry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deliveryId: 42 }),
    });

    const res = await POST(req);
    const body = await res.json();
    expect(res.status).toBe(500);
    expect(body.error).toBe('Failed to retry webhook');
    expect(body.details).toContain('db timeout');
  });
});
