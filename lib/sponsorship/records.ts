/**
 * Sponsor↔tree attribution shared by the sponsor email features.
 *
 * Follows the repo's deterministic mock-data convention (see
 * `lib/api/sponsor-portfolio.ts`): active sponsors from the admin user roster
 * are matched to planted, non-failed registry trees.
 */

import { mockAdminUsers } from '@/lib/api/mock/adminUsers';
import { getMockTrees } from '@/lib/api/mock/trees';
import type { Tree } from '@/lib/types/tree';

export interface SponsorshipRecord {
  sponsorEmail: string;
  sponsorName: string;
  tree: Tree;
}

/** `'alice.johnson@greenearth.org'` → `'Alice Johnson'` */
export function displayNameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? '';
  const words = local.split(/[._\-+]/).filter(Boolean);
  if (words.length === 0) return 'Sponsor';
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** How many trees each sponsor holds in the demo attribution (1–3). */
const TREES_PER_SPONSOR_MIN = 1;
const TREES_PER_SPONSOR_SPREAD = 3;

/**
 * Deterministically attribute planted, non-failed registry trees to each
 * active sponsor. Duplicate (sponsor, tree) pairs are avoided.
 */
export function buildSponsorshipRecords(): SponsorshipRecord[] {
  const registry = getMockTrees().filter(
    (tree) => Boolean(tree.plantedAt) && tree.status !== 'failed'
  );
  const records: SponsorshipRecord[] = [];
  const seen = new Set<string>();

  for (const user of mockAdminUsers) {
    if (user.status !== 'Active') continue;
    const hash = hashString(user.email);
    const count = TREES_PER_SPONSOR_MIN + (hash % TREES_PER_SPONSOR_SPREAD);
    const sponsorName = displayNameFromEmail(user.email);

    for (let i = 0; i < count && registry.length > 0; i++) {
      const tree = registry[(hash + i) % registry.length];
      const key = `${user.email}|${tree.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      records.push({ sponsorEmail: user.email, sponsorName, tree });
    }
  }

  return records;
}
