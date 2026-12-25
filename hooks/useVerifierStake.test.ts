import { describe, expect, it } from 'vitest';
import {
  __testHelpers,
  computeEffectiveApyBps,
  computeEstimatedAnnualRewards,
  computeRemainingLockupMs,
  formatUnits,
  parseStakeLockup,
  parseUnbondings,
  parseVerifierStake,
  toStroops,
} from './useVerifierStake';

describe('useVerifierStake helpers', () => {
  it('formats base units with 7 decimals into decimal strings', () => {
    expect(formatUnits(0n)).toBe('0');
    expect(formatUnits(10_000_000n)).toBe('1');
    expect(formatUnits(15_000_000_000n)).toBe('1500');
    expect(formatUnits(1_234_567n)).toBe('0.1234567');
  });

  it('parses decimal amounts into base units', () => {
    expect(toStroops('1')).toBe(10_000_000n);
    expect(toStroops('1.5')).toBe(15_000_000n);
    expect(toStroops('1500')).toBe(15_000_000_000n);
    expect(__testHelpers.toStroops('0.0000001')).toBe(1n);
  });

  it('rejects malformed amounts', () => {
    expect(() => toStroops('abc')).toThrow(/invalid amount/i);
    expect(() => toStroops('1.12345678')).toThrow(/invalid amount/i);
    expect(() => toStroops('-5')).toThrow(/invalid amount/i);
  });

  it('parses a VerifierStake struct from snake_case contract fields', () => {
    expect(
      parseVerifierStake({
        verifier: 'GABC',
        token: 'CABC',
        amount: 15_000_000_000n,
        staked_at: 1_700_000_000n,
        slashed: 0n,
        slashed_to_buffer_pool: 0n,
      })
    ).toEqual({
      amount: '1500',
      stakedAt: 1_700_000_000,
      slashed: '0',
    });
  });

  it('returns null when there is no stake or lockup', () => {
    expect(parseVerifierStake(null)).toBeNull();
    expect(parseVerifierStake(undefined)).toBeNull();
    expect(parseStakeLockup(null)).toBeNull();
    expect(parseStakeLockup({ amount: 0n })).toBeNull();
  });

  it('parses a StakeLockup struct', () => {
    expect(
      parseStakeLockup({
        verifier: 'GABC',
        amount: 5_000_000_000n,
        locked_at: 100,
        unlock_at: 1000,
      })
    ).toEqual({
      amount: '500',
      lockedAt: 100,
      unlockAt: 1000,
    });
  });

  it('parses unbonding entries and ignores empty or malformed ones', () => {
    expect(
      parseUnbondings([
        { amount: 15_000_000_000n, completion_time: 1_700_000_000n },
        { amount: 0n, completion_time: 1_700_000_000n },
        { amount: 1_000_000n, completion_time: 0n },
        null,
      ])
    ).toEqual([{ amount: '1500', completionTime: 1_700_000_000 }]);
    expect(parseUnbondings(undefined)).toEqual([]);
  });

  it('computes remaining lockup time in milliseconds', () => {
    expect(computeRemainingLockupMs(null)).toBe(0);
    expect(computeRemainingLockupMs(1000, 900_000)).toBe(100_000);
    expect(computeRemainingLockupMs(1000, 1_000_000)).toBe(0);
    expect(computeRemainingLockupMs(1000, 2_000_000)).toBe(0);
  });

  it('derives effective APY from the contract reward multiplier', () => {
    expect(computeEffectiveApyBps(10_000)).toBe(1250);
    expect(computeEffectiveApyBps(25_000)).toBe(3125);
    expect(computeEffectiveApyBps(15_000)).toBe(1875);
    expect(computeEffectiveApyBps(0)).toBe(1250);
  });

  it('estimates annual rewards from stake amount and APY', () => {
    expect(computeEstimatedAnnualRewards('1500', 1250)).toBe('187.5');
    expect(computeEstimatedAnnualRewards('1000', 3125)).toBe('312.5');
    expect(computeEstimatedAnnualRewards('0', 1250)).toBe('0');
    expect(computeEstimatedAnnualRewards('bad', 1250)).toBe('0');
  });
});
