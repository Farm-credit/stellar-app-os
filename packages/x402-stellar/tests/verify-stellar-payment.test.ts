import { describe, expect, it } from 'vitest';
import { Asset, Keypair } from '@stellar/stellar-sdk';
import {
  createReplayStore,
  decodePaymentProof,
  encodePaymentProof,
  stroopsToXlm,
  verifyStellarPayment,
  xlmToStroops,
  type ChainTransaction,
  type PaymentProof,
  type VerifyPaymentOptions,
} from '../src';
import { TEST_RECIPIENT, buildPaymentTx, lookupFor, paymentProofHeader } from './helpers';

const RESOURCE = 'GET /api/v1/trees';

function options(overrides: Partial<VerifyPaymentOptions> = {}): VerifyPaymentOptions {
  return {
    resource: RESOURCE,
    priceXlm: '0.001',
    recipient: TEST_RECIPIENT,
    network: 'testnet',
    replayStore: createReplayStore(),
    ...overrides,
  };
}

describe('xlmToStroops / stroopsToXlm', () => {
  it('converts decimal XLM amounts exactly', () => {
    expect(xlmToStroops('1')).toBe(10_000_000n);
    expect(xlmToStroops('0.001')).toBe(10_000n);
    expect(xlmToStroops('0.0000001')).toBe(1n);
    expect(xlmToStroops('12.5')).toBe(125_000_000n);
  });

  it('renders stroops without trailing zeros', () => {
    expect(stroopsToXlm(10_000n)).toBe('0.001');
    expect(stroopsToXlm(10_000_000n)).toBe('1');
    expect(stroopsToXlm(1n)).toBe('0.0000001');
  });

  it('rejects malformed amounts', () => {
    expect(() => xlmToStroops('abc')).toThrow(/Invalid XLM amount/);
    expect(() => xlmToStroops('0.00000001')).toThrow(/Invalid XLM amount/);
    expect(() => xlmToStroops('')).toThrow(/Invalid XLM amount/);
  });
});

describe('decodePaymentProof / encodePaymentProof', () => {
  it('round-trips a proof', () => {
    const payment = buildPaymentTx();
    const header = paymentProofHeader(payment, RESOURCE);
    const proof = decodePaymentProof(header);

    expect(proof).not.toBeNull();
    expect(proof?.txHash).toBe(payment.txHash);
    expect(proof?.payer).toBe(payment.payer);
    expect(encodePaymentProof(proof as PaymentProof)).toBe(header);
  });

  it('returns null for missing or malformed headers', () => {
    expect(decodePaymentProof(null)).toBeNull();
    expect(decodePaymentProof(undefined)).toBeNull();
    expect(decodePaymentProof('not-base64-json')).toBeNull();
    expect(decodePaymentProof(Buffer.from('{}').toString('base64url'))).toBeNull();
    expect(
      decodePaymentProof(
        Buffer.from(
          JSON.stringify({ x402Version: 1, txHash: 'zz', payer: 'nope', resource: '' })
        ).toString('base64url')
      )
    ).toBeNull();
  });
});

