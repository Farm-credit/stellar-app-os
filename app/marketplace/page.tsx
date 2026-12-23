'use client';

import { useCallback, useMemo, useState, Suspense } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { MarketplaceGrid } from '@/components/organisms/MarketplaceGrid/MarketplaceGrid';
import { MarketplaceNewsFeed } from '@/components/organisms/MarketplaceNewsFeed/MarketplaceNewsFeed';
import { MarketplaceFilters } from '@/components/molecules/MarketplaceFilters';
import { PaginationControl } from '@/components/molecules/PaginationControl';
import { Text } from '@/components/atoms/Text';
import { Button } from '@/components/atoms/Button';
import { Select } from '@/components/atoms/Select';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { filterByVintageRange } from '@/lib/utils/vintageEligibility';
import type {
  FundingStatus,
  MarketplaceListing,
  ProjectType,
  SortOption,
} from '@/lib/types/marketplace';
import {
  MARKETPLACE_CERTIFICATION_PROVIDERS,
  MARKETPLACE_SORT_OPTIONS,
  countActiveFilters,
  normalizeMarketplacePage,
  normalizeMarketplaceSort,
  parseMarketplaceFilters,
  serializeMarketplaceFilters,
  type MarketplaceCertificationProvider,
  type MarketplaceFilterState,
} from '@/lib/marketplace/filterParams';
import { CertificationFilter } from '@/components/marketplace/CertificationFilter';
import { credentialsForListing } from '@/lib/services/farmer-credentials';
import type { SustainabilityCertification } from '@/lib/types/issue-1374-1377';
import { VerifiedFieldMarketplace } from '@/components/organisms/VerifiedFieldMarketplace/VerifiedFieldMarketplace';
import {
  CreateListingForm,
  type PublishedListing,
} from '@/components/marketplace/CreateListingForm';
import { getPublishedListings, savePublishedListing } from '@/lib/services/carbonCreditListings';
import { useWallet } from '@/hooks/useWallet';

const MarketplaceChart = dynamic(
  () => import('@/components/organisms/MarketplaceChart').then((mod) => mod.MarketplaceChart),
  {
    ssr: false,
    loading: () => (
      <div
        className="h-[380px] w-full animate-pulse rounded-3xl border border-border bg-background/60 p-6"
        aria-label="Loading market price chart"
      />
    ),
  }
);

const VINTAGE_YEAR_OPTIONS = [2020, 2021, 2022, 2023, 2024, 2025, 2026];

const SORT_LABELS: Record<SortOption, string> = {
  'date-newest': 'Newest',
  'date-oldest': 'Oldest',
  'price-asc': 'Price: Low to High',
  'price-desc': 'Price: High to Low',
  alphabetical: 'Alphabetical',
  funded: 'Most Funded',
  'ending-soon': 'Ending Soon',
};

const FUNDING_STATUS_OPTIONS: FundingStatus[] = ['Open', 'Closing Soon', 'Fully Funded'];

interface MarketplaceListingsResponse {
  listings: MarketplaceListing[];
  projectTypes: ProjectType[];
  locations: string[];
  fundingStatuses: FundingStatus[];
  regions?: string[];
  species?: string[];
  methodologies?: string[];
  vintages?: number[];
  pagination: {
    currentPage: number;
    totalPages: number;
    totalListings: number;
    listingsPerPage?: number;
  };
}

