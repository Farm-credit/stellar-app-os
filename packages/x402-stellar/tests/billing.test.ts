import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  enforceMeteredAccess,
  paymentRequiredBody,
  settlePaymentViaRegistry,
  type MeteredAccessOptions,
} from '../src/billing';
import { createReplayStore } from '../src/verify-stellar-payment';
import { logPaymentOnChain } from '../src/onchain-log';
import { TEST_RECIPIENT, buildPaymentTx, lookupFor, paymentProofHeader } from './helpers';

vi.mock('../src/onchain-log', () => ({
  logPaymentOnChain: vi.fn().mockResolvedValue(undefined),
}));

const RESOURCE = 'GET /api/v1/trees';

function accessOptions(overrides: Partial<MeteredAccessOptions> = {}): MeteredAccessOptions {
  return {
    resource: RESOURCE,
    priceXlm: '0.001',
    recipient: TEST_RECIPIENT,
    network: 'testnet',
    replayStore: createReplayStore(),
    ...overrides,
  };
}

function decodeReceipt(header: string | null): Record<string, unknown> {
  expect(header).toBeTruthy();
  return JSON.parse(Buffer.from(header as string, 'base64url').toString('utf8'));
}

beforeEach(() => {
  vi.stubEnv('X402_RECIPIENT_ADDRESS', TEST_RECIPIENT);
  vi.stubEnv('X402_NETWORK', 'testnet');
  vi.stubEnv('X402_REGISTRY_CONTRACT_ID', '');
  vi.stubEnv('X402_CALLER_SECRET', '');
  vi.mocked(logPaymentOnChain).mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('paymentRequiredBody', () => {
  it('describes a concrete payment the client can make', () => {
    const body = paymentRequiredBody({
      resource: RESOURCE,
      priceXlm: '0.001',
      network: 'testnet',
      recipient: TEST_RECIPIENT,
    });

    expect(body.x402Version).toBe(1);
    expect(body.error).toBe('payment_required');
    expect(body.reason).toBe('payment_required');
    expect(body.accepts).toHaveLength(1);
    expect(body.accepts[0]).toMatchObject({
      network: 'testnet',
      asset: 'XLM',
      payTo: TEST_RECIPIENT,
      resource: RESOURCE,
      maxAmountRequired: '10000',
      priceXlm: '0.001',
    });
    expect(body.accepts[0].extra.header).toBe('X-PAYMENT');
  });

  it('rejects prices that are not valid XLM decimals', () => {
    expect(() =>
      paymentRequiredBody({
        resource: RESOURCE,
        priceXlm: 'not-a-price',
        network: 'testnet',
        recipient: TEST_RECIPIENT,
      })
    ).toThrow(/Invalid XLM amount/);
  });
});

describe('enforceMeteredAccess', () => {
  it('returns a 402 challenge with payment instructions when no proof is sent', async () => {
    const result = await enforceMeteredAccess(new Headers(), accessOptions());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(402);
    expect(result.body.error).toBe('payment_required');
    expect(result.body.reason).toBe('payment_required');
    expect(result.body.accepts[0].payTo).toBe(TEST_RECIPIENT);
    expect(result.headers['Cache-Control']).toBe('no-store');
  });

  it('fails closed with 402 when no recipient is configured', async () => {
    vi.stubEnv('X402_RECIPIENT_ADDRESS', '');
    const result = await enforceMeteredAccess(
      new Headers({ 'X-PAYMENT': 'anything' }),
      accessOptions({ recipient: undefined })
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(402);
    expect(result.body.reason).toBe('not_configured');
  });

  it('unlocks the request and reports the settlement when the proof verifies', async () => {
    const payment = buildPaymentTx();
    const settle = vi.fn().mockResolvedValue('logged');
    const result = await enforceMeteredAccess(
      new Headers({ 'X-PAYMENT': paymentProofHeader(payment, RESOURCE) }),
      accessOptions({ lookup: lookupFor(payment), settle })
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payment.txHash).toBe(payment.txHash);
    expect(settle).toHaveBeenCalledTimes(1);
    expect(settle.mock.calls[0][0]).toMatchObject({ txHash: payment.txHash, amountXlm: '0.001' });

    const receipt = decodeReceipt(result.headers['X-PAYMENT-RESPONSE'] ?? null);
    expect(receipt).toMatchObject({
      success: true,
      transactionHash: payment.txHash,
      settlement: 'logged',
      resource: RESOURCE,
    });
  });

  it('still unlocks the request when settlement logging fails', async () => {
    const payment = buildPaymentTx();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await enforceMeteredAccess(
      new Headers({ 'X-PAYMENT': paymentProofHeader(payment, RESOURCE) }),
      accessOptions({
        lookup: lookupFor(payment),
        settle: vi.fn().mockRejectedValue(new Error('registry unavailable')),
      })
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const receipt = decodeReceipt(result.headers['X-PAYMENT-RESPONSE'] ?? null);
    expect(receipt.settlement).toBe('failed');
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('rejects a malformed proof with a 402 challenge', async () => {
    const result = await enforceMeteredAccess(
      new Headers({ 'X-PAYMENT': 'definitely-not-a-proof' }),
      accessOptions()
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(402);
    expect(result.body.reason).toBe('malformed_proof');
  });

  it('rejects a replayed proof with a 402 challenge', async () => {
    const payment = buildPaymentTx();
    const replayStore = createReplayStore();
    const opts = accessOptions({ lookup: lookupFor(payment), replayStore });
    const headers = new Headers({ 'X-PAYMENT': paymentProofHeader(payment, RESOURCE) });

    const first = await enforceMeteredAccess(headers, opts);
    expect(first.ok).toBe(true);

    const second = await enforceMeteredAccess(headers, opts);
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.status).toBe(402);
    expect(second.body.reason).toBe('replay_rejected');
    // The replayed proof must not trigger a second settlement attempt.
    expect(logPaymentOnChain).not.toHaveBeenCalled();
  });

  it('rejects an underpaying proof with the exact reason', async () => {
    const payment = buildPaymentTx({ amounts: ['0.0001'] });
    const result = await enforceMeteredAccess(
      new Headers({ 'X-PAYMENT': paymentProofHeader(payment, RESOURCE) }),
      accessOptions({ lookup: lookupFor(payment) })
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.body.reason).toBe('payment_insufficient');
  });
});

describe('settlePaymentViaRegistry', () => {
  it('skips when the registry is not configured', async () => {
    vi.stubEnv('X402_REGISTRY_CONTRACT_ID', '');
    vi.stubEnv('X402_CALLER_SECRET', '');

    const payment = buildPaymentTx();
    const outcome = await settlePaymentViaRegistry({
      txHash: payment.txHash,
      payer: payment.payer,
      resource: RESOURCE,
      network: 'testnet',
      amountStroops: 10_000n,
      amountXlm: '0.001',
    });

    expect(outcome).toBe('skipped');
    expect(logPaymentOnChain).not.toHaveBeenCalled();
  });

  it('logs the settlement on-chain when the registry is configured', async () => {
    vi.stubEnv('X402_REGISTRY_CONTRACT_ID', 'CREGISTRY');
    vi.stubEnv('X402_CALLER_SECRET', 'SSECRET');
    vi.stubEnv('X402_PROVIDER_ID', '7');

    const payment = buildPaymentTx();
    const outcome = await settlePaymentViaRegistry({
      txHash: payment.txHash,
      payer: payment.payer,
      resource: RESOURCE,
      network: 'testnet',
      amountStroops: 10_000n,
      amountXlm: '0.001',
    });

    expect(outcome).toBe('logged');
    expect(logPaymentOnChain).toHaveBeenCalledTimes(1);
    expect(logPaymentOnChain).toHaveBeenCalledWith(
      expect.objectContaining({ contractId: 'CREGISTRY', providerId: 7n, callerSecret: 'SSECRET' }),
      { txHash: payment.txHash, payer: payment.payer, amount: '0.001' }
    );
  });
});