describe('verifyStellarPayment', () => {
  it('accepts a proof backed by a settled XLM payment', async () => {
    const payment = buildPaymentTx();
    const result = await verifyStellarPayment(paymentProofHeader(payment, RESOURCE), {
      ...options(),
      lookup: lookupFor(payment),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payment.txHash).toBe(payment.txHash);
    expect(result.payment.payer).toBe(payment.payer);
    expect(result.payment.resource).toBe(RESOURCE);
    expect(result.payment.amountXlm).toBe('0.001');
    expect(result.payment.amountStroops).toBe(10_000n);
    expect(result.payment.ledger).toBe(12_345);
  });

  it('rejects a missing or malformed proof', async () => {
    const result = await verifyStellarPayment('garbage', options());
    expect(result).toMatchObject({ ok: false, reason: 'malformed_proof' });
  });

  it('rejects a proof issued for another resource', async () => {
    const payment = buildPaymentTx();
    const result = await verifyStellarPayment(paymentProofHeader(payment, 'GET /api/v1/other'), {
      ...options(),
      lookup: lookupFor(payment),
    });

    expect(result).toMatchObject({ ok: false, reason: 'resource_mismatch' });
  });

  it('rejects a proof issued for another network', async () => {
    const payment = buildPaymentTx({ network: 'public' });
    const result = await verifyStellarPayment(paymentProofHeader(payment, RESOURCE, 'public'), {
      ...options(),
      lookup: lookupFor(payment),
    });

    expect(result).toMatchObject({ ok: false, reason: 'network_mismatch' });
  });

  it('rejects an unknown transaction', async () => {
    const payment = buildPaymentTx();
    const result = await verifyStellarPayment(paymentProofHeader(payment, RESOURCE), {
      ...options(),
      lookup: lookupFor(),
    });

    expect(result).toMatchObject({ ok: false, reason: 'tx_not_found' });
  });

  it('rejects a failed transaction', async () => {
    const payment = buildPaymentTx();
    const result = await verifyStellarPayment(paymentProofHeader(payment, RESOURCE), {
      ...options(),
      lookup: (): Promise<ChainTransaction> =>
        Promise.resolve({ status: 'FAILED', envelopeXdr: payment.envelopeXdr }),
    });

    expect(result).toMatchObject({ ok: false, reason: 'tx_failed' });
  });

  it('rejects a proof whose payer is not the transaction source', async () => {
    const payment = buildPaymentTx();
    const header = Buffer.from(
      JSON.stringify({
        x402Version: 1,
        network: 'testnet',
        txHash: payment.txHash,
        payer: Keypair.random().publicKey(),
        resource: RESOURCE,
      }),
      'utf8'
    ).toString('base64url');

    const result = await verifyStellarPayment(header, { ...options(), lookup: lookupFor(payment) });
    expect(result).toMatchObject({ ok: false, reason: 'payer_mismatch' });
  });

  it('rejects a payment that misses the recipient', async () => {
    const payment = buildPaymentTx({ destination: Keypair.random().publicKey() });
    const result = await verifyStellarPayment(paymentProofHeader(payment, RESOURCE), {
      ...options(),
      lookup: lookupFor(payment),
    });

    expect(result).toMatchObject({ ok: false, reason: 'payment_missing' });
  });

  it('rejects a non-XLM payment to the recipient', async () => {
    const issuer = Keypair.random().publicKey();
    const payment = buildPaymentTx({ asset: new Asset('USD', issuer) });
    const result = await verifyStellarPayment(paymentProofHeader(payment, RESOURCE), {
      ...options(),
      lookup: lookupFor(payment),
    });

    expect(result).toMatchObject({ ok: false, reason: 'payment_missing' });
  });

  it('rejects an underpayment', async () => {
    const payment = buildPaymentTx({ amounts: ['0.0005'] });
    const result = await verifyStellarPayment(paymentProofHeader(payment, RESOURCE), {
      ...options(),
      lookup: lookupFor(payment),
    });

    expect(result).toMatchObject({ ok: false, reason: 'payment_insufficient' });
  });

  it('sums multiple payment ops covering the price', async () => {
    const payment = buildPaymentTx({ amounts: ['0.0006', '0.0004'] });
    const result = await verifyStellarPayment(paymentProofHeader(payment, RESOURCE), {
      ...options(),
      lookup: lookupFor(payment),
    });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.payment.amountXlm).toBe('0.001');
  });

  it('treats an unreachable network as unverifiable', async () => {
    const payment = buildPaymentTx();
    const result = await verifyStellarPayment(paymentProofHeader(payment, RESOURCE), {
      ...options(),
      lookup: () => Promise.reject(new Error('rpc down')),
    });

    expect(result).toMatchObject({ ok: false, reason: 'payment_unverifiable' });
  });

  it('rejects a replayed transaction hash', async () => {
    const payment = buildPaymentTx();
    const header = paymentProofHeader(payment, RESOURCE);
    const verifyOptions = { ...options(), lookup: lookupFor(payment) };

    const first = await verifyStellarPayment(header, verifyOptions);
    expect(first.ok).toBe(true);

    const second = await verifyStellarPayment(header, verifyOptions);
    expect(second).toMatchObject({ ok: false, reason: 'replay_rejected' });
  });

  it('releases the replay claim when verification fails, allowing a retry', async () => {
    const payment = buildPaymentTx();
    const header = paymentProofHeader(payment, RESOURCE);
    const replayStore = createReplayStore();
    const flaky = { ...options({ replayStore }), lookup: lookupFor() };

    const failed = await verifyStellarPayment(header, flaky);
    expect(failed).toMatchObject({ ok: false, reason: 'tx_not_found' });

    const retried = await verifyStellarPayment(header, { ...flaky, lookup: lookupFor(payment) });
    expect(retried.ok).toBe(true);
  });
});
