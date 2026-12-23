import { describe, expect, it } from 'vitest';
import type { Tree } from '@/lib/types/tree';
import { buildMultiForestPortfolio } from './multi-forest';
import { getSponsorForestPortfolio } from './sponsor-forest-source';

const base: Tree = {
  id: 'one', treeId: 'T1', projectName: 'Forest A', species: 'Teak',
  region: 'Test region', status: 'verified', lat: 12, lng: 8, co2OffsetKgPerYear: 50,
};

describe('multi-forest portfolio', () => {
  it('deduplicates trees and species, and counts active carbon only', () => {
    const result = buildMultiForestPortfolio([
      base,
      { ...base, id: 'two', projectName: 'Forest B' },
      { ...base, id: 'three', status: 'funded', species: 'Neem' },
      { ...base, id: 'four', status: 'failed' },
      { ...base, id: 'five', projectName: 'Forest B' },
      base,
    ], new Map([['one', 80], ['two', 40], ['five', 60], ['four', -1]]));
    expect(result.projects).toHaveLength(2);
    expect(result.projects[0].color).not.toBe(result.projects[1].color);
    expect(result.totals).toEqual({ trees: 5, species: 2, annualCo2Kg: 150, active: 3, pending: 1, failed: 1, observed: 3, averageHealth: 60 });
    expect(result.projects[0].metrics.averageHealth).toBe(80);
    expect(result.projects[1].metrics.averageHealth).toBe(50);
  });

  it('retains unmapped trees and reports missing observations honestly', () => {
    const result = buildMultiForestPortfolio([{ ...base, lat: 0, lng: 0 }]);
    expect(result.totals.trees).toBe(1);
    expect(result.projects[0].trees[0].location).toBeNull();
    expect(result.totals.averageHealth).toBeNull();
    expect(result.totals.observed).toBe(0);
  });

  it('does not assign arbitrary wallets demo trees', () => {
    expect(getSponsorForestPortfolio('unknown').totals.trees).toBe(0);
    expect(getSponsorForestPortfolio('').totals.trees).toBe(0);
    const acme = getSponsorForestPortfolio('GCAWKY2T5OBVWRJZXYY6M7O63H4NPRW5Z2UJV3X7O7WJZL6QT6E342DT');
    expect(acme.projects).toHaveLength(2);
    expect(acme.totals.trees).toBe(2);
    expect(acme.projects.flatMap((project) => project.trees.map((tree) => tree.id)).sort()).toEqual(['tree-001', 'tree-005']);
  });
});
