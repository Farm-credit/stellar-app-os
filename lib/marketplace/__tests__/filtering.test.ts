import { describe, expect, it } from 'vitest';
import {
  filterAndSortMarketplaceListings,
  matchesMarketplaceFilters,
  paginateMarketplaceListings,
  sortMarketplaceListings,
} from '@/lib/marketplace/filtering';
import { mockListings } from '@/lib/api/mock/marketplaceListings';

const active = mockListings.filter((listing) => listing.isActive);

describe('matchesMarketplaceFilters', () => {
  it('filters by category, location and funding status', () => {
    const reforestation = filterAndSortMarketplaceListings(active, { type: 'Reforestation' });
    expect(reforestation.length).toBeGreaterThan(0);
    expect(reforestation.every((listing) => listing.projectType === 'Reforestation')).toBe(true);

    const brazil = filterAndSortMarketplaceListings(active, {
      location: 'Brazil, Amazon Basin',
    });
    expect(brazil.length).toBe(2);
    expect(brazil.every((listing) => listing.location === 'Brazil, Amazon Basin')).toBe(true);

    const open = filterAndSortMarketplaceListings(active, { fundingStatus: 'Open' });
    expect(open.every((listing) => listing.fundingStatus === 'Open')).toBe(true);
  });

  it('filters by listing kind, price range, vintage range and search', () => {
    const auctions = filterAndSortMarketplaceListings(active, { kind: 'auction' });
    expect(auctions.length).toBe(2);
    expect(auctions.every((listing) => listing.listingKind === 'auction')).toBe(true);

    const priced = filterAndSortMarketplaceListings(active, { priceMin: 40, priceMax: 45 });
    expect(priced.every((listing) => listing.pricePerTon >= 40 && listing.pricePerTon <= 45)).toBe(
      true
    );

    const vintage = filterAndSortMarketplaceListings(active, { vintageMin: 2024 });
    expect(vintage.every((listing) => listing.vintageYear >= 2024)).toBe(true);

    const search = filterAndSortMarketplaceListings(active, { search: 'kenya' });
    expect(search).toHaveLength(1);
    expect(search[0].location).toContain('Kenya');
  });

  it('filters by region, species and methodology', () => {
    expect(
      filterAndSortMarketplaceListings(active, { regions: ['Southeast Asia'] }).every((listing) =>
        (listing.region ?? listing.location).includes('Southeast Asia')
      )
    ).toBe(true);

    const species = filterAndSortMarketplaceListings(active, { species: ['Rhizophora'] });
    expect(species).toHaveLength(1);
    expect(species[0].species).toBe('Rhizophora');

    const methodology = filterAndSortMarketplaceListings(active, { methodologies: ['ACM0002'] });
    expect(methodology.length).toBeGreaterThan(0);
    expect(methodology.every((listing) => listing.methodology === 'ACM0002')).toBe(true);
  });

  it('returns an empty list when no listings match', () => {
    expect(matchesMarketplaceFilters(active[0], { search: 'no-such-project-xyz' })).toBe(false);
    expect(filterAndSortMarketplaceListings(active, { priceMin: 9999 })).toEqual([]);
  });
});

describe('sortMarketplaceListings', () => {
  it('sorts newest first by default', () => {
    const sorted = sortMarketplaceListings(active, 'date-newest');
    for (let i = 1; i < sorted.length; i += 1) {
      expect(Date.parse(sorted[i - 1].listedAt)).toBeGreaterThanOrEqual(
        Date.parse(sorted[i].listedAt)
      );
    }
  });

  it('sorts most funded first', () => {
    const sorted = sortMarketplaceListings(active, 'funded');
    expect(sorted[0].fundingStatus).toBe('Fully Funded');
  });

  it('sorts ending soon first', () => {
    const sorted = sortMarketplaceListings(active, 'ending-soon');
    for (let i = 1; i < sorted.length; i += 1) {
      expect(Date.parse(sorted[i - 1].endsAt ?? sorted[i - 1].closingAt)).toBeLessThanOrEqual(
        Date.parse(sorted[i].endsAt ?? sorted[i].closingAt)
      );
    }
  });

  it('sorts alphabetically', () => {
    const sorted = sortMarketplaceListings(active, 'alphabetical');
    const names = sorted.map((listing) => listing.projectName.toLowerCase());
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  it('does not mutate the input array', () => {
    const original = active.map((listing) => listing.id);
    sortMarketplaceListings(active, 'price-asc');
    expect(active.map((listing) => listing.id)).toEqual(original);
  });
});

describe('paginateMarketplaceListings', () => {
  it('slices pages and reports totals', () => {
    const items = [1, 2, 3, 4, 5];
    const second = paginateMarketplaceListings(items, 2, 2);
    expect(second.items).toEqual([3, 4]);
    expect(second.pagination).toEqual({
      currentPage: 2,
      totalPages: 3,
      totalListings: 5,
      listingsPerPage: 2,
    });
  });

  it('clamps out-of-range pages and handles an empty result', () => {
    expect(paginateMarketplaceListings([1, 2], 99, 2).pagination.currentPage).toBe(1);
    expect(paginateMarketplaceListings([], 1, 9).pagination).toEqual({
      currentPage: 1,
      totalPages: 1,
      totalListings: 0,
      listingsPerPage: 9,
    });
  });
});
