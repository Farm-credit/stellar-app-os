// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AdminWebhooksPage from './page';

describe('AdminWebhooksPage', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('loads webhook events and farmer payments from real APIs and executes manual retry and payment requests', async () => {
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.startsWith('/api/webhooks/events')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              events: [
                {
                  id: '101',
                  timestamp: '2026-05-01T12:00:00.000Z',
                  eventType: 'tree.planted',
                  status: 'failed',
                  endpoint: 'https://partner.example.com/hook',
                  httpStatus: 500,
                  payload: { treeId: 1 },
                  response: null,
                  errorMessage: 'Endpoint responded 500',
                  retryCount: 1,
                  maxRetries: 6,
                  nextRetryAt: null,
                },
              ],
              total: 1,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }

      if (url.startsWith('/api/v1/farmers/payments') && (!init?.method || init.method === 'GET')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              payouts: [
                {
                  id: 'pay_pending_1',
                  farmerId: 'farmer_1',
                  farmerName: 'Fatima Bello',
                  sourceAmount: 500,
                  targetCurrency: 'USDC',
                  destination: {
                    channel: 'crypto_wallet',
                    crypto: {
                      stellarAddress: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
                    },
                  },
                  status: 'pending',
                },
              ],
              total: 1,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }

      if (url.startsWith('/api/webhooks/subscriptions')) {
        return Promise.resolve(
          new Response(JSON.stringify({ subscriptions: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        );
      }

      if (url === '/api/v1/farmers/payments' && init?.method === 'POST') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              payout: {
                id: 'pay_pending_1',
                farmerId: 'farmer_1',
                farmerName: 'Fatima Bello',
                sourceAmount: 500,
                targetCurrency: 'USDC',
                status: 'completed',
              },
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }

      if (url === '/api/webhooks/retry' && init?.method === 'POST') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              success: true,
              deliveryId: 101,
              eventId: 'evt-101',
              status: 'success',
              attemptCount: 2,
              maxAttempts: 6,
              httpStatus: 200,
              nextAttemptAt: null,
              errorMessage: null,
              idempotencyKey: 'admin-retry-101',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }

      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    render(<AdminWebhooksPage />);

    // Wait for farmer payment row to load
    expect(await screen.findByText('Fatima Bello')).toBeTruthy();

    // Trigger farmer payment processing
    const processButton = screen.getByRole('button', { name: 'Process' });
    fireEvent.click(processButton);

    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find(
        ([url, init]) => url === '/api/v1/farmers/payments' && init?.method === 'POST'
      );
      expect(postCall).toBeTruthy();
    });

    // Trigger manual webhook retry
    const retryButton = await screen.findByRole('button', { name: /retry/i });
    fireEvent.click(retryButton);

    await waitFor(() => {
      const retryCall = fetchMock.mock.calls.find(
        ([url, init]) => url === '/api/webhooks/retry' && init?.method === 'POST'
      );
      expect(retryCall).toBeTruthy();
      const headers = retryCall?.[1]?.headers as Record<string, string>;
      expect(headers['Idempotency-Key']).toBeTruthy();
    });
  });
});
