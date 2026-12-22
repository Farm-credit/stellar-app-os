import { getMockTrees } from '@/lib/api/mock/trees';
import { getSponsorProfile } from '@/lib/api/sponsor-profile';
import { getTreeHealthSummary } from '@/lib/tree-health/store';
import { buildMultiForestPortfolio } from './multi-forest';

/** Demo registry adapter: never infer ownership from a wallet hash. */
export function getSponsorForestPortfolio(address: string) {
  const sponsor = address.trim();
  const profile = sponsor ? getSponsorProfile(sponsor) : undefined;
  const trees = sponsor ? getMockTrees().filter((tree) =>
    tree.nftOwner
      ? tree.nftOwner === sponsor
      : Boolean(profile?.name && tree.sponsorName === profile.name)
  ) : [];
  const scores = new Map<string, number>();
  for (const tree of trees) {
    if (tree.status === 'funded') continue;
    const summary = getTreeHealthSummary(tree.id);
    if (summary.latestObservation) scores.set(tree.id, summary.currentScore);
  }
  return buildMultiForestPortfolio(trees, scores);
}
