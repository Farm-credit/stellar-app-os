import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import {
  processFarmerPayout,
  updateFarmerPayoutStatus,
  type InitiatePayoutRequest,
} from '@/lib/farmers/paymentProcessing';
import { GET } from './route';
import { POST as retryPOST } from './retry/route';
import { POST as escalatePOST } from './escalate/route';

function createPayout(farmerId: string) {
  const req: InitiatePayoutRequest = {
    farmerId,
    farmerName: 'Route Farmer',
    sourceCurrency: 'USDC',
    sourceAmount: 50,
    targetCurrency: 'NGN',
    destination: {
      channel: 'bank_transfer',
      bank: {
        rail: 'nuban',
        accountHolderName: 'Route Farmer',
        accountNumber: '0123456789',
        bankName: 'Test Bank',
        bankCode: '044',
        country: 'Nigeria',
      },
    },
  };
  return processFarmerPayout(req);
}

describe('/api/v2/farmers/payments/[id] routes', () => {
  it('GET returns payout, tracker steps and support actions', async () => {
    const payout = createPayout('route-get-farmer');
    const res = await GET(new NextRequest('http://localhost/api/v2/farmers/payments/x'), {
      params: Promise.resolve({ id: payout.id }),
    });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.payout.id).toBe(payout.id);
    expect(json.tracker.steps).toHaveLength(4);
    expect(json.actions).toMatchObject({ canRetry: false, canEscalate: false });
  });

  it('GET returns 404 for unknown payout ids', async () => {
    const res = await GET(new NextRequest('http://localhost/api/v2/farmers/payments/nope'), {
      params: Promise.resolve({ id: 'nope' }),
    });
    expect(res.status).toBe(404);
  });

  it('retry endpoint retries a failed payout and returns updated tracker', async () => {
    const payout = createPayout('route-retry-farmer');
    updateFarmerPayoutStatus(payout.id, 'failed', { message: 'Bank timeout' });

    const res = await retryPOST(
      new NextRequest(`http://localhost/api/v2/farmers/payments/${payout.id}/retry`, {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: payout.id }) }
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.payout.status).toBe('processing');
    expect(json.payout.retryCount).toBe(1);
    expect(json.tracker.status).toBe('processing');
  });

  it('retry endpoint returns 409 when the payout has not failed', async () => {
    const payout = createPayout('route-retry-settled');
    const res = await retryPOST(
      new NextRequest(`http://localhost/api/v2/farmers/payments/${payout.id}/retry`, {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: payout.id }) }
    );
    expect(res.status).toBe(409);
  });

  it('escalate endpoint records the escalation note for failed payouts', async () => {
    const payout = createPayout('route-escalate-farmer');
    updateFarmerPayoutStatus(payout.id, 'failed', { message: 'Bank rejected' });

    const res = await escalatePOST(
      new NextRequest(`http://localhost/api/v2/farmers/payments/${payout.id}/escalate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ note: 'Please call me' }),
      }),
      { params: Promise.resolve({ id: payout.id }) }
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.payout.escalated).toBe(true);
    expect(json.payout.escalationNote).toBe('Please call me');
  });

  it('escalate endpoint returns 404 for unknown payouts', async () => {
    const res = await escalatePOST(
      new NextRequest('http://localhost/api/v2/farmers/payments/nope/escalate', {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: 'nope' }) }
    );
    expect(res.status).toBe(404);
  });
});
