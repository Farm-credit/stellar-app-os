/**
 * Steward portfolio service — public wallet portfolios.
 *
 * Builds the public planting portfolio for a steward's Stellar wallet from
 * the shared sponsor profile and mock tree registry, mirroring how the
 * sponsor profile page derives its data so both views stay consistent.
 */

import { getSponsorProfile } from '@/lib/api/sponsor-profile';
import { getSponsorPortfolio } from '@/lib/api/sponsor-portfolio';
import { calculateSocialImpactScore } from '@/lib/impact/social-impact-score';
import type { SponsorTreeEntry } from '@/lib/types/sponsor-portfolio';

const STELLAR_PUBLIC_KEY_REGEX = /^G[A-Z2-7]{55}$/;

export interface StewardSpeciesEntry {
  species: string;
  count: number;
}

export interface StewardImpactScore {
  tier: string;
  totalScore: number;
  maxScore: number;
}

export interface StewardPortfolio {
  address: string;
  name: string | null;
  trees: SponsorTreeEntry[];
  species: StewardSpeciesEntry[];
  co2OffsetTonnes: number;
  impactScore: StewardImpactScore;
}

/** A steward wallet must be a well-formed Stellar public key (G…, 56 chars). */
export function isValidStewardWallet(wallet: string): boolean {
  return STELLAR_PUBLIC_KEY_REGEX.test(wallet);
}

/**
 * Resolves the public portfolio for a steward wallet. Throws when no profile
 * exists for the wallet so the route's error boundary can surface the failure.
 */
// eslint-disable-next-line require-await -- async contract for `await` callers; data resolves synchronously from mocks
export async function getStewardPortfolio(wallet: string): Promise<StewardPortfolio> {
  const profile = getSponsorProfile(wallet);
  if (!profile) throw new Error('Steward portfolio not found');

  const { forest, plantingHistory } = getSponsorPortfolio(profile.address, {
    totalTrees: profile.totalTrees,
    totalCo2OffsetTonnes: profile.co2Offset,
  });

  const earliestPlantedAt =
    plantingHistory.length > 0 ? plantingHistory[plantingHistory.length - 1].plantedAt : undefined;
  const score = calculateSocialImpactScore({
    treesFunded: profile.totalTrees,
    speciesCount: forest.totalSpecies,
    regionsCount: forest.totalRegions,
    firstPlantedAt: earliestPlantedAt,
  });

  return {
    address: profile.address,
    name: profile.name ?? null,
    trees: plantingHistory,
    species: forest.speciesBreakdown,
    co2OffsetTonnes: forest.totalCo2OffsetTonnes,
    impactScore: {
      tier: score.tier,
      totalScore: score.totalScore,
      maxScore: score.maxScore,
    },
  };
}
