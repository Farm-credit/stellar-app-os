import type {
  MarketplaceListing,
  MarketplaceListResponse,
  ProjectType,
  SortOption,
  FundingStatus,
} from '@/lib/types/marketplace';
import {
  filterAndSortMarketplaceListings,
  getMarketplaceFilterOptions,
  paginateMarketplaceListings,
  type MarketplaceFilterCriteria,
} from '@/lib/marketplace/filtering';
import { MARKETPLACE_PAGE_SIZE } from '@/lib/marketplace/filterParams';

/**
 * Mock marketplace listings data
 * Simulates a secondary market for carbon credits
 */
export const mockListings: MarketplaceListing[] = [
  {
    id: 'listing-001',
    sellerId: 'seller-alice',
    sellerName: 'Alice Green',
    projectName: 'Amazon Rainforest Reforestation',
    projectType: 'Reforestation',
    quantity: 50.5,
    pricePerTon: 42.0,
    totalPrice: 2121.0,
    vintageYear: 2023,
    verificationStatus: 'Gold Standard',
    fundingStatus: 'Open',
    listedAt: '2024-02-15T10:30:00Z',
    closingAt: '2024-03-16T23:59:59Z',
    location: 'Brazil, Amazon Basin',
    region: 'South America',
    species: 'Swietenia macrophylla',
    methodology: 'VM0007',
    certificationProvider: 'gold-standard',
    isActive: true,
    listingKind: 'fixed',
  },
  {
    id: 'listing-002',
    sellerId: 'seller-bob',
    sellerName: 'Bob Martinez',
    projectName: 'Wind Energy Farm - Texas',
    projectType: 'Renewable Energy',
    quantity: 100.0,
    pricePerTon: 35.5,
    totalPrice: 3550.0,
    vintageYear: 2024,
    verificationStatus: 'Verra (VCS)',
    fundingStatus: 'Open',
    listedAt: '2024-02-18T14:20:00Z',
    closingAt: '2024-03-12T23:59:59Z',
    location: 'Texas, USA',
    region: 'North America',
    methodology: 'ACM0002',
    certificationProvider: 'verra',
    isActive: true,
    listingKind: 'fixed',
  },
  {
    id: 'listing-003',
    sellerId: 'seller-carol',
    sellerName: 'Carol Chen',
    projectName: 'Mangrove Restoration - Indonesia',
    projectType: 'Mangrove Restoration',
    quantity: 75.25,
    pricePerTon: 52.0,
    totalPrice: 3913.0,
    vintageYear: 2024,
    verificationStatus: 'Plan Vivo',
    fundingStatus: 'Closing Soon',
    listedAt: '2024-02-20T09:15:00Z',
    closingAt: '2024-03-05T23:59:59Z',
    location: 'Indonesia, Coastal Regions',
    region: 'Southeast Asia',
    species: 'Rhizophora',
    methodology: 'VM0007',
    isActive: true,
    listingKind: 'auction',
  },
  {
    id: 'listing-004',
    sellerId: 'seller-david',
    sellerName: 'David Kumar',
    projectName: 'Solar Power Initiative - India',
    projectType: 'Renewable Energy',
    quantity: 120.0,
    pricePerTon: 38.75,
    totalPrice: 4650.0,
    vintageYear: 2023,
    verificationStatus: 'Climate Action Reserve',
    fundingStatus: 'Fully Funded',
    listedAt: '2024-02-10T16:45:00Z',
    closingAt: '2024-02-29T23:59:59Z',
    location: 'Rural India',
    isActive: true,
    listingKind: 'fixed',
  },
  {
    id: 'listing-005',
    sellerId: 'seller-emma',
    sellerName: 'Emma Wilson',
    projectName: 'Sustainable Agriculture - Kenya',
    projectType: 'Sustainable Agriculture',
    quantity: 30.0,
    pricePerTon: 33.0,
    totalPrice: 990.0,
    vintageYear: 2022,
    verificationStatus: 'Gold Standard',
    fundingStatus: 'Open',
    listedAt: '2024-02-22T11:00:00Z',
    closingAt: '2024-04-05T23:59:59Z',
    location: 'Kenya, East Africa',
    region: 'East Africa',
    methodology: 'VM0042',
    certificationProvider: 'gold-standard',
    isActive: true,
    listingKind: 'fixed',
  },
  {
    id: 'listing-006',
    sellerId: 'seller-frank',
    sellerName: "Frank O'Brien",
    projectName: 'Amazon Rainforest Reforestation',
    projectType: 'Reforestation',
    quantity: 85.0,
    pricePerTon: 44.5,
    totalPrice: 3782.5,
    vintageYear: 2023,
    verificationStatus: 'Gold Standard',
    fundingStatus: 'Open',
    listedAt: '2024-02-12T08:30:00Z',
    closingAt: '2024-03-20T23:59:59Z',
    location: 'Brazil, Amazon Basin',
    isActive: true,
    listingKind: 'fixed',
  },
  {
    id: 'listing-007',
    sellerId: 'seller-grace',
    sellerName: 'Grace Tanaka',
    projectName: 'Wind Energy Farm - Scotland',
    projectType: 'Renewable Energy',
    quantity: 60.0,
    pricePerTon: 40.0,
    totalPrice: 2400.0,
    vintageYear: 2024,
    verificationStatus: 'Verra (VCS)',
    fundingStatus: 'Closing Soon',
    listedAt: '2024-02-19T13:20:00Z',
    closingAt: '2024-03-07T23:59:59Z',
    location: 'Scotland, UK',
    region: 'Europe',
    methodology: 'ACM0002',
    isActive: true,
    listingKind: 'auction',
  },
  {
    id: 'listing-008',
    sellerId: 'seller-henry',
    sellerName: 'Henry Patel',
    projectName: 'Mangrove Restoration - Bangladesh',
    projectType: 'Mangrove Restoration',
    quantity: 45.5,
    pricePerTon: 50.0,
    totalPrice: 2275.0,
    vintageYear: 2023,
    verificationStatus: 'Plan Vivo',
    fundingStatus: 'Open',
    listedAt: '2024-02-16T10:10:00Z',
    closingAt: '2024-03-22T23:59:59Z',
    location: 'Bangladesh, Coastal Regions',
    isActive: true,
    listingKind: 'fixed',
  },
  {
    id: 'listing-009',
    sellerId: 'seller-isabel',
    sellerName: 'Isabel Rodriguez',
    projectName: 'Sustainable Agriculture - Peru',
    projectType: 'Sustainable Agriculture',
    quantity: 55.0,
    pricePerTon: 36.0,
    totalPrice: 1980.0,
    vintageYear: 2024,
    verificationStatus: 'Gold Standard',
    fundingStatus: 'Open',
    listedAt: '2024-02-21T15:30:00Z',
    closingAt: '2024-03-25T23:59:59Z',
    location: 'Peru, Andes Region',
    isActive: true,
    listingKind: 'fixed',
  },
  {
    id: 'listing-010',
    sellerId: 'seller-jack',
    sellerName: 'Jack Thompson',
    projectName: 'Solar Power Initiative - Australia',
    projectType: 'Renewable Energy',
    quantity: 95.0,
    pricePerTon: 37.25,
    totalPrice: 3538.75,
    vintageYear: 2024,
    verificationStatus: 'Climate Action Reserve',
    fundingStatus: 'Open',
    listedAt: '2024-02-14T12:00:00Z',
    closingAt: '2024-03-18T23:59:59Z',
    location: 'Queensland, Australia',
    isActive: true,
    listingKind: 'fixed',
  },
  {
    id: 'listing-011',
    sellerId: 'seller-karen',
    sellerName: 'Karen Lee',
    projectName: 'Reforestation - Vietnam',
    projectType: 'Reforestation',
    quantity: 40.0,
    pricePerTon: 41.0,
    totalPrice: 1640.0,
    vintageYear: 2023,
    verificationStatus: 'Verra (VCS)',
    fundingStatus: 'Open',
    listedAt: '2024-02-17T09:45:00Z',
    closingAt: '2024-03-11T23:59:59Z',
    location: 'Vietnam, Central Highlands',
    isActive: true,
    listingKind: 'fixed',
  },
  {
    id: 'listing-012',
    sellerId: 'seller-leo',
    sellerName: 'Leo Nguyen',
    projectName: 'Wind Energy Farm - Denmark',
    projectType: 'Renewable Energy',
    quantity: 110.0,
    pricePerTon: 39.0,
    totalPrice: 4290.0,
    vintageYear: 2024,
    verificationStatus: 'Gold Standard',
    fundingStatus: 'Fully Funded',
    listedAt: '2024-02-13T14:15:00Z',
    closingAt: '2024-03-02T23:59:59Z',
    location: 'Denmark, North Sea',
    isActive: true,
    listingKind: 'fixed',
  },
];

