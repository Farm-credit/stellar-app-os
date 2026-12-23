import { describe, expect, it } from 'vitest';
import { GET } from './route';

async function getJson(query = ''): Promise<{
  listings: Array<Record<string, unknown>>;
  pagination: { currentPage: number; totalPages: number; totalListings: number };
  projectTypes: string[];
  locations: string[];
  fundingStatuses: string[];
}> {
  const response = await GET(new Request(`http://localhost/api/marketplace/listings${query}`));
  expect(response.status).toBe(200);
  return (await response.json()) as never;
}

describe('GET /api/marketplace/listings', () => {
  it('returns all active listings with options and pagination', async () => {
    const body = await getJson();
    expect(body.listings).toHaveLength(9);
    expect(body.pagination.totalListings).toBe(12);
    expect(body.pagination.totalPages).toBe(2);
    expect(body.projectTypes).toContain('Reforestation');
    expect(body.fundingStatuses).toContain('Open');
  });

  it('filters by category, location and funding status', async () => {
    const byType = await getJson('?type=Reforestation');
    expect(byType.listings.length).toBeGreaterThan(0);
    expect(byType.listings.every((l) => l.projectType === 'Reforestation')).toBe(true);

    const byLocation = await getJson('?region=Brazil%2C%20Amazon%20Basin');
    expect(byLocation.listings).toHaveLength(2);

    const byStatus = await getJson('?fundingStatus=Closing%20Soon');
    expect(byStatus.listings.every((l) => l.fundingStatus === 'Closing Soon')).toBe(true);
  });

  it('sorts by newest, most funded, ending soon and alphabetical', async () => {
    const newest = await getJson('?sort=date-newest');
    const dates = newest.listings.map((l) => Date.parse(String(l.listedAt)));
    expect(dates).toEqual([...dates].sort((a, b) => b - a));

    const funded = await getJson('?sort=funded');
    expect(funded.listings[0].fundingStatus).toBe('Fully Funded');

    const endingSoon = await getJson('?sort=ending-soon');
    const ends = endingSoon.listings.map((l) => Date.parse(String(l.endsAt ?? l.closingAt)));
    expect(ends).toEqual([...ends].sort((a, b) => a - b));

    const alphabetical = await getJson('?sort=alphabetical');
    const names = alphabetical.listings.map((l) => String(l.projectName).toLowerCase());
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  it('returns an empty list and an empty state when nothing matches', async () => {
    const body = await getJson('?search=no-such-project-xyz');
    expect(body.listings).toEqual([]);
    expect(body.pagination.totalListings).toBe(0);
  });

  it('ignores invalid query params instead of failing', async () => {
    const body = await getJson('?type=Bogus&sort=wrong&page=abc&priceMin=-1&vintageMin=1800');
    expect(body.listings).toHaveLength(9);
    expect(body.pagination.currentPage).toBe(1);
  });

  it('paginates results', async () => {
    const second = await getJson('?page=2');
    expect(second.listings).toHaveLength(3);
    expect(second.pagination.currentPage).toBe(2);
  });
});