async function fetchMarketplaceListings(
  filters: MarketplaceFilterState,
  page: number,
  sortBy: SortOption,
  searchQuery: string
): Promise<MarketplaceListingsResponse> {
  const params = new URLSearchParams();
  params.set('page', String(page));
  params.set('sort', sortBy);
  if (searchQuery) params.set('search', searchQuery);
  if (filters.type) params.set('type', filters.type);
  if (filters.fundingStatus) params.set('fundingStatus', filters.fundingStatus);
  if (filters.kind) params.set('kind', filters.kind);
  if (filters.provider) params.set('provider', filters.provider);
  if (filters.certification) params.set('certification', filters.certification);
  if (filters.vintageMin !== null) params.set('vintageMin', String(filters.vintageMin));
  if (filters.vintageMax !== null) params.set('vintageMax', String(filters.vintageMax));
  if (filters.priceMin !== null) params.set('priceMin', String(filters.priceMin));
  if (filters.priceMax !== null) params.set('priceMax', String(filters.priceMax));
  filters.regions.forEach((region) => params.append('region', region));
  filters.species.forEach((species) => params.append('species', species));
  filters.methodologies.forEach((methodology) => params.append('methodology', methodology));

  const response = await fetch(`/api/marketplace/listings?${params.toString()}`, {
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Failed to load marketplace listings (${response.status})`);
  }

  return (await response.json()) as MarketplaceListingsResponse;
}

interface UrlParamUpdates {
  page?: number;
  sort?: SortOption;
  search?: string;
  type?: ProjectType | null;
  fundingStatus?: FundingStatus | null;
  certification?: SustainabilityCertification | null;
  kind?: MarketplaceFilterState['kind'];
  provider?: MarketplaceCertificationProvider | null;
  vintageMin?: number | null;
  vintageMax?: number | null;
  regions?: string[];
  species?: string[];
  methodologies?: string[];
  priceMin?: number | null;
  priceMax?: number | null;
}

function MarketplacePageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { wallet } = useWallet();
  const isConnected = !!wallet?.isConnected;
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isMobileFiltersOpen, setIsMobileFiltersOpen] = useState(false);
  const [publishedListings, setPublishedListings] = useState<MarketplaceListing[]>(() =>
    getPublishedListings()
  );

  const currentPage = normalizeMarketplacePage(searchParams.get('page'));
  const sortBy = normalizeMarketplaceSort(searchParams.get('sort'));
  const searchQuery = searchParams.get('search') || '';

  const filterState = useMemo<MarketplaceFilterState>(
    () => parseMarketplaceFilters(searchParams),
    [searchParams]
  );

  const selectedType = filterState.type;
  const selectedFundingStatus = filterState.fundingStatus;
  const selectedCertification = filterState.certification;
  const selectedListingKind = filterState.kind;
  const selectedVintageMin = filterState.vintageMin;
  const selectedVintageMax = filterState.vintageMax;

  const listingsQuery = useQuery({
    queryKey: ['marketplace-listings', currentPage, sortBy, searchQuery, filterState],
    queryFn: () => fetchMarketplaceListings(filterState, currentPage, sortBy, searchQuery),
    staleTime: 30_000,
  });

  const data = listingsQuery.data ?? {
    listings: [],
    projectTypes: [],
    locations: [],
    fundingStatuses: [],
    regions: [],
    species: [],
    methodologies: [],
    vintages: [],
    pagination: { currentPage, totalPages: 1, totalListings: 0 },
  };

  const filteredListings = useMemo(() => {
    const publishedIds = new Set(publishedListings.map((listing) => listing.id));
    let listings = [
      ...publishedListings,
      ...data.listings.filter((listing) => !publishedIds.has(listing.id)),
    ];

    if (selectedCertification) {
      listings = listings.filter((listing) =>
        credentialsForListing(listing.sellerId).some((farmer) =>
          farmer.certifications.includes(selectedCertification)
        )
      );
    }

    if (selectedListingKind) {
      listings = listings.filter((listing) => {
        const kind = listing.listingKind ?? 'fixed';
        return kind === selectedListingKind;
      });
    }

    if (filterState.provider) {
      listings = listings.filter(
        (listing) => listing.certificationProvider === filterState.provider
      );
    }

    if (selectedVintageMin !== null || selectedVintageMax !== null) {
      listings = filterByVintageRange(listings, selectedVintageMin, selectedVintageMax);
    }

    return listings;
  }, [
    data.listings,
    publishedListings,
    selectedCertification,
    selectedListingKind,
    filterState.provider,
    selectedVintageMin,
    selectedVintageMax,
  ]);

  const activeFilterCount = useMemo(
    () => countActiveFilters(filterState) + (searchQuery ? 1 : 0),
    [filterState, searchQuery]
  );

  const updateUrlParams = useCallback(
    (updates: UrlParamUpdates) => {
      const nextState: MarketplaceFilterState = {
        ...filterState,
        type: updates.type !== undefined ? updates.type : filterState.type,
        fundingStatus:
          updates.fundingStatus !== undefined ? updates.fundingStatus : filterState.fundingStatus,
        certification:
          updates.certification !== undefined ? updates.certification : filterState.certification,
        kind: updates.kind !== undefined ? updates.kind : filterState.kind,
        provider: updates.provider !== undefined ? updates.provider : filterState.provider,
        vintageMin: updates.vintageMin !== undefined ? updates.vintageMin : filterState.vintageMin,
        vintageMax: updates.vintageMax !== undefined ? updates.vintageMax : filterState.vintageMax,
        regions: updates.regions !== undefined ? updates.regions : filterState.regions,
        species: updates.species !== undefined ? updates.species : filterState.species,
        methodologies:
          updates.methodologies !== undefined ? updates.methodologies : filterState.methodologies,
        priceMin: updates.priceMin !== undefined ? updates.priceMin : filterState.priceMin,
        priceMax: updates.priceMax !== undefined ? updates.priceMax : filterState.priceMax,
      };

      const nextPage = updates.page ?? currentPage;
      const nextSort = updates.sort ?? sortBy;
      const nextSearch = updates.search !== undefined ? updates.search : searchQuery;

      const newParams = new URLSearchParams();
      if (nextPage > 1) newParams.set('page', String(nextPage));
      if (nextSort !== 'date-newest') newParams.set('sort', nextSort);
      if (nextSearch) newParams.set('search', nextSearch);
      serializeMarketplaceFilters(nextState, newParams);

      const queryString = newParams.toString();
      const newUrl = queryString ? `/marketplace?${queryString}` : '/marketplace';
      router.push(newUrl, { scroll: false });
    },
    [currentPage, sortBy, searchQuery, filterState, router]
  );

  const handleTypeChange = useCallback(
    (type: ProjectType | null) => updateUrlParams({ type, page: 1 }),
    [updateUrlParams]
  );

  const handleLocationChange = useCallback(
    (location: string | null) => updateUrlParams({ regions: location ? [location] : [], page: 1 }),
    [updateUrlParams]
  );

  const handleRegionsChange = useCallback(
    (regions: string[]) => updateUrlParams({ regions, page: 1 }),
    [updateUrlParams]
  );

  const handleSpeciesChange = useCallback(
    (species: string[]) => updateUrlParams({ species, page: 1 }),
    [updateUrlParams]
  );

  const handleMethodologiesChange = useCallback(
    (methodologies: string[]) => updateUrlParams({ methodologies, page: 1 }),
    [updateUrlParams]
  );

  const handlePriceRangeChange = useCallback(
    (priceMin: number | null, priceMax: number | null) =>
      updateUrlParams({ priceMin, priceMax, page: 1 }),
    [updateUrlParams]
  );

  const handleFundingStatusChange = useCallback(
    (status: FundingStatus | null) => updateUrlParams({ fundingStatus: status, page: 1 }),
    [updateUrlParams]
  );

  const handleCertificationChange = useCallback(
    (certification: SustainabilityCertification | null) =>
      updateUrlParams({ certification, page: 1 }),
    [updateUrlParams]
  );

  const handleListingKindChange = useCallback(
    (kind: MarketplaceFilterState['kind']) => updateUrlParams({ kind, page: 1 }),
    [updateUrlParams]
  );

  const handleCertificationProviderChange = useCallback(
    (provider: MarketplaceCertificationProvider | null) => updateUrlParams({ provider, page: 1 }),
    [updateUrlParams]
  );

  const handleSortChange = useCallback(
    (sort: SortOption) => updateUrlParams({ sort, page: 1 }),
    [updateUrlParams]
  );

  const handleSearchChange = useCallback(
    (search: string) => updateUrlParams({ search, page: 1 }),
    [updateUrlParams]
  );

  const handleVintageMinChange = useCallback(
    (vintageMin: number | null) => updateUrlParams({ vintageMin, page: 1 }),
    [updateUrlParams]
  );

  const handleVintageMaxChange = useCallback(
    (vintageMax: number | null) => updateUrlParams({ vintageMax, page: 1 }),
    [updateUrlParams]
  );

  const handleListingPublished = useCallback(
    (listing: PublishedListing | MarketplaceListing) => {
      const normalized = savePublishedListing(
        listing as Parameters<typeof savePublishedListing>[0]
      );
      if (normalized) {
        setPublishedListings((prev) => [
          normalized,
          ...prev.filter((item) => item.id !== normalized.id),
        ]);
      }
      queryClient.invalidateQueries({ queryKey: ['marketplace-listings'] });
      setIsCreateOpen(false);
    },
    [queryClient]
  );

  const handleClearAllFilters = useCallback(() => {
    updateUrlParams({
      page: 1,
      type: null,
      fundingStatus: null,
      certification: null,
      kind: null,
      provider: null,
      vintageMin: null,
      vintageMax: null,
      regions: [],
      species: [],
      methodologies: [],
      priceMin: null,
      priceMax: null,
      search: '',
      sort: 'date-newest',
    });
  }, [updateUrlParams]);

  const showEmptyState =
    !listingsQuery.isLoading && !listingsQuery.isError && filteredListings.length === 0;

  return (
    <main className="container mx-auto px-4 py-8 max-w-7xl">
      <header className="mb-8 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <Text variant="h2" as="h1" className="mb-2">
            Carbon Credit Marketplace
          </Text>
          <Text variant="muted" as="p">
            Browse verified agricultural credit listings with shareable filter URLs and sorting
            options.
          </Text>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            className="text-xs cursor-pointer"
            onClick={() => setIsCreateOpen(true)}
            disabled={!isConnected}
            title={isConnected ? undefined : 'Connect your wallet to list carbon credits'}
          >
            List carbon credits
          </Button>
          <Link href="/marketplace/corporate">
            <Button variant="outline" size="sm" className="text-xs cursor-pointer">
              Corporate Program
            </Button>
          </Link>
          <Link href="/projects/map">
            <Button variant="outline" size="sm" className="text-xs cursor-pointer">
              Offset Map
            </Button>
          </Link>
          <Link href="/marketplace/auctions">
            <Button variant="outline" size="sm" className="text-xs cursor-pointer">
              Create Auction
            </Button>
          </Link>
          <Link href="/marketplace/bulk">
            <Button size="sm" className="text-xs cursor-pointer">
              Bulk Purchasing &rarr;
            </Button>
          </Link>
          <Link href="#verified-field-credits">
            <Button variant="outline" size="sm" className="text-xs cursor-pointer">
              Verified field credits
            </Button>
          </Link>
        </div>
      </header>

      {isCreateOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="List carbon credits"
        >
          <div className="my-8 w-full max-w-2xl rounded-3xl border border-border bg-background p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between gap-4">
              <Text variant="h3" as="h2">
                List carbon credits
              </Text>
              <Button
                variant="outline"
                size="sm"
                className="text-xs cursor-pointer"
                onClick={() => setIsCreateOpen(false)}
              >
                Close
              </Button>
            </div>
            {isConnected ? (
              <CreateListingForm onPublished={handleListingPublished} />
            ) : (
              <Text variant="muted" as="p">
                Connect your wallet to list carbon credits from verified projects.
              </Text>
            )}
          </div>
        </div>
      )}

      <MarketplaceNewsFeed />

      <div className="my-8">
        <MarketplaceChart />
      </div>

      <div className="my-8">
        <VerifiedFieldMarketplace />
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3 lg:hidden">
        <Button
          variant="outline"
          size="sm"
          className="text-xs cursor-pointer"
          onClick={() => setIsMobileFiltersOpen((open) => !open)}
          aria-expanded={isMobileFiltersOpen}
          aria-controls="marketplace-filters-sidebar"
        >
          {isMobileFiltersOpen ? 'Hide filters' : 'Filters'}
          {activeFilterCount > 0 && (
            <span
              className="ml-2 inline-flex min-w-5 items-center justify-center rounded-full bg-stellar-blue px-1.5 text-[11px] font-semibold text-white"
              aria-label={`${activeFilterCount} active filters`}
            >
              {activeFilterCount}
            </span>
          )}
        </Button>
        <label htmlFor="mobile-sort-by" className="sr-only">
          Sort marketplace listings
        </label>
        <Select
          id="mobile-sort-by"
          variant="primary"
          value={sortBy}
          onChange={(e) => handleSortChange(e.target.value as SortOption)}
          aria-label="Sort marketplace listings"
          className="max-w-[200px]"
        >
          {MARKETPLACE_SORT_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {SORT_LABELS[option]}
            </option>
          ))}
        </Select>
      </div>

      <div className="grid gap-8 lg:grid-cols-[300px_minmax(0,1fr)]">
        <aside
          id="marketplace-filters-sidebar"
          className={`${isMobileFiltersOpen ? 'block' : 'hidden'} lg:block`}
        >
          <MarketplaceFilters
            projectTypes={data.projectTypes}
            locations={data.locations}
            fundingStatuses={
              data.fundingStatuses.length > 0 ? data.fundingStatuses : FUNDING_STATUS_OPTIONS
            }
            regions={data.regions ?? []}
            treeSpecies={data.species ?? []}
            methodologies={data.methodologies ?? []}
            selectedType={selectedType}
            selectedLocation={filterState.regions[0] ?? null}
            selectedRegions={filterState.regions}
            selectedSpecies={filterState.species}
            selectedMethodologies={filterState.methodologies}
            selectedFundingStatus={selectedFundingStatus}
            selectedListingKind={selectedListingKind}
            minPrice={filterState.priceMin}
            maxPrice={filterState.priceMax}
            sortBy={sortBy}
            searchQuery={searchQuery}
            activeFilterCount={activeFilterCount}
            onTypeChange={handleTypeChange}
            onLocationChange={handleLocationChange}
            onRegionsChange={handleRegionsChange}
            onSpeciesChange={handleSpeciesChange}
            onMethodologiesChange={handleMethodologiesChange}
            onFundingStatusChange={handleFundingStatusChange}
            onListingKindChange={handleListingKindChange}
            onPriceRangeChange={handlePriceRangeChange}
            onSortChange={handleSortChange}
            onSearchChange={handleSearchChange}
            onClearAllFilters={handleClearAllFilters}
          />
          <div className="mt-4 rounded-3xl border border-border bg-background p-4 lg:p-6">
            <CertificationFilter
              value={selectedCertification}
              onChange={handleCertificationChange}
            />
            <div className="mt-4 space-y-3">
              <Text variant="small" className="font-medium">
                Certification provider
              </Text>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant={filterState.provider === null ? 'primary' : 'outline'}
                  size="sm"
                  className="text-xs cursor-pointer"
                  onClick={() => handleCertificationProviderChange(null)}
                >
                  All
                </Button>
                {MARKETPLACE_CERTIFICATION_PROVIDERS.map((provider) => (
                  <Button
                    key={provider}
                    variant={filterState.provider === provider ? 'primary' : 'outline'}
                    size="sm"
                    className="text-xs cursor-pointer"
                    onClick={() => handleCertificationProviderChange(provider)}
                  >
                    {provider === 'verra' ? 'Verra' : 'Gold Standard'}
                  </Button>
                ))}
              </div>
            </div>
            <div className="mt-4 space-y-3">
              <Text variant="small" className="font-medium">
                Vintage range
              </Text>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="vintage-min-filter" className="sr-only">
                    Minimum vintage year
                  </label>
                  <Select
                    id="vintage-min-filter"
                    variant="primary"
                    value={selectedVintageMin !== null ? String(selectedVintageMin) : ''}
                    onChange={(e) =>
                      handleVintageMinChange(e.target.value ? Number(e.target.value) : null)
                    }
                    aria-label="Minimum vintage year"
                  >
                    <option value="">From year</option>
                    {VINTAGE_YEAR_OPTIONS.map((year) => (
                      <option key={year} value={year}>
                        {year}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label htmlFor="vintage-max-filter" className="sr-only">
                    Maximum vintage year
                  </label>
                  <Select
                    id="vintage-max-filter"
                    variant="primary"
                    value={selectedVintageMax !== null ? String(selectedVintageMax) : ''}
                    onChange={(e) =>
                      handleVintageMaxChange(e.target.value ? Number(e.target.value) : null)
                    }
                    aria-label="Maximum vintage year"
                  >
                    <option value="">To year</option>
                    {VINTAGE_YEAR_OPTIONS.map((year) => (
                      <option key={year} value={year}>
                        {year}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
            </div>
          </div>
        </aside>

        <section className="space-y-6">
          <div className="rounded-3xl border border-border bg-background p-6">
            {listingsQuery.isLoading ? (
              <Text variant="small" className="text-muted-foreground">
                Loading listings…
              </Text>
            ) : listingsQuery.isError ? (
              <Text variant="small" className="text-destructive" role="alert">
                Unable to load marketplace listings. Please try again.
              </Text>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Text variant="small" className="text-muted-foreground">
                  {filteredListings.length === 0
                    ? 'No listings match your filters.'
                    : `Showing ${filteredListings.length} of ${
                        data.pagination.totalListings + publishedListings.length
                      } listings`}
                </Text>
                {showEmptyState && activeFilterCount > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-xs cursor-pointer"
                    onClick={handleClearAllFilters}
                  >
                    Clear all filters
                  </Button>
                )}
              </div>
            )}
          </div>

          <MarketplaceGrid listings={filteredListings} currentUserId={null} />

          {data.pagination.totalPages > 1 && (
            <div className="mt-8">
              <PaginationControl
                currentPage={data.pagination.currentPage}
                totalPages={data.pagination.totalPages}
                currentCategory={null}
              />
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

export default function MarketplacePage() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <MarketplacePageContent />
    </Suspense>
  );
}
