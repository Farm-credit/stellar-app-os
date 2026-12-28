import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type * as CarbonImpactModule from '@/lib/api/carbon-impact';
import { GET, POST } from '../route';

const mocks = vi.hoisted(() => ({
  listBySponsor: vi.fn(),
  createPaymentIntent: vi.fn(),
  settleCarbonCredits: vi.fn(),
  getSettlement: vi.fn(),
  upsertSettlement: vi.fn(),
  markSettlementSettled: vi.fn(),
  markSettlementFailed: vi.fn(),
}));

vi.mock('stripe', () => ({
  default: class MockStripe {
    paymentIntents = { create: mocks.createPaymentIntent };
  },
}));

vi.mock('@/lib/api/carbon-impact', async (importOriginal) => {
  const actual = await importOriginal<CarbonImpactModule>();
  return {
    ...actual,
    listBySponsor: mocks.listBySponsor,
  };
});

vi.mock('@/lib/stellar/carbon-credits-client', () => ({
  GRAMS_PER_XLM: 1_000,
  settleCarbonCredits: mocks.settleCarbonCredits,
}));

vi.mock('@/lib/db/client', () => ({
  getSettlement: mocks.getSettlement,
  upsertSettlement: mocks.upsertSettlement,
  markSettlementSettled: mocks.markSettlementSettled,
  markSettlementFailed: mocks.markSettlementFailed,
}));

const VALID_SPONSOR = 'G' + 'A'.repeat(55);
const PAYMENT_INTENT_ID = 'pi_test123456';
const XLM_PRICE_USD = 0.5;

function makeTree(id: number) {
  return { id: `tree-${id}`, species: 'Oak', co2Offset: 0.1 };
}

function makeRequest(url: string, init?: RequestInit): NextRequest {
  return new NextRequest(url, init);
}

function postRequest(body: Record<string, unknown>, headers?: HeadersInit): NextRequest {
  return makeRequest(`http://localhost/api/impact/${VALID_SPONSOR}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(headers ?? {}) },
    body: JSON.stringify(body),
  });
}

describe('GET /api/impact/[sponsor] edge cases', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('aggregates all trees when sponsor has more than 1000 trees', async () => {
    const page1 = Array.from({ length: 1000 }, (_, i) => makeTree(i + 1));
    const page2 = Array.from({ length: 500 }, (_, i) => makeTree(i + 1001));

    mocks.listBySponsor
      .mockResolvedValueOnce({ trees: page1, nextCursor: '1000' })
      .mockResolvedValueOnce({ trees: page2, nextCursor: null });

    const response = await GET(new NextRequest(`http://localhost/api/impact/${VALID_SPONSOR}`), {
      params: Promise.resolve({ sponsor: VALID_SPONSOR }),
    });

    expect(response.status).toBe(200);
    const impact = await response.json();
    expect(impact.treeCount).toBe(1500);
    expect(mocks.listBySponsor).toHaveBeenCalledTimes(2);
    expect(mocks.listBySponsor).toHaveBeenNthCalledWith(1, VALID_SPONSOR, null);
    expect(mocks.listBySponsor).toHaveBeenNthCalledWith(2, VALID_SPONSOR, '1000');
  });
});

