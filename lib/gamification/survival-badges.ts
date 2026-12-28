/** A final outcome is counted once per verified tree. */
export interface SurvivalSummary {
  survived: number;
  assessed: number;
}

export const SURVIVAL_BADGES = [
  { id: 'seedling', name: 'Seedling Guardian', minSurvived: 1, minRate: 70, icon: '🌱' },
  { id: 'grove', name: 'Grove Keeper', minSurvived: 10, minRate: 80, icon: '🌿' },
  { id: 'centurion', name: 'Centurion Forester', minSurvived: 100, minRate: 90, icon: '🌳' },
] as const;

export function isSurvivalSummary(value: unknown): value is SurvivalSummary {
  if (!value || typeof value !== 'object') return false;
  const { survived, assessed } = value as SurvivalSummary;
  return (
    Number.isSafeInteger(survived) &&
    Number.isSafeInteger(assessed) &&
    survived >= 0 &&
    assessed >= survived
  );
}

export function getSurvivalBadgeProgress(summary: SurvivalSummary) {
  if (!isSurvivalSummary(summary)) throw new Error('Invalid survival summary');
  const { survived, assessed } = summary;
  return {
    rate: assessed ? (survived / assessed) * 100 : null,
    badges: SURVIVAL_BADGES.map((badge) => ({
      ...badge,
      // Compare counts before rounding the displayed percentage.
      earned:
        assessed > 0 && survived >= badge.minSurvived && survived * 100 >= assessed * badge.minRate,
      remainingSurvivors: Math.max(0, badge.minSurvived - survived),
    })),
  };
}
