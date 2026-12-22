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
import { getMockMarketplaceListings } from '@/lib/api/mock/marketplaceListings';
import { filterByVintageRange } from '@/lib/utils/vintageEligibility';
import type {
  FundingStatus,
  MarketplaceListing,
  ProjectType,
  SortOption,
} from '@/lib/types/marketplace';
import { CertificationFilter } from '@/components/marketplace/CertificationFilter';
import { credentialsForListing } from '@/lib/services/farmer-credentials';
import type { SustainabilityCertification } from '@/lib/types/issue-1374-1377';
import { VerifiedFieldMarketplace } from '@/components/organisms/VerifiedFieldMarketplace/VerifiedFieldMarketplace';
import { CreateListingForm } from '@/components/marketplace/CreateListingForm';
import { getPublishedListings } from '@/lib/services/carbonCreditListings';
import { useWallet } from '@/lib/hooks/useWallet';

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
  },
);

type ListingKind = 'fixed' | 'auction';
type CertificationProvider = 'verra' | 'gold-standard';
const LISTING_KIND_OPTIONS: ListingKind[] = ['fixed', 'auction'];
const CERTIFICATION_PROVIDERS: CertificationProvider[] = ['verra', 'gold-standard'];

const SORT_OPTIONS: SortOption[] = [
  'date-newest',
  'date-oldest',
  'price-asc',
  'price-desc',
  'alphabetical',
  'funded',
  'ending-soon',
];

const FUNDING_STATUS_OPTIONS: FundingStatus[] = ['Open', 'Closing Soon', 'Fully Funded'];

function normalizePage(page?: string | null) {
  const parsed = Number(page);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
}

function normalizeSort(sort?: string | null): SortOption {
  if (SORT_OPTIONS.includes(sort as SortOption)) {
    return sort as SortOption;
  }

  return 'date-newest';
}

function normalizeFundingStatus(status?: string | null): FundingStatus | null {
  if (FUNDING_STATUS_OPTIONS.includes(status as FundingStatus)) {
    return status as FundingStatus;
  }

  return null;
}

function normalizeListingKind(kind?: string | null): ListingKind | null {
  if (LISTING_KIND_OPTIONS.includes(kind as ListingKind)) {
    return kind as ListingKind;
  }

  return null;
}

const VINTAGE_YEAR_OPTIONS = [2020, 2021, 2022, 2023, 2024, 2025, 2026];

function normalizeVintageYear(value?: string | null): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 2000 && parsed <= 2100 ? parsed : null;
}

function normalizeCertificationProvider(provider?: string | null): CertificationProvider | null {
  if (CERTIFICATION_PROVIDERS.includes(provider as CertificationProvider)) {
    return provider as CertificationProvider;
  }

  return null;
}

function MarketplacePageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { isConnected } = useWallet();
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [publishedListings, setPublishedListings] = useState<MarketplaceListing[]>(() =>
    getPublishedListings()
  );

  const currentPage = normalizePage(searchParams.get('page'));
  const selectedType = (searchParams.get('type') as ProjectType) || null;
  const selectedLocation = searchParams.get('location') || null;
  const selectedFundingStatus = normalizeFundingStatus(searchParams.get('fundingStatus'));
  const selectedCertification =
    (searchParams.get('certification') as SustainabilityCertification) || null;
  const sortBy = normalizeSort(searchParams.get('sort'));
  const searchQuery = searchParams.get('search') || '';
  const selectedListingKind = normalizeListingKind(searchParams.get('kind'));
  const selectedCertificationProvider = normalizeCertificationProvider(
    searchParams.get('provider')
  );
  const selectedVintageMin = normalizeVintageYear(searchParams.get('vintageMin'));
  const selectedVintageMax = normalizeVintageYear(searchParams.get('vintageMax'));

  const data = useMemo(
    () =>
      getMockMarketplaceListings({
        page: currentPage,
        projectType: selectedType,
        sortBy,
        searchQuery,
        location: selectedLocation,
        fundingStatus: selectedFundingStatus,
      }),
    [currentPage, selectedType, sortBy, searchQuery, selectedLocation, selectedFundingStatus]
  );

  const certificationFilteredListings = useMemo(() => {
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
        const kind = (listing as { listingKind?: ListingKind }).listingKind ?? 'fixed';
        return kind === selectedListingKind;
      });
    }

    if (selectedCertificationProvider) {
      listings = listings.filter((listing) => {
        const provider = (listing as { certificationProvider?: CertificationProvider })
          .certificationProvider;
        return provider === selectedCertificationProvider;
      });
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
    selectedCertificationProvider,
    selectedVintageMin,
    selectedVintageMax,
  ]);
  const activeFilterCount = useMemo(
    () =>
      [
        selectedType,
        selectedLocation,
        selectedFundingStatus,
        selectedCertification,
        selectedListingKind,
        selectedCertificationProvider,
        selectedVintageMin,
        selectedVintageMax,
        searchQuery,
      ].filter(Boolean).length,
    [
      selectedType,
      selectedLocation,
      selectedFundingStatus,
      selectedCertification,
      selectedListingKind,
      selectedCertificationProvider,
      selectedVintageMin,
      selectedVintageMax,
      searchQuery,
    ]
  );

  const updateUrlParams = useCallback(
    (params: {
      page?: number;
      type?: ProjectType | null;
      location?: string | null;
      fundingStatus?: FundingStatus | null;
      sort?: SortOption;
      search?: string;
      certification?: SustainabilityCertification | null;
      kind?: ListingKind | null;
      provider?: CertificationProvider | null;
      vintageMin?: number | null;
      vintageMax?: number | null;
    }) => {
      const newParams = new URLSearchParams();

      const page = params.page ?? currentPage;
      const type = params.type !== undefined ? params.type : selectedType;
      const location = params.location !== undefined ? params.location : selectedLocation;
      const fundingStatus =
        params.fundingStatus !== undefined ? params.fundingStatus : selectedFundingStatus;
      const sort = params.sort ?? sortBy;
      const search = params.search !== undefined ? params.search : searchQuery;
      const certification =
        params.certification !== undefined ? params.certification : selectedCertification;
      const kind = params.kind !== undefined ? params.kind : selectedListingKind;
      const provider =
        params.provider !== undefined ? params.provider : selectedCertificationProvider;
      const vintageMin =
        params.vintageMin !== undefined ? params.vintageMin : selectedVintageMin;
      const vintageMax =
        params.vintageMax !== undefined ? params.vintageMax : selectedVintageMax;

      if (page > 1) newParams.set('page', page.toString());
      if (type) newParams.set('type', type);
      if (location) newParams.set('location', location);
      if (fundingStatus) newParams.set('fundingStatus', fundingStatus);
      if (sort !== 'date-newest') newParams.set('sort', sort);
      if (search) newParams.set('search', search);
      if (certification) newParams.set('certification', certification);
      if (kind) newParams.set('kind', kind);
      if (provider) newParams.set('provider', provider);
      if (vintageMin !== null) newParams.set('vintageMin', vintageMin.toString());
      if (vintageMax !== null) newParams.set('vintageMax', vintageMax.toString());

      const queryString = newParams.toString();
      const newUrl = queryString ? `/marketplace?${queryString}` : '/marketplace';
      router.push(newUrl, { scroll: false });
    },
    [
      currentPage,
      selectedType,
      selectedLocation,
      selectedFundingStatus,
      sortBy,
      searchQuery,
      selectedCertification,
      selectedListingKind,
      selectedCertificationProvider,
      selectedVintageMin,
      selectedVintageMax,
      router,
    ]
  );

  const handleTypeChange = useCallback(
    (type: ProjectType | null) => {
      updateUrlParams({ type, page: 1 });
    },
    [updateUrlParams]
  );

  const handleLocationChange = useCallback(
    (location: string | null) => {
      updateUrlParams({ location, page: 1 });
    },
    [updateUrlParams]
  );

  const handleFundingStatusChange = useCallback(
    (status: FundingStatus | null) => {
      updateUrlParams({ fundingStatus: status, page: 1 });
    },
    [updateUrlParams]
  );

  const handleCertificationChange = useCallback(
    (certification: SustainabilityCertification | null) =>
      updateUrlParams({ certification, page: 1 }),
    [updateUrlParams]
  );

  const handleListingKindChange = useCallback(
    (kind: ListingKind | null) => updateUrlParams({ kind, page: 1 }),
    [updateUrlParams]
  );

  const handleCertificationProviderChange = useCallback(
    (provider: CertificationProvider | null) => updateUrlParams({ provider, page: 1 }),
    [updateUrlParams]
  );
  const handleSortChange = useCallback(
    (sort: SortOption) => {
      updateUrlParams({ sort, page: 1 });
    },
    [updateUrlParams]
  );

  const handleSearchChange = useCallback(
    (search: string) => {
      updateUrlParams({ search, page: 1 });
    },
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
    (listing: MarketplaceListing) => {
      setPublishedListings((prev) => [listing, ...prev.filter((item) => item.id !== listing.id)]);
      queryClient.invalidateQueries({ queryKey: ['marketplace-listings'] });
      setIsCreateOpen(false);
    },
    [queryClient]
  );

  const handleClearAllFilters = useCallback(() => {
    updateUrlParams({
      page: 1,
      type: null,
      location: null,
      fundingStatus: null,
      certification: null,
      kind: null,
      provider: null,
      vintageMin: null,
      vintageMax: null,
      search: '',
      sort: 'date-newest',
    });
  }, [updateUrlParams]);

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
              🏢 Corporate Program
            </Button>
          </Link>
          <Link href="/projects/map">
            <Button variant="outline" size="sm" className="text-xs cursor-pointer">
              🗺 Offset Map
            </Button>
          </Link>
          <Link href="/marketplace/auctions/new">
            <Button variant="outline" size="sm" className="text-xs cursor-pointer">
              🔨 Create Auction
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

      <div className="grid gap-8 lg:grid-cols-[300px_minmax(0,1fr)]">
        <aside>
          <MarketplaceFilters
            projectTypes={data.projectTypes}
            locations={data.locations}
            fundingStatuses={data.fundingStatuses}
            selectedType={selectedType}
            selectedLocation={selectedLocation}
            selectedFundingStatus={selectedFundingStatus}
            sortBy={sortBy}
            searchQuery={searchQuery}
            activeFilterCount={activeFilterCount}
            onTypeChange={handleTypeChange}
            onLocationChange={handleLocationChange}
            onFundingStatusChange={handleFundingStatusChange}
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
                Listing type
              </Text>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant={selectedListingKind === null ? 'primary' : 'outline'}
                  size="sm"
                  className="text-xs cursor-pointer"
                  onClick={() => handleListingKindChange(null)}
                >
                  All
                </Button>
                <Button
                  variant={selectedListingKind === 'fixed' ? 'primary' : 'outline'}
                  size="sm"
                  className="text-xs cursor-pointer"
                  onClick={() => handleListingKindChange('fixed')}
                >
                  Fixed price
                </Button>
                <Button
                  variant={selectedListingKind === 'auction' ? 'primary' : 'outline'}
                  size="sm"
                  className="text-xs cursor-pointer"
                  onClick={() => handleListingKindChange('auction')}
                >
                  Auctions
                </Button>
              </div>
            </div>
            <div className="mt-4 space-y-3">
              <Text variant="small" className="font-medium">
                Certification provider
              </Text>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant={selectedCertificationProvider === null ? 'primary' : 'outline'}
                  size="sm"
                  className="text-xs cursor-pointer"
                  onClick={() => handleCertificationProviderChange(null)}
                >
                  All
                </Button>
                <Button
                  variant={selectedCertificationProvider === 'verra' ? 'primary' : 'outline'}
                  size="sm"
                  className="text-xs cursor-pointer"
                  onClick={() => handleCertificationProviderChange('verra')}
                >
                  Verra
                </Button>
                <Button
                  variant={
                    selectedCertificationProvider === 'gold-standard' ? 'primary' : 'outline'
                  }
                  size="sm"
                  className="text-xs cursor-pointer"
                  onClick={() => handleCertificationProviderChange('gold-standard')}
                >
                  Gold Standard
                </Button>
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
            <Text variant="small" className="text-muted-foreground">
              {certificationFilteredListings.length === 0
                ? 'No listings match your filters.'
                : `Showing ${certificationFilteredListings.length} of ${
                    data.pagination.totalListings + publishedListings.length
                  } listings`}
            </Text>
          </div>

          <MarketplaceGrid listings={certificationFilteredListings} currentUserId={null} />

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
