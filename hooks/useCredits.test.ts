import { describe, expect, it } from 'vitest';
import { __testHelpers, formatBaseUnits, parseClaimableCredits, toBaseUnits } from './useCredits';

const { toBaseUnits: toBase, formatBaseUnits: fromBase } = __testHelpers;

describe('useCredits helpers', () => {
  it('converts base units with 7 decimals to human-readable strings', () => {
    expect(formatBaseUnits(0n)).toBe('0');
    expect(formatBaseUnits(10_000_000n)).toBe('1');
    expect(formatBaseUnits(15_000_000n)).toBe('1.5');
    expect(formatBaseUnits(1_234_567n)).toBe('0.1234567');
    expect(formatBaseUnits('15000000000')).toBe('1500');
  });

  it('converts decimal amounts to base units', () => {
    expect(toBaseUnits('1')).toBe(10_000_000n);
    expect(toBaseUnits('1.5')).toBe(15_000_000n);
    expect(toBaseUnits('0.0000001')).toBe(1n);
    expect(toBaseUnits('1500')).toBe(15_000_000_000n);
  });

  it('rejects malformed amounts', () => {
    expect(() => toBaseUnits('abc')).toThrow(/invalid amount/i);
    expect(() => toBaseUnits('1.12345678')).toThrow(/invalid amount/i);
    expect(() => toBaseUnits('-5')).toThrow(/invalid amount/i);
  });

  it('parses tuple-shaped claimable credits', () => {
    expect(parseClaimableCredits([15_000_000_000n, 35_000_000_000n, 50_000_000_000n])).toEqual({
      unlocked: '1500',
      pending: '3500',
      totalClaimed: '5000',
    });
  });

  it('parses object-shaped claimable credits with currency', () => {
    expect(
      parseClaimableCredits({
        unlocked: 10_000_000n,
        pending: 0n,
        total_claimed: 20_000_000n,
        currency: 'CARBON',
      })
    ).toEqual({
      unlocked: '1',
      pending: '0',
      totalClaimed: '2',
      currency: 'CARBON',
    });
  });

  it('defaults to zero credits for unexpected payloads', () => {
    expect(parseClaimableCredits(null)).toEqual({
      unlocked: '0',
      pending: '0',
      totalClaimed: '0',
    });
  });

  it('round-trips through the test helper exports', () => {
    expect(fromBase(toBase('42.25'))).toBe('42.25');
  });
});
