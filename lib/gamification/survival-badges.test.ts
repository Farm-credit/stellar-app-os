import { describe, expect, it } from 'vitest';
import { getSurvivalBadgeProgress, isSurvivalSummary } from './survival-badges';

describe('survival badges', () => {
  it('keeps all badges locked without assessments', () => {
    const result = getSurvivalBadgeProgress({ survived: 0, assessed: 0 });
    expect(result.rate).toBeNull();
    expect(result.badges.every((badge) => !badge.earned)).toBe(true);
  });

  it('awards titles at the count and rate boundaries', () => {
    expect(
      getSurvivalBadgeProgress({ survived: 7, assessed: 10 }).badges.map((b) => b.earned)
    ).toEqual([true, false, false]);
    expect(
      getSurvivalBadgeProgress({ survived: 10, assessed: 12 }).badges.map((b) => b.earned)
    ).toEqual([true, true, false]);
    expect(
      getSurvivalBadgeProgress({ survived: 100, assessed: 110 }).badges.every((b) => b.earned)
    ).toBe(true);
  });

  it('does not round a rate up to unlock a badge or ignore the count', () => {
    const result = getSurvivalBadgeProgress({ survived: 899, assessed: 1000 });
    expect(result.badges[2].earned).toBe(false);
    expect(getSurvivalBadgeProgress({ survived: 9, assessed: 9 }).badges[1]).toMatchObject({
      earned: false,
      remainingSurvivors: 1,
    });
  });

  it.each([
    null,
    {},
    { survived: 2, assessed: 1 },
    { survived: -1, assessed: 2 },
    { survived: 1.5, assessed: 3 },
    { survived: 0, assessed: Infinity },
  ])('rejects invalid data %s', (value) => {
    expect(isSurvivalSummary(value)).toBe(false);
  });
});
