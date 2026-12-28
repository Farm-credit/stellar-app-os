import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import type { Pool } from 'pg';
import { GET } from './route';
import { isAdminRequest } from '@/lib/auth/admin';
import * as dbClient from '@/lib/db/client';
import * as repository from '@/lib/webhook/repository';

vi.mock('@/lib/auth/admin', () => ({ isAdminRequest: vi.fn() }));
vi.mock('@/lib/db/client');
vi.mock('@/lib/webhook/repository');

const mockedIsAdmin = vi.mocked(isAdminRequest);
const mockedGetPool = vi.mocked(dbClient.getPool);
const mockedListDeliveries = vi.mocked(repository.listDeliveries);

const fakePool = {} as Pool;

function makeRow(
  overrides: Partial<repository.WebhookDeliveryWithEndpointRow> = {}
): repository.WebhookDeliveryWithEndpointRow {
  return {
    id: 1,
    event_id: '11111111-1111-1111-1111-111111111111',
    subscription_id: 10,
    event_type: 'tree.planted',
    payload: { treeId: 42 },
    status: 'failed',
    http_status: 500,
    response_body: 'Internal Server Error',
    error_message: 'Endpoint responded 500',
    attempt_count: 2,
    max_attempts: 6,
    next_attempt_at: new Date('2026-05-01T12:05:00.000Z'),
    delivered_at: null,
    created_at: new Date('2026-05-01T12:00:00.000Z'),
    updated_at: new Date('2026-05-01T12:01:00.000Z'),
    endpoint_url: 'https://partner.example.com/webhooks',
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedIsAdmin.mockResolvedValue(true);
  mockedGetPool.mockReturnValue(fakePool);
});

describe('GET /api/webhooks/events', () => {
  it('returns 401 when caller is not admin', async () => {
    mockedIsAdmin.mockResolvedValueOnce(false);

    const req = new NextRequest('http://localhost/api/webhooks/events');
    const res = await GET(req);
    expect(res.status).toBe(401);
    expect(mockedListDeliveries).not.toHaveBeenCalled();
  });

  it('queries webhook_deliveries with status, eventType, and pagination', async () => {
    mockedListDeliveries.mockResolvedValue({
      deliveries: [makeRow({ id: 7, status: 'failed', event_type: 'tree.planted' })],
      total: 15,
    });

    const req = new NextRequest(
      'http://localhost/api/webhooks/events?status=failed&eventType=tree.planted&limit=10&page=2'
    );
    const res = await GET(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockedListDeliveries).toHaveBeenCalledWith(fakePool, {
      status: 'failed',
      eventType: 'tree.planted',
      limit: 10,
      offset: 10,
    });
    expect(body.total).toBe(15);
    expect(body.events).toHaveLength(1);
    expect(body.events[0]).toMatchObject({
      id: '7',
      eventType: 'tree.planted',
      status: 'failed',
      endpoint: 'https://partner.example.com/webhooks',
      httpStatus: 500,
      retryCount: 2,
      maxRetries: 6,
    });
    expect(body.pagination).toEqual({
      limit: 10,
      offset: 10,
      page: 2,
      totalPages: 2,
      hasMore: true,
    });
  });

  it('treats status=all and eventType=all as unfiltered', async () => {
    mockedListDeliveries.mockResolvedValue({ deliveries: [], total: 0 });

    const req = new NextRequest('http://localhost/api/webhooks/events?status=all&eventType=all');
    const res = await GET(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockedListDeliveries).toHaveBeenCalledWith(fakePool, {
      status: undefined,
      eventType: undefined,
      limit: 50,
      offset: 0,
    });
    expect(body.pagination).toEqual({
      limit: 50,
      offset: 0,
      page: 1,
      totalPages: 0,
      hasMore: false,
    });
  });

  it('returns 400 for invalid query parameters', async () => {
    const req = new NextRequest('http://localhost/api/webhooks/events?status=bogus&limit=-5');
    const res = await GET(req);
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error).toBe('Invalid query parameters');
    expect(mockedListDeliveries).not.toHaveBeenCalled();
  });

  it('returns 500 when the database query fails', async () => {
    mockedListDeliveries.mockRejectedValue(new Error('connection refused'));

    const req = new NextRequest('http://localhost/api/webhooks/events');
    const res = await GET(req);
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.error).toBe('Failed to fetch webhook events');
    expect(body.details).toContain('connection refused');
  });
});
