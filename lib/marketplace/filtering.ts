/**
 * Pure filtering, sorting and pagination helpers for marketplace listings.
 *
 * Used by the GET /api/marketplace/listings route and available to client code
 * for client-side filtering without a page reload (Issue #404).
 */

import type {
  FundingStatus,
  ListingKind,
  MarketplaceListing,
  ProjectType,
  SortOption,
} from '@/lib/types/marketplace';
import type { SustainabilityCertification } from '@/lib/types/issue-1374-1377';
import { credentialsForListing } from '@/lib/services/farmer-credentials';
import type { MarketplaceCertificationProvider } from './filterParams';

export interface MarketplaceFilterCriteria {
  type?: ProjectType | null;
  location?: string | null;
  fundingStatus?: FundingStatus | null;
  search?: string | null;
  certification?: SustainabilityCertification | null;
  kind?: ListingKind | null;
  provider?: MarketplaceCertificationProvider | null;
  vintageMin?: number | null;
  vintageMax?: number | null;
  regions?: string[];
  species?: string[];
  methodologies?: string[];
  priceMin?: number | null;
  priceMax?: number | null;
}

type ListingWithExtras = MarketplaceListing & {
  region?: string;
  species?: string;
  methodology?: string;
  certificationProvider?: MarketplaceCertificationProvider;
  fundedAmount?: number;
};

function norm(value: string): string {
  return value.trim().toLowerCase();
}

function matchesSearch(listing: MarketplaceListing, query: string): boolean {
  const q = norm(query);
  if (!q) return true;
  return [
    listing.projectName,
    listing.sellerName,
    listing.location,
    listing.projectType,
    listing.id,
  ]
    .filter(Boolean)
    .some((field) => field.toLowerCase().includes(q));
}

function matchesAnyTerm(candidate: string | undefined, selected: string[]): boolean {
  if (selected.length === 0) return true;
  if (!candidate) return false;
  const normalizedCandidate = norm(candidate);
  return selected.some((value) => normalizedCandidate.includes(norm(value)));
}

function matchesMultiList(
  listing: ListingWithExtras,
  criteria: MarketplaceFilterCriteria
): boolean {
  const regions = (criteria.regions ?? []).map((value) => value.trim()).filter(Boolean);
  if (regions.length > 0) {
    const matchesRegion = [listing.region, listing.location]
      .filter((value): value is string => Boolean(value))
      .some((candidate) => matchesAnyTerm(candidate, regions));
    if (!matchesRegion) return false;
  }

  const species = (criteria.species ?? []).map((value) => value.trim()).filter(Boolean);
  if (species.length > 0 && !matchesAnyTerm(listing.species, species)) return false;

  const methodologies = (criteria.methodologies ?? []).map((value) => value.trim()).filter(Boolean);
  if (methodologies.length > 0 && !matchesAnyTerm(listing.methodology, methodologies)) return false;

  return true;
}

/**
 * Return true when a listing satisfies every provided filter criterion.
 */
export function matchesMarketplaceFilters(
  listing: MarketplaceListing,
  criteria: MarketplaceFilterCriteria
): boolean {
  const record = listing as ListingWithExtras;

  if (criteria.type && listing.projectType !== criteria.type) return false;

  if (criteria.location && norm(listing.location) !== norm(criteria.location)) return false;

  if (criteria.fundingStatus && listing.fundingStatus !== criteria.fundingStatus) return false;

  if (criteria.search && !matchesSearch(listing, criteria.search)) return false;

  if (criteria.kind && (listing.listingKind ?? 'fixed') !== criteria.kind) return false;

  if (criteria.provider && record.certificationProvider !== criteria.provider) return false;

  if (criteria.certification) {
    const hasCertification = credentialsForListing(listing.sellerId).some((farmer) =>
      farmer.certifications.includes(criteria.certification as SustainabilityCertification)
    );
    if (!hasCertification) return false;
  }

  if (criteria.vintageMin !== null && criteria.vintageMin !== undefined) {
    if (listing.vintageYear < criteria.vintageMin) return false;
  }
  if (criteria.vintageMax !== null && criteria.vintageMax !== undefined) {
    if (listing.vintageYear > criteria.vintageMax) return false;
  }

  if (criteria.priceMin !== null && criteria.priceMin !== undefined) {
    if (listing.pricePerTon < criteria.priceMin) return false;
  }
  if (criteria.priceMax !== null && criteria.priceMax !== undefined) {
    if (listing.pricePerTon > criteria.priceMax) return false;
  }

  if (!matchesMultiList(record, criteria)) return false;

  return true;
}

function timeValue(value: string | undefined): number {
  if (!value) return Number.MAX_SAFE_INTEGER;
  const time = Date.parse(value);
  return Number.isNaN(time) ? Number.MAX_SAFE_INTEGER : time;
}

