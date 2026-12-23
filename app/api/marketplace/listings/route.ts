import { NextResponse } from 'next/server';
import { getAllMockMarketplaceListings } from '@/lib/api/mock/marketplaceListings';
import {
  filterAndSortMarketplaceListings,
  getMarketplaceFilterOptions,
  paginateMarketplaceListings,
  type MarketplaceFilterCriteria,
} from '@/lib/marketplace/filtering';
import {
  MARKETPLACE_PAGE_SIZE,
  normalizeMarketplacePage,
  normalizeMarketplaceSort,
  parseMarketplaceFilters,
} from '@/lib/marketplace/filterParams';

export const runtime = 'nodejs';

/**
 * GET /api/marketplace/listings
 *
 * Returns marketplace listings with server-side filtering, sorting and
 * pagination. Query params mirror the shareable marketplace URL:
 * type, fundingStatus, kind, provider, certification, vintageMin, vintageMax,
 * priceMin, priceMax, region, species, methodology, search, sort, page.
 */
export function GET(request: Request): NextResponse {
  const { searchParams } = new URL(request.url);

  const filterState = parseMarketplaceFilters(searchParams);
  const criteria: MarketplaceFilterCriteria = {
    ...filterState,
    search: searchParams.get('search'),
  };
  const sortBy = normalizeMarketplaceSort(searchParams.get('sort'));
  const page = normalizeMarketplacePage(searchParams.get('page'));

  const allListings = getAllMockMarketplaceListings().filter((listing) => listing.isActive);
  const filtered = filterAndSortMarketplaceListings(allListings, criteria, sortBy);
  const { items, pagination } = paginateMarketplaceListings(filtered, page, MARKETPLACE_PAGE_SIZE);
  const options = getMarketplaceFilterOptions(allListings);

  return NextResponse.json(
    {
      listings: items,
      pagination,
      projectTypes: options.projectTypes,
      locations: options.locations,
      fundingStatuses: options.fundingStatuses,
      regions: options.regions,
      species: options.species,
      methodologies: options.methodologies,
      vintages: options.vintages,
    },
    {
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}
