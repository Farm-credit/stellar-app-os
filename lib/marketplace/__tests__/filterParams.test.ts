import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MARKETPLACE_FILTER_STATE,
  countActiveFilters,
  normalizeMarketplacePage,
  normalizeMarketplaceSort,
  parseMarketplaceFilters,
  serializeMarketplaceFilters,
} from '@/lib/marketplace/filterParams';

describe('parseMarketplaceFilters', () => {
  it('returns defaults for empty params', () => {
    expect(parseMarketplaceFilters(new URLSearchParams())).toEqual(
      DEFAULT_MARKETPLACE_FILTER_STATE
    );
  });

  it('parses valid filters from URL search params', () => {
    const params = new URLSearchParams({
      type: 'Reforestation',
      fundingStatus: 'Open',
      certification: 'organic',
      kind: 'auction',
      provider: 'verra',
      vintageMin: '2021',
      vintageMax: '2024',
      priceMin: '10',
      priceMax: '50',
      region: 'Brazil, Amazon Basin',
      species: 'Rhizophora',
      methodology: 'VM0007',
    });
    params.append('region', 'Europe');
    params.append('species', 'Mangrove');

    const parsed = parseMarketplaceFilters(params);
    expect(parsed.type).toBe('Reforestation');
    expect(parsed.fundingStatus).toBe('Open');
    expect(parsed.certification).toBe('organic');
    expect(parsed.kind).toBe('auction');
    expect(parsed.provider).toBe('verra');
    expect(parsed.vintageMin).toBe(2021);
    expect(parsed.vintageMax).toBe(2024);
    expect(parsed.priceMin).toBe(10);
    expect(parsed.priceMax).toBe(50);
    expect(parsed.regions).toEqual(['Brazil, Amazon Basin', 'Europe']);
    expect(parsed.species).toEqual(['Rhizophora', 'Mangrove']);
    expect(parsed.methodologies).toEqual(['VM0007']);
  });

  it('ignores invalid values and de-duplicates multi-value params', () => {
    const params = new URLSearchParams({
      type: 'Unknown',
      fundingStatus: 'Maybe',
      certification: 'not-real',
      kind: 'weird',
      provider: 'other',
      vintageMin: '1999',
      vintageMax: '2022.5',
      priceMin: '-5',
      priceMax: 'abc',
    });
    params.append('region', ' Brazil ');
    params.append('region', 'brazil');

    const parsed = parseMarketplaceFilters(params);
    expect(parsed).toEqual({ ...DEFAULT_MARKETPLACE_FILTER_STATE, regions: ['Brazil'] });
  });

  it('applies overrides after parsing', () => {
    const params = new URLSearchParams({ type: 'Other' });
    const parsed = parseMarketplaceFilters(params, { type: 'Renewable Energy' });
    expect(parsed.type).toBe('Renewable Energy');
  });
});

describe('serializeMarketplaceFilters', () => {
  it('writes only present values and never duplicates keys', () => {
    const params = new URLSearchParams('region=old&page=2');
    serializeMarketplaceFilters(
      {
        type: 'Reforestation',
        kind: 'fixed',
        regions: ['Brazil', 'Peru'],
        priceMin: 12,
        priceMax: null,
      },
      params
    );

    expect(params.get('page')).toBe('2');
    expect(params.get('type')).toBe('Reforestation');
    expect(params.get('kind')).toBe('fixed');
    expect(params.getAll('region')).toEqual(['Brazil', 'Peru']);
    expect(params.get('priceMin')).toBe('12');
    expect(params.has('priceMax')).toBe(false);
  });

  it('removes keys that are cleared', () => {
    const params = new URLSearchParams('type=Other&region=Brazil');
    serializeMarketplaceFilters({ type: null, regions: [] }, params);
    expect(params.has('type')).toBe(false);
    expect(params.has('region')).toBe(false);
  });

  it('round-trips through parse and serialize', () => {
    const original = {
      ...DEFAULT_MARKETPLACE_FILTER_STATE,
      type: 'Mangrove Restoration' as const,
      fundingStatus: 'Closing Soon' as const,
      certification: 'fair_trade' as const,
      kind: 'auction' as const,
      provider: 'gold-standard' as const,
      vintageMin: 2022,
      vintageMax: 2023,
      regions: ['Southeast Asia'],
      species: ['Rhizophora'],
      methodologies: ['VM0007'],
      priceMin: 20,
      priceMax: 55,
    };
    const serialized = serializeMarketplaceFilters(original, new URLSearchParams());
    expect(parseMarketplaceFilters(serialized)).toEqual(original);
  });
});

describe('helpers', () => {
  it('counts active filters', () => {
    expect(countActiveFilters(DEFAULT_MARKETPLACE_FILTER_STATE)).toBe(0);
    expect(
      countActiveFilters({
        ...DEFAULT_MARKETPLACE_FILTER_STATE,
        type: 'Reforestation',
        regions: ['Brazil'],
        priceMin: 5,
      })
    ).toBe(3);
  });

  it('normalizes sort and page values', () => {
    expect(normalizeMarketplaceSort('funded')).toBe('funded');
    expect(normalizeMarketplaceSort('bogus')).toBe('date-newest');
    expect(normalizeMarketplaceSort(null)).toBe('date-newest');
    expect(normalizeMarketplacePage('3')).toBe(3);
    expect(normalizeMarketplacePage('0')).toBe(1);
    expect(normalizeMarketplacePage('abc')).toBe(1);
  });
});