function fundedValue(listing: ListingWithExtras): number {
  if (typeof listing.fundedAmount === 'number') return listing.fundedAmount;
  const statusRank =
    listing.fundingStatus === 'Fully Funded' ? 3 : listing.fundingStatus === 'Closing Soon' ? 2 : 1;
  return statusRank * 1_000_000 + listing.totalPrice;
}

/**
 * Sort listings by the selected option without mutating the input array.
 */
export function sortMarketplaceListings(
  listings: MarketplaceListing[],
  sortBy: SortOption
): MarketplaceListing[] {
  const sorted = [...listings];
  const byNewest = (a: MarketplaceListing, b: MarketplaceListing) =>
    timeValue(b.listedAt) - timeValue(a.listedAt) || a.id.localeCompare(b.id);

  switch (sortBy) {
    case 'date-oldest':
      return sorted.sort(
        (a, b) => timeValue(a.listedAt) - timeValue(b.listedAt) || a.id.localeCompare(b.id)
      );
    case 'price-asc':
      return sorted.sort((a, b) => a.pricePerTon - b.pricePerTon || byNewest(a, b));
    case 'price-desc':
      return sorted.sort((a, b) => b.pricePerTon - a.pricePerTon || byNewest(a, b));
    case 'alphabetical':
      return sorted.sort(
        (a, b) =>
          a.projectName.localeCompare(b.projectName, undefined, { sensitivity: 'base' }) ||
          a.id.localeCompare(b.id)
      );
    case 'funded':
      return sorted.sort(
        (a, b) =>
          fundedValue(b as ListingWithExtras) - fundedValue(a as ListingWithExtras) ||
          byNewest(a, b)
      );
    case 'ending-soon':
      return sorted.sort(
        (a, b) =>
          timeValue(a.endsAt ?? a.closingAt) - timeValue(b.endsAt ?? b.closingAt) ||
          a.id.localeCompare(b.id)
      );
    case 'date-newest':
    default:
      return sorted.sort(byNewest);
  }
}

/**
 * Filter and sort a listing collection. Active listings are the only ones
 * returned unless the caller passes the full set explicitly.
 */
export function filterAndSortMarketplaceListings(
  listings: MarketplaceListing[],
  criteria: MarketplaceFilterCriteria = {},
  sortBy: SortOption = 'date-newest'
): MarketplaceListing[] {
  const filtered = listings.filter((listing) => matchesMarketplaceFilters(listing, criteria));
  return sortMarketplaceListings(filtered, sortBy);
}

export interface MarketplacePagination {
  currentPage: number;
  totalPages: number;
  totalListings: number;
  listingsPerPage: number;
}

export function paginateMarketplaceListings<T>(
  items: T[],
  page: number,
  perPage: number
): { items: T[]; pagination: MarketplacePagination } {
  const safePerPage = Math.max(1, Math.floor(perPage));
  const totalListings = items.length;
  const totalPages = Math.max(1, Math.ceil(totalListings / safePerPage));
  const safePage = Math.min(Math.max(1, Math.floor(page)), totalPages);
  const start = (safePage - 1) * safePerPage;
  return {
    items: items.slice(start, start + safePerPage),
    pagination: {
      currentPage: safePage,
      totalPages,
      totalListings,
      listingsPerPage: safePerPage,
    },
  };
}

export interface MarketplaceFilterOptions {
  projectTypes: ProjectType[];
  locations: string[];
  fundingStatuses: FundingStatus[];
  regions: string[];
  species: string[];
  methodologies: string[];
  vintages: number[];
}

/** Collect the unique option values used by the filter sidebar. */
export function getMarketplaceFilterOptions(
  listings: MarketplaceListing[]
): MarketplaceFilterOptions {
  const uniqueSorted = (values: Array<string | undefined>) =>
    [...new Set(values.filter((value): value is string => Boolean(value && value.trim())))].sort(
      (a, b) => a.localeCompare(b)
    );

  const records = listings as ListingWithExtras[];
  return {
    projectTypes: uniqueSorted(listings.map((listing) => listing.projectType)) as ProjectType[],
    locations: uniqueSorted(listings.map((listing) => listing.location)),
    fundingStatuses: uniqueSorted(
      listings.map((listing) => listing.fundingStatus)
    ) as FundingStatus[],
    regions: uniqueSorted(records.map((listing) => listing.region ?? listing.location)),
    species: uniqueSorted(records.map((listing) => listing.species)),
    methodologies: uniqueSorted(records.map((listing) => listing.methodology)),
    vintages: [...new Set(listings.map((listing) => listing.vintageYear))].sort((a, b) => a - b),
  };
}