const DEFAULT_FUNDING_STATUSES: FundingStatus[] = ['Open', 'Closing Soon', 'Fully Funded'];

export interface MockMarketplaceListingsParams extends MarketplaceFilterCriteria {
  page?: number;
  perPage?: number;
  projectType?: ProjectType | null;
  sortBy?: SortOption;
  searchQuery?: string;
  location?: string | null;
}

/**
 * Fetches marketplace listings with filtering, sorting, and pagination.
 * This is a mock implementation that simulates server-side data processing.
 */
export function getMockMarketplaceListings(
  params: MockMarketplaceListingsParams = {}
): MarketplaceListResponse {
  const page = params.page && params.page > 0 ? Math.floor(params.page) : 1;
  const perPage =
    params.perPage && params.perPage > 0 ? Math.floor(params.perPage) : MARKETPLACE_PAGE_SIZE;
  const sortBy: SortOption = params.sortBy ?? 'date-newest';

  const criteria: MarketplaceFilterCriteria = {
    type: params.projectType ?? params.type ?? null,
    location: params.location ?? null,
    fundingStatus: params.fundingStatus ?? null,
    search: params.searchQuery ?? params.search ?? null,
    certification: params.certification ?? null,
    kind: params.kind ?? null,
    provider: params.provider ?? null,
    vintageMin: params.vintageMin ?? null,
    vintageMax: params.vintageMax ?? null,
    regions: params.regions ?? [],
    species: params.species ?? [],
    methodologies: params.methodologies ?? [],
    priceMin: params.priceMin ?? null,
    priceMax: params.priceMax ?? null,
  };

  const activeListings = mockListings.filter((listing) => listing.isActive);
  const filtered = filterAndSortMarketplaceListings(activeListings, criteria, sortBy);
  const { items, pagination } = paginateMarketplaceListings(filtered, page, perPage);
  const options = getMarketplaceFilterOptions(activeListings);

  return {
    listings: items,
    pagination,
    projectTypes: options.projectTypes,
    locations: options.locations,
    fundingStatuses:
      options.fundingStatuses.length > 0 ? options.fundingStatuses : DEFAULT_FUNDING_STATUSES,
  };
}

/** Returns a copy of the full mock listing catalogue (used by the API route). */
export function getAllMockMarketplaceListings(): MarketplaceListing[] {
  return mockListings.map((listing) => ({ ...listing }));
}
