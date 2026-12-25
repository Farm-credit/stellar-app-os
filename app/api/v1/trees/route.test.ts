/**
 * Route tests for the x402 402 billing gate on GET /api/v1/trees (Issue #2017).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type * as StellarSdk from '@stellar/stellar-sdk';

const rpcState = vi.hoisted(() => ({
  transactions: new Map<string, unknown>(),
}));

vi.mock('@stellar/stellar-sdk', async () => {
  const actual = await vi.importActual<typeof StellarSdk>('@stellar/stellar-sdk');
  class FakeRpcServer {
    constructor(_url: string, _opts?: unknown) {}
    getTransaction(hash: string): Promise<unknown> {
      return Promise.resolve(rpcState.transactions.get(hash) ?? { status: 'NOT_FOUND' });
    }
  }
  return { ...actual, rpc: { ...actual.rpc, Server: FakeRpcServer } };
});

vi.mock('@/packages/x402-stellar/src/onchain-log', () => ({
  logPaymentOnChain: vi.fn().mockResolvedValue(undefined),
}));

import { GET } from './route';
import { logPaymentOnChain } from '@/packages/x402-stellar/src/onchain-log';
import {
  TEST_RECIPIENT,
  buildPaymentTx,
  paymentProofHeader,
} from '@/packages/x402-stellar/tests/helpers';

const URL = 'http://localhost:3000/api/v1/trees';
const RESOURCE = 'GET /api/v1/trees';

function getRequest(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(URL, { method: 'GET', headers });
}

beforeEach(() => {
  rpcState.transactions.clear();
  vi.stubEnv('X402_RECIPIENT_ADDRESS', TEST_RECIPIENT);
  vi.stubEnv('X402_NETWORK', 'testnet');
  vi.stubEnv('X402_REGISTRY_CONTRACT_ID', 'CREGISTRY');
  vi.stubEnv('X402_CALLER_SECRET', 'SSECRET');
  vi.mocked(logPaymentOnChain).mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/v1/trees — x402 billing (Issue #2017)', () => {
  it('returns 402 with payment instructions when unauthenticated', async () => {
    const res = await GET(getRequest());
    const body = await res.json();

    expect(res.status).toBe(402);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(body.error).toBe('payment_required');
    expect(body.x402Version).toBe(1);
    expect(body.accepts[0]).toMatchObject({
      payTo: TEST_RECIPIENT,
      resource: RESOURCE,
      asset: 'XLM',
      priceXlm: '0.001',
    });
    expect(logPaymentOnChain).not.toHaveBeenCalled();
  });

  it('returns 401 when credentials are present but invalid', async () => {
    const res = await GET(getRequest({ 'x-api-key': 'short' }));
    expect(res.status).toBe(401);
  });

  it('returns 200 for an authenticated API-key request', async () => {
    const res = await GET(getRequest({ 'x-api-key': 'fc_test_key_1234' }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(Array.isArray(body.data)).toBe(true);
    expect(res.headers.get('X-PAYMENT-RESPONSE')).toBeNull();
  });

  it('unlocks a paid request with a verified X-PAYMENT proof and logs settlement', async () => {
    const payment = buildPaymentTx();
    rpcState.transactions.set(payment.txHash, {
      status: 'SUCCESS',
      envelopeXdr: payment.envelopeXdr,
      ledger: 4242,
    });

    const res = await GET(getRequest({ 'x-payment': paymentProofHeader(payment, RESOURCE) }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(Array.isArray(body.data)).toBe(true);

    const receiptHeader = res.headers.get('X-PAYMENT-RESPONSE');
    expect(receiptHeader).toBeTruthy();
    const receipt = JSON.parse(Buffer.from(receiptHeader as string, 'base64url').toString('utf8'));
    expect(receipt).toMatchObject({
      success: true,
      transactionHash: payment.txHash,
      payer: payment.payer,
      settlement: 'logged',
    });

    expect(logPaymentOnChain).toHaveBeenCalledTimes(1);
    expect(logPaymentOnChain).toHaveBeenCalledWith(
      expect.objectContaining({ contractId: 'CREGISTRY', callerSecret: 'SSECRET' }),
      { txHash: payment.txHash, payer: payment.payer, amount: '0.001' }
    );
  });

  it('rejects a replayed payment proof with 402', async () => {
    const payment = buildPaymentTx();
    rpcState.transactions.set(payment.txHash, {
      status: 'SUCCESS',
      envelopeXdr: payment.envelopeXdr,
      ledger: 4242,
    });
    const headers = { 'x-payment': paymentProofHeader(payment, RESOURCE) };

    const first = await GET(getRequest(headers));
    expect(first.status).toBe(200);

    const second = await GET(getRequest(headers));
    const body = await second.json();

    expect(second.status).toBe(402);
    expect(body.reason).toBe('replay_rejected');
    expect(logPaymentOnChain).toHaveBeenCalledTimes(1);
  });

  it('rejects a malformed X-PAYMENT header with 402', async () => {
    const res = await GET(getRequest({ 'x-payment': 'not-a-proof' }));
    const body = await res.json();

    expect(res.status).toBe(402);
    expect(body.reason).toBe('malformed_proof');
  });

  it('rejects an underpaying proof with 402', async () => {
    const payment = buildPaymentTx({ amounts: ['0.0005'] });
    rpcState.transactions.set(payment.txHash, {
      status: 'SUCCESS',
      envelopeXdr: payment.envelopeXdr,
      ledger: 4242,
    });

    const res = await GET(getRequest({ 'x-payment': paymentProofHeader(payment, RESOURCE) }));
    const body = await res.json();

    expect(res.status).toBe(402);
    expect(body.reason).toBe('payment_insufficient');
    expect(logPaymentOnChain).not.toHaveBeenCalled();
  });
});