describe('POST /api/impact/[sponsor]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        json: () => Promise.resolve({ stellar: { usd: XLM_PRICE_USD } }),
      })
    );
    mocks.createPaymentIntent.mockResolvedValue({
      id: PAYMENT_INTENT_ID,
      status: 'succeeded',
    });
    mocks.getSettlement.mockResolvedValue(null);
    mocks.upsertSettlement.mockResolvedValue({
      sponsor: VALID_SPONSOR,
      paymentId: PAYMENT_INTENT_ID,
      status: 'pending',
    });
    mocks.markSettlementSettled.mockResolvedValue({
      sponsor: VALID_SPONSOR,
      paymentId: PAYMENT_INTENT_ID,
      status: 'settled',
    });
    mocks.markSettlementFailed.mockResolvedValue({
      sponsor: VALID_SPONSOR,
      paymentId: PAYMENT_INTENT_ID,
      status: 'failed',
    });
    mocks.settleCarbonCredits.mockResolvedValue({
      txHash: 'a'.repeat(64),
      alreadySettled: false,
      paymentRef: PAYMENT_INTENT_ID,
      projectId: 'sponsor_impact',
      amountGrams: 20_000,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('settles the CarbonCredits contract and records the transaction hash', async () => {
    const response = await POST(
      postRequest({ amount: 10, paymentMethodId: 'pm_card_visa' }) as never,
      { params: Promise.resolve({ sponsor: VALID_SPONSOR }) }
    );

    expect(response.status).toBe(201);
    const payload = await response.json();
    expect(payload).toMatchObject({
      success: true,
      paymentIntentId: PAYMENT_INTENT_ID,
      sponsor: VALID_SPONSOR,
      xlmAmount: 20,
      amountGrams: 20_000,
      txHash: 'a'.repeat(64),
      status: 'settled',
    });

    expect(mocks.createPaymentIntent).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 1000,
        currency: 'usd',
        payment_method: 'pm_card_visa',
        metadata: expect.objectContaining({
          sponsor: VALID_SPONSOR,
          xlmAmount: '20.0000000',
          amountGrams: '20000',
        }),
      })
    );
    expect(mocks.settleCarbonCredits).toHaveBeenCalledWith(
      expect.objectContaining({
        sponsor: VALID_SPONSOR,
        xlmAmount: 20,
        amountGrams: 20_000,
        idempotencyKey: PAYMENT_INTENT_ID,
        paymentIntentId: PAYMENT_INTENT_ID,
      })
    );
    expect(mocks.upsertSettlement).toHaveBeenCalledWith(
      expect.objectContaining({
        sponsor: VALID_SPONSOR,
        paymentId: PAYMENT_INTENT_ID,
        status: 'pending',
      })
    );
    expect(mocks.markSettlementSettled).toHaveBeenCalledWith(
      VALID_SPONSOR,
      PAYMENT_INTENT_ID,
      'a'.repeat(64)
    );
  });

  it('returns the recorded settlement without re-settling on an idempotent replay', async () => {
    mocks.getSettlement.mockResolvedValueOnce({
      sponsor: VALID_SPONSOR,
      paymentId: PAYMENT_INTENT_ID,
      amount: 20_000,
      status: 'settled',
      txHash: 'b'.repeat(64),
    });

    const response = await POST(
      postRequest(
        { amount: 10, paymentMethodId: 'pm_card_visa' },
        { 'idempotency-key': 'client-key-1' }
      ) as never,
      { params: Promise.resolve({ sponsor: VALID_SPONSOR }) }
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({
      success: true,
      idempotent: true,
      txHash: 'b'.repeat(64),
      status: 'settled',
    });
    expect(mocks.createPaymentIntent).toHaveBeenCalledWith(expect.any(Object), {
      idempotencyKey: 'client-key-1',
    });
    expect(mocks.settleCarbonCredits).not.toHaveBeenCalled();
    expect(mocks.markSettlementSettled).not.toHaveBeenCalled();
  });

  it('records a failed settlement and queues a retry instead of reporting success', async () => {
    mocks.settleCarbonCredits.mockRejectedValueOnce(new Error('Soroban RPC unavailable'));

    const response = await POST(
      postRequest({ amount: 10, paymentMethodId: 'pm_card_visa' }) as never,
      { params: Promise.resolve({ sponsor: VALID_SPONSOR }) }
    );

    expect(response.status).toBe(502);
    const payload = await response.json();
    expect(payload).toMatchObject({
      success: false,
      paymentIntentId: PAYMENT_INTENT_ID,
      status: 'settlement_failed',
    });
    expect(payload.error).toContain('Soroban RPC unavailable');
    expect(payload.txHash).toBeUndefined();
    expect(mocks.markSettlementFailed).toHaveBeenCalledWith(
      VALID_SPONSOR,
      PAYMENT_INTENT_ID,
      'Soroban RPC unavailable'
    );
    expect(mocks.markSettlementSettled).not.toHaveBeenCalled();
  });

  it('retries a previously failed settlement and marks it settled on success', async () => {
    mocks.getSettlement.mockResolvedValueOnce({
      sponsor: VALID_SPONSOR,
      paymentId: PAYMENT_INTENT_ID,
      amount: 20_000,
      status: 'failed',
      txHash: null,
    });

    const response = await POST(
      postRequest({ amount: 10, paymentMethodId: 'pm_card_visa' }) as never,
      { params: Promise.resolve({ sponsor: VALID_SPONSOR }) }
    );

    expect(response.status).toBe(201);
    expect(mocks.settleCarbonCredits).toHaveBeenCalledTimes(1);
    expect(mocks.markSettlementSettled).toHaveBeenCalledWith(
      VALID_SPONSOR,
      PAYMENT_INTENT_ID,
      'a'.repeat(64)
    );
  });

  it('rejects invalid sponsor and amount inputs before creating a payment', async () => {
    const badSponsor = await POST(
      postRequest({ amount: 10, paymentMethodId: 'pm_card_visa' }) as never,
      { params: Promise.resolve({ sponsor: 'not-a-key' }) }
    );
    expect(badSponsor.status).toBe(400);

    const badAmount = await POST(
      postRequest({ amount: -5, paymentMethodId: 'pm_card_visa' }) as never,
      { params: Promise.resolve({ sponsor: VALID_SPONSOR }) }
    );
    expect(badAmount.status).toBe(400);
    expect(mocks.createPaymentIntent).not.toHaveBeenCalled();
    expect(mocks.settleCarbonCredits).not.toHaveBeenCalled();
  });
});
