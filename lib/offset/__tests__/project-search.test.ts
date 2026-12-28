import { describe, expect, it } from 'vitest';
import { parseOffsetProjectSearchParams, searchOffsetProjects } from '../project-search';
import { mockCarbonProjects } from '@/lib/api/mock/carbonProjects';

const pool = { query: () => Promise.reject(new Error('unused')) } as never;

function search(qs: string) {
  return searchOffsetProjects(pool, parseOffsetProjectSearchParams(new URLSearchParams(qs)));
}

describe('offset project search', () => {
  it('returns every project when no filters are given', async () => {
    expect(await search('')).toHaveLength(mockCarbonProjects.length);
  });

  it('filters by project type', async () => {
    const results = await search('projectType=Mangrove Restoration');
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((p) => p.projectType === 'Mangrove Restoration')).toBe(true);
  });

  it('filters by location substring, case-insensitively', async () => {
    const results = await search('location=indonesia');
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((p) => /indonesia/i.test(p.location))).toBe(true);
  });

  it('filters by certification standard', async () => {
    const results = await search('certificationStandard=gold standard');
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((p) => /gold standard/i.test(p.certificationStandard))).toBe(true);
  });

  it('filters by price range', async () => {
    const results = await search('minPrice=40&maxPrice=50');
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((p) => p.price >= 40 && p.price <= 50)).toBe(true);
  });

  it('matches the canonical biodiversity co-benefit', async () => {
    const results = await search('coBenefits=biodiversity');
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((p) => p.coBenefits.some((b) => /biodiversity|wildlife/i.test(b)))).toBe(
      true
    );
  });

  it('requires all listed co-benefits to match', async () => {
    const either = await search('coBenefits=biodiversity');
    const both = await search('coBenefits=biodiversity,fisheries');
    expect(both.length).toBeLessThan(either.length);
    expect(both.length).toBeGreaterThan(0);
  });

  it('combines filters', async () => {
    const results = await search('projectType=Reforestation&coBenefits=biodiversity&maxPrice=100');
    expect(results.every((p) => p.projectType === 'Reforestation')).toBe(true);
  });

  it('returns nothing for a co-benefit no project offers', async () => {
    expect(await search('coBenefits=teleportation')).toEqual([]);
  });

  it('rejects invalid prices and inverted ranges', () => {
    expect(() => parseOffsetProjectSearchParams(new URLSearchParams('minPrice=abc'))).toThrow(
      /minPrice must be/
    );
    expect(() => parseOffsetProjectSearchParams(new URLSearchParams('maxPrice=-1'))).toThrow(
      /maxPrice must be/
    );
    expect(() =>
      parseOffsetProjectSearchParams(new URLSearchParams('minPrice=90&maxPrice=10'))
    ).toThrow(/less than or equal/);
  });

  it('treats a price of 0 as a real bound', () => {
    expect(parseOffsetProjectSearchParams(new URLSearchParams('minPrice=0')).minPrice).toBe(0);
  });
});
