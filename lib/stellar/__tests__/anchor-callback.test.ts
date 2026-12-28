import { describe, expect, it } from 'vitest';
import {
  OFF_RAMP_CURRENCIES,
  SUPPORTED_OFFRAMP_CURRENCIES,
  buildAnchorCallbackSignature,
  computeAnchorCallbackSignature,
  parseAnchorCallback,
  verifyAnchorCallbackSignature,
} from '../anchor-payout';

const SECRET = 'test-anchor-secret';

describe('multi-currency off-ramp configuration', () => {
  it('supports NGN, KES and GHS', () => {
    expect(SUPPORTED_OFFRAMP_CURRENCIES).toEqual(['NGN', 'KES', 'GHS']);
    expect(OFF_RAMP_CURRENCIES.NGN.countryCode).toBe('NG');
    expect(OFF_RAMP_CURRENCIES.KES.buyAsset).toBe('iso4217:KES');
    expect(OFF_RAMP_CURRENCIES.GHS.mobileMoneyProvider).toBe('auto');
  });
});

describe('verifyAnchorCallbackSignature', () => {
  const body = JSON.stringify({ id: 'tx-1', status: 'completed' });

  it('accepts a valid t/v1 signature made with the shared secret', () => {
    const now = 1_700_000_000;
    const header = buildAnchorCallbackSignature(body, SECRET, now);
    expect(verifyAnchorCallbackSignature(body, header, SECRET, { now })).toBe(true);
  });

  it('rejects a tampered body', () => {
    const now = 1_700_000_000;
    const header = buildAnchorCallbackSignature(body, SECRET, now);
    expect(
      verifyAnchorCallbackSignature(body.replace('completed', 'refunded'), header, SECRET, {
        now,
      })
    ).toBe(false);
  });

  it('rejects a signature made with the wrong secret', () => {
    const now = 1_700_000_000;
    const header = buildAnchorCallbackSignature(body, 'other-secret', now);
    expect(verifyAnchorCallbackSignature(body, header, SECRET, { now })).toBe(false);
  });

  it('rejects stale timestamps outside the tolerance window', () => {
    const then = 1_700_000_000;
    const header = buildAnchorCallbackSignature(body, SECRET, then);
    expect(
      verifyAnchorCallbackSignature(body, header, SECRET, {
        now: then + 1000,
        toleranceSeconds: 300,
      })
    ).toBe(false);
  });

  it('accepts plain sha256= signatures', () => {
    const digest = computeAnchorCallbackSignature(body, SECRET);
    expect(verifyAnchorCallbackSignature(body, `sha256=${digest}`, SECRET)).toBe(true);
    expect(verifyAnchorCallbackSignature(body, digest, SECRET)).toBe(true);
  });

  it('rejects missing signature or secret', () => {
    expect(verifyAnchorCallbackSignature(body, null, SECRET)).toBe(false);
    expect(verifyAnchorCallbackSignature(body, 'v1=deadbeef', '')).toBe(false);
  });
});

describe('parseAnchorCallback', () => {
  it('parses a flat SEP-24 callback for each supported currency', () => {
    for (const currency of ['NGN', 'KES', 'GHS']) {
      const payload = parseAnchorCallback(
        JSON.stringify({
          id: 'anchor-tx-1',
          status: 'pending_external',
          amount_out: '1000.00',
          external_transaction_id: 'bank-ref-1',
          currency,
          sep: 24,
          account: 'GFARMER',
          message: 'Processing bank transfer',
        })
      );
      expect(payload.id).toBe('anchor-tx-1');
      expect(payload.rawStatus).toBe('pending_external');
      expect(payload.currency).toBe(currency);
      expect(payload.sep).toBe(24);
      expect(payload.amountOut).toBe('1000.00');
      expect(payload.externalTransactionId).toBe('bank-ref-1');
    }
  });

  it('parses a nested SEP-31 transaction wrapper', () => {
    const payload = parseAnchorCallback(
      JSON.stringify({
        transaction: {
          id: 'anchor-tx-2',
          status: 'completed',
          amount_out: '5000',
          stellar_transaction_id: 'stellar-hash',
          currency: 'ngn',
          account: 'GFARMER',
        },
      })
    );
    expect(payload.id).toBe('anchor-tx-2');
    expect(payload.status).toBe('completed');
    expect(payload.stellarTransactionId).toBe('stellar-hash');
    expect(payload.currency).toBe('NGN');
  });

  it('throws when id or status is missing or body is invalid JSON', () => {
    expect(() => parseAnchorCallback('not-json')).toThrow('valid JSON');
    expect(() => parseAnchorCallback(JSON.stringify({ status: 'completed' }))).toThrow(
      'missing transaction id'
    );
    expect(() => parseAnchorCallback(JSON.stringify({ id: 'tx' }))).toThrow('missing status');
  });
});
