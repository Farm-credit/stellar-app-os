import { describe, expect, it } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';
import {
  MAX_PAYOUT_DESTINATIONS,
  payoutConfigurationSchema,
} from '@/lib/marketplace/payout-wallets/schema';

const a = Keypair.random().publicKey();
const b = Keypair.random().publicKey();
const c = Keypair.random().publicKey();

describe('payoutConfigurationSchema (#2007)', () => {
  it('accepts a single 100% destination', () => {
    const parsed = payoutConfigurationSchema.safeParse({
      mode: 'split',
      destinations: [{ address: a, percentage: 100 }],
      multisig: null,
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts a percentage split that sums to 100', () => {
    const parsed = payoutConfigurationSchema.safeParse({
      mode: 'split',
      destinations: [
        { address: a, percentage: 60, label: 'Treasury' },
        { address: b, percentage: 40 },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects splits that do not sum to 100', () => {
    const parsed = payoutConfigurationSchema.safeParse({
      mode: 'split',
      destinations: [
        { address: a, percentage: 70 },
        { address: b, percentage: 20 },
      ],
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.message).toContain('add up to 100%');
    }
  });

  it('rejects zero or negative percentages and more than 100', () => {
    expect(
      payoutConfigurationSchema.safeParse({
        mode: 'split',
        destinations: [{ address: a, percentage: 0 }],
      }).success
    ).toBe(false);
    expect(
      payoutConfigurationSchema.safeParse({
        mode: 'split',
        destinations: [{ address: a, percentage: 120 }],
      }).success
    ).toBe(false);
  });

  it('rejects duplicate payout addresses', () => {
    const parsed = payoutConfigurationSchema.safeParse({
      mode: 'split',
      destinations: [
        { address: a, percentage: 50 },
        { address: a, percentage: 50 },
      ],
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects invalid Stellar addresses', () => {
    const parsed = payoutConfigurationSchema.safeParse({
      mode: 'split',
      destinations: [{ address: 'not-a-key', percentage: 100 }],
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects an empty destination list and too many destinations', () => {
    expect(payoutConfigurationSchema.safeParse({ mode: 'split', destinations: [] }).success).toBe(
      false
    );

    const tooMany = Array.from({ length: MAX_PAYOUT_DESTINATIONS + 1 }, (_, i) => ({
      address: Keypair.random().publicKey(),
      percentage: i === 0 ? 100 : 0,
    }));
    expect(
      payoutConfigurationSchema.safeParse({ mode: 'split', destinations: tooMany }).success
    ).toBe(false);
  });

  it('accepts a valid multi-sig configuration', () => {
    const parsed = payoutConfigurationSchema.safeParse({
      mode: 'multisig',
      destinations: [{ address: a, percentage: 100 }],
      multisig: {
        threshold: 2,
        signers: [
          { key: b, weight: 1 },
          { key: c, weight: 1 },
        ],
      },
    });
    expect(parsed.success).toBe(true);
  });

  it('requires multi-sig settings in multi-sig mode', () => {
    const parsed = payoutConfigurationSchema.safeParse({
      mode: 'multisig',
      destinations: [{ address: a, percentage: 100 }],
      multisig: null,
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects a threshold above the total signer weight', () => {
    const parsed = payoutConfigurationSchema.safeParse({
      mode: 'multisig',
      destinations: [{ address: a, percentage: 100 }],
      multisig: {
        threshold: 3,
        signers: [
          { key: b, weight: 1 },
          { key: c, weight: 1 },
        ],
      },
    });
    expect(parsed.success).toBe(false);
  });

  it('requires at least two distinct signers', () => {
    expect(
      payoutConfigurationSchema.safeParse({
        mode: 'multisig',
        destinations: [{ address: a, percentage: 100 }],
        multisig: { threshold: 1, signers: [{ key: b, weight: 1 }] },
      }).success
    ).toBe(false);

    expect(
      payoutConfigurationSchema.safeParse({
        mode: 'multisig',
        destinations: [{ address: a, percentage: 100 }],
        multisig: {
          threshold: 2,
          signers: [
            { key: b, weight: 1 },
            { key: b, weight: 1 },
          ],
        },
      }).success
    ).toBe(false);
  });

  it('rejects multi-sig settings in split mode', () => {
    const parsed = payoutConfigurationSchema.safeParse({
      mode: 'split',
      destinations: [{ address: a, percentage: 100 }],
      multisig: {
        threshold: 2,
        signers: [
          { key: b, weight: 1 },
          { key: c, weight: 1 },
        ],
      },
    });
    expect(parsed.success).toBe(false);
  });
});
