import { NextResponse } from 'next/server';
import { getMockMarketplaceListings } from '@/lib/api/mock/marketplaceListings';
import {
  getPublishedListings,
  mergeMarketplaceListingInventory,
  mergePublishedListings,
} from '@/lib/api/marketplace';
import type {
  FundingStatus,
  MarketplaceListResponse,
  ProjectType,
  SortOption,
} from '@/lib/types/marketplace';
import { MARKETPLACE_NO_STORE_HEADERS } from '@/lib/marketplace/purchase-http';

export const runtime = 'nodejs';

const PROJECT_TYPES: ProjectType[] = [
  'Reforestation',
  'Renewable Energy',
  'Mangrove Restoration',
  'Sustainable Agriculture',
];

const FUNDING_STATUSES: FundingStatus[] = ['Open', 'Closing Soon', 'Fully Funded'];

const SORT_OPTIONS: SortOption[] = [
  'price-asc',
  'price-desc',
  'date-newest',
  'date-oldest',
  'alphabetical',
  'funded',
  'ending-soon',
];

function parsePositiveInt(value: string | null): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const page = parsePositiveInt(searchParams.get('page')) ?? 1;
  const typeParam = searchParams.get('projectType') ?? searchParams.get('type');
  const projectType = PROJECT_TYPES.includes(typeParam as ProjectType)
    ? (typeParam as ProjectType)
    : null;
  const fundingParam = searchParams.get('fundingStatus');
  const fundingStatus = FUNDING_STATUSES.includes(fundingParam as FundingStatus)
    ? (fundingParam as FundingStatus)
    : null;
  const sortParam = searchParams.get('sortBy') ?? searchParams.get('sort');
  const sortBy = SORT_OPTIONS.includes(sortParam as SortOption)
    ? (sortParam as SortOption)
    : 'date-newest';
  const searchQuery = searchParams.get('search') ?? searchParams.get('q') ?? '';
  const location = searchParams.get('location') || null;

  try {
    const response: MarketplaceListResponse = getMockMarketplaceListings({
      page,
      projectType,
      fundingStatus,
      sortBy,
      searchQuery,
      location,
    });
    response.listings = mergeMarketplaceListingInventory(response.listings);

    const published = await getPublishedListings();
    if (published.length > 0 && !projectType && !fundingStatus && !searchQuery && !location) {
      const merged = mergePublishedListings(response.listings, published).slice(0, 9);
      response.listings = merged;
      response.pagination = {
        ...response.pagination,
        totalListings: Math.max(response.pagination.totalListings, published.length),
      };
    }

    return NextResponse.json(response, { headers: MARKETPLACE_NO_STORE_HEADERS });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'Unable to load marketplace listings.',
      },
      { status: 500, headers: MARKETPLACE_NO_STORE_HEADERS }
    );
  }
}
