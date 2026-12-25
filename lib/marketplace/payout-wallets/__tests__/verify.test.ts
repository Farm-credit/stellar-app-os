// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';
import {
  PayoutVerificationError,
  verifyPayoutConfiguration,
} from '@/lib/marketplace/payout-wallets/verify';
import type { PayoutConfiguration } from '@/lib/marketplace/payout-wallets/schema';

const dest = Keypair.random().publicKey();
const signerA = Keypair.random().publicKey();
const signerB = Keypair.random().publicKey();

function mockFetch(accounts: Record<string, unknown>) {
  return ((input: string | URL | Request) => {
    const url = String(input);
    const match = url.match(/\/accounts\/([^/?]+)/);
    const address = match ? decodeURIComponent(match[1]) : '';
    const body = accounts[address];
    if (!body) {
      return Promise.resolve(new Response(JSON.stringify({ status: 404 }), { status: 404 }));
    }
    if (body instanceof Response) return Promise.resolve(body);
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
  }) as typeof fetch;
}

const horizonOptions = (accounts: Record<string, unknown>) => ({
  horizonUrl: 'https://horizon.test',
  fetchImpl: mockFetch(accounts),
});

const splitConfig: PayoutConfiguration = {
  mode: 'split',
  destinations: [{ address: dest, percentage: 100 }],
  multisig: null,
};

describe('verifyPayoutConfiguration (#2007)', () => {
  it('accepts a split when every destination exists on Horizon', async () => {
    const result = await verifyPayoutConfiguration(
      splitConfig,
      horizonOptions({
        [dest]: {
          account_id: dest,
          signers: [{ key: dest, weight: 1, type: 'ed25519_public_key' }],
          thresholds: { low_threshold: 0, med_threshold: 0, high_threshold: 0 },
        },
      })
    );
    expect(result.accounts).toHaveLength(1);
    expect(result.accounts[0].address).toBe(dest);
  });

  it('rejects a destination that Horizon does not know', async () => {
    await expect(verifyPayoutConfiguration(splitConfig, horizonOptions({}))).rejects.toThrow(
      PayoutVerificationError
    );
    await expect(verifyPayoutConfiguration(splitConfig, horizonOptions({}))).rejects.toThrow(
      /not found on Horizon/
    );
  });

  it('rejects when Horizon returns an error status', async () => {
    const fetchImpl = (() =>
      Promise.resolve(new Response('boom', { status: 500 }))) as unknown as typeof fetch;
    await expect(
      verifyPayoutConfiguration(splitConfig, {
        horizonUrl: 'https://horizon.test',
        fetchImpl,
      })
    ).rejects.toThrow(/Horizon lookup failed/);
  });

  it('rejects when no Horizon URL is configured', async () => {
    await expect(
      verifyPayoutConfiguration(splitConfig, {
        horizonUrl: '',
        fetchImpl: mockFetch({}),
      })
    ).rejects.toThrow(/Horizon URL is not configured/);
  });

  it('accepts a valid multi-sig config against Horizon signers and threshold', async () => {
    const config: PayoutConfiguration = {
      mode: 'multisig',
      destinations: [{ address: dest, percentage: 100 }],
      multisig: {
        threshold: 2,
        signers: [
          { key: signerA, weight: 1 },
          { key: signerB, weight: 1 },
        ],
      },
    };
    const result = await verifyPayoutConfiguration(
      config,
      horizonOptions({
        [dest]: {
          account_id: dest,
          signers: [
            { key: dest, weight: 0, type: 'ed25519_public_key' },
            { key: signerA, weight: 1 },
            { key: signerB, weight: 1 },
          ],
          thresholds: { low_threshold: 0, med_threshold: 2, high_threshold: 2 },
        },
      })
    );
    expect(result.accounts).toHaveLength(1);
  });

  it('rejects a configured signer that is not on the Horizon account', async () => {
    const config: PayoutConfiguration = {
      mode: 'multisig',
      destinations: [{ address: dest, percentage: 100 }],
      multisig: {
        threshold: 2,
        signers: [
          { key: signerA, weight: 1 },
          { key: signerB, weight: 1 },
        ],
      },
    };
    await expect(
      verifyPayoutConfiguration(
        config,
        horizonOptions({
          [dest]: {
            account_id: dest,
            signers: [{ key: signerA, weight: 1 }],
            thresholds: { low_threshold: 0, med_threshold: 2, high_threshold: 2 },
          },
        })
      )
    ).rejects.toThrow(/not a signer on account/);
  });

  it('rejects when the Horizon account threshold is below the configured threshold', async () => {
    const config: PayoutConfiguration = {
      mode: 'multisig',
      destinations: [{ address: dest, percentage: 100 }],
      multisig: {
        threshold: 2,
        signers: [
          { key: signerA, weight: 1 },
          { key: signerB, weight: 1 },
        ],
      },
    };
    await expect(
      verifyPayoutConfiguration(
        config,
        horizonOptions({
          [dest]: {
            account_id: dest,
            signers: [
              { key: signerA, weight: 1 },
              { key: signerB, weight: 1 },
            ],
            thresholds: { low_threshold: 0, med_threshold: 1, high_threshold: 1 },
          },
        })
      )
    ).rejects.toThrow(/medium threshold/);
  });

  it('reports every problem when multiple destinations fail', async () => {
    const other = Keypair.random().publicKey();
    const fetchImpl = mockFetch({}) as typeof fetch;
    try {
      await verifyPayoutConfiguration(
        {
          mode: 'split',
          destinations: [
            { address: dest, percentage: 50 },
            { address: other, percentage: 50 },
          ],
        },
        { horizonUrl: 'https://horizon.test', fetchImpl }
      );
      throw new Error('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(PayoutVerificationError);
      expect((error as PayoutVerificationError).errors).toHaveLength(2);
    }
  });
});
