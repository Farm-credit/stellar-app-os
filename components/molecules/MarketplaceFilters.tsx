'use client';

import { useMemo, useCallback } from 'react';
import { Input } from '@/components/atoms/Input';
import { Select } from '@/components/atoms/Select';
import { Button } from '@/components/atoms/Button';
import { Text } from '@/components/atoms/Text';
import type { FundingStatus, MarketplaceFiltersProps } from '@/lib/types/marketplace';
import { Search, X } from 'lucide-react';

export function MarketplaceFilters({
  projectTypes,
  locations,
  fundingStatuses,
  regions = [],
  treeSpecies = [],
  methodologies = [],
  vintages = [],
  selectedType,
  selectedLocation,
  selectedFundingStatus,
  selectedListingKind,
  selectedRegions = [],
  selectedSpecies = [],
  selectedMethodologies = [],
  selectedVintages = [],
  minPrice,
  maxPrice,
  sortBy,
  searchQuery,
  activeFilterCount,
  onTypeChange,
  onLocationChange,
  onFundingStatusChange,
  onListingKindChange,
  onRegionsChange,
  onSpeciesChange,
  onMethodologiesChange,
  onVintagesChange,
  onPriceRangeChange,
  onSortChange,
  onSearchChange,
  onClearAllFilters,
}: MarketplaceFiltersProps) {
  const toggleValue = useCallback(
    (list: string[], value: string, onChange?: (next: string[]) => void) => {
      if (!onChange) return;
      onChange(list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
    },
    []
  );

  const handleMinPriceChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      const parsed = raw === '' ? null : Number(raw);
      onPriceRangeChange?.(
        parsed !== null && Number.isFinite(parsed) ? parsed : null,
        maxPrice ?? null
      );
    },
    [onPriceRangeChange, maxPrice]
  );

  const handleMaxPriceChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      const parsed = raw === '' ? null : Number(raw);
      onPriceRangeChange?.(
        minPrice ?? null,
        parsed !== null && Number.isFinite(parsed) ? parsed : null
      );
    },
    [onPriceRangeChange, minPrice]
  );
  const handleTypeChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const value = e.target.value;
      onTypeChange(value === '' ? null : (value as typeof selectedType));
    },
    [onTypeChange]
  );

  const handleLocationChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const value = e.target.value;
      onLocationChange?.(value === '' ? null : value);
    },
    [onLocationChange]
  );

  const handleFundingStatusChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const value = e.target.value;
      onFundingStatusChange(value === '' ? null : (value as FundingStatus));
    },
    [onFundingStatusChange]
  );

  const handleListingKindChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const value = e.target.value;
      onListingKindChange?.(value === '' ? null : (value as typeof selectedListingKind));
    },
    [onListingKindChange]
  );

  const handleSortChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      onSortChange(e.target.value as typeof sortBy);
    },
    [onSortChange]
  );

  const handleSearchChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      onSearchChange(e.target.value);
    },
    [onSearchChange]
  );

  const handleClearSearch = useCallback(() => {
    onSearchChange('');
  }, [onSearchChange]);

  const filterLabel = useMemo(() => {
    if (activeFilterCount === 0) return 'No active filters';
    return `${activeFilterCount} active ${activeFilterCount === 1 ? 'filter' : 'filters'}`;
  }, [activeFilterCount]);

  return (
    <div className="space-y-6 rounded-3xl border border-border bg-background p-4 lg:p-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <Text variant="h4" as="h2">
            Filters
          </Text>
          <Text variant="muted" as="p" className="text-sm">
            Refine marketplace listings by category, location, status, or sort order.
          </Text>
        </div>
        <div className="rounded-full bg-stellar-blue/10 px-3 py-1 text-xs font-semibold text-stellar-blue">
          {filterLabel}
        </div>
      </div>

      <div className="relative">
        <div className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">
          <Search className="h-4 w-4" aria-hidden="true" />
        </div>
        <Input
          type="search"
          placeholder="Search projects, sellers, location..."
          value={searchQuery}
          onChange={handleSearchChange}
          variant="primary"
          className="pl-10 pr-10"
          aria-label="Search marketplace listings"
        />
        {searchQuery && (
          <Button
            onClick={handleClearSearch}
            variant="ghost"
            size="icon"
            className="absolute right-1 top-1/2 -translate-y-1/2 h-8 w-8"
            aria-label="Clear search"
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>

      <div className="grid gap-4">
        <div>
          <Text
            variant="label"
            as="p"
            className="mb-2 text-xs uppercase tracking-wide text-muted-foreground"
          >
            Category
          </Text>
          <Select
            id="project-type-filter"
            variant="primary"
            value={selectedType || ''}
            onChange={handleTypeChange}
            aria-label="Filter by project category"
          >
            <option value="">All Project Types</option>
            {projectTypes.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </Select>
        </div>

        <div>
          <Text
            variant="label"
            as="p"
            className="mb-2 text-xs uppercase tracking-wide text-muted-foreground"
          >
            Location
          </Text>
          <Select
            id="location-filter"
            variant="primary"
            value={selectedLocation || ''}
            onChange={handleLocationChange}
            aria-label="Filter by project location"
          >
            <option value="">All Locations</option>
            {locations.map((location) => (
              <option key={location} value={location}>
                {location}
              </option>
            ))}
          </Select>
        </div>

        <div>
          <Text
            variant="label"
            as="p"
            className="mb-2 text-xs uppercase tracking-wide text-muted-foreground"
          >
            Funding status
          </Text>
          <Select
            id="funding-status-filter"
            variant="primary"
            value={selectedFundingStatus || ''}
            onChange={handleFundingStatusChange}
            aria-label="Filter by funding status"
          >
            <option value="">All Funding Statuses</option>
            {fundingStatuses.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </Select>
        </div>

        <div>
          <Text
            variant="label"
            as="p"
            className="mb-2 text-xs uppercase tracking-wide text-muted-foreground"
          >
            Listing type
          </Text>
          <Select
            id="listing-kind-filter"
            variant="primary"
            value={selectedListingKind || ''}
            onChange={handleListingKindChange}
            aria-label="Filter by listing type"
          >
            <option value="">All Listings</option>
            <option value="fixed">Fixed price</option>
            <option value="auction">Auction</option>
          </Select>
        </div>

        {regions.length > 0 && (
          <fieldset>
            <legend className="mb-2 text-xs uppercase tracking-wide text-muted-foreground">
              Region
            </legend>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by region">
              {regions.map((region) => {
                const active = selectedRegions.includes(region);
                return (
                  <Button
                    key={region}
                    type="button"
                    onClick={() => toggleValue(selectedRegions, region, onRegionsChange)}
                    stellar={active ? 'primary' : 'primary-outline'}
                    size="sm"
                    className="h-8 text-xs"
                    aria-pressed={active}
                    aria-label={`${active ? 'Remove' : 'Add'} ${region} region filter`}
                  >
                    {region}
                  </Button>
                );
              })}
            </div>
          </fieldset>
        )}

        {treeSpecies.length > 0 && (
          <fieldset>
            <legend className="mb-2 text-xs uppercase tracking-wide text-muted-foreground">
              Tree species
            </legend>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by tree species">
              {treeSpecies.map((species) => {
                const active = selectedSpecies.includes(species);
                return (
                  <Button
                    key={species}
                    type="button"
                    onClick={() => toggleValue(selectedSpecies, species, onSpeciesChange)}
                    stellar={active ? 'primary' : 'primary-outline'}
                    size="sm"
                    className="h-8 text-xs"
                    aria-pressed={active}
                    aria-label={`${active ? 'Remove' : 'Add'} ${species} species filter`}
                  >
                    {species}
                  </Button>
                );
              })}
            </div>
          </fieldset>
        )}

        {methodologies.length > 0 && (
          <fieldset>
            <legend className="mb-2 text-xs uppercase tracking-wide text-muted-foreground">
              Carbon methodology
            </legend>
            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-label="Filter by carbon methodology"
            >
              {methodologies.map((methodology) => {
                const active = selectedMethodologies.includes(methodology);
                return (
                  <Button
                    key={methodology}
                    type="button"
                    onClick={() =>
                      toggleValue(selectedMethodologies, methodology, onMethodologiesChange)
                    }
                    stellar={active ? 'primary' : 'primary-outline'}
                    size="sm"
                    className="h-8 text-xs"
                    aria-pressed={active}
                    aria-label={`${active ? 'Remove' : 'Add'} ${methodology} methodology filter`}
                  >
                    {methodology}
                  </Button>
                );
              })}
            </div>
          </fieldset>
        )}

        {vintages.length > 0 && (
          <fieldset>
            <legend className="mb-2 text-xs uppercase tracking-wide text-muted-foreground">
              Vintage
            </legend>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by vintage">
              {vintages.map((vintage) => {
                const value = String(vintage);
                const active = selectedVintages.includes(value);
                return (
                  <Button
                    key={value}
                    type="button"
                    onClick={() => toggleValue(selectedVintages, value, onVintagesChange)}
                    stellar={active ? 'primary' : 'primary-outline'}
                    size="sm"
                    className="h-8 text-xs"
                    aria-pressed={active}
                    aria-label={`${active ? 'Remove' : 'Add'} ${value} vintage filter`}
                  >
                    {value}
                  </Button>
                );
              })}
            </div>
          </fieldset>
        )}

        <div>
          <Text
            variant="label"
            as="p"
            className="mb-2 text-xs uppercase tracking-wide text-muted-foreground"
          >
            Price range (USD)
          </Text>
          <div className="flex items-center gap-2">
            <Input
              id="min-price-filter"
              type="number"
              inputMode="decimal"
              min={0}
              placeholder="Min"
              value={minPrice ?? ''}
              onChange={handleMinPriceChange}
              variant="primary"
              aria-label="Minimum price"
            />
            <span className="text-muted-foreground" aria-hidden="true">
              –
            </span>
            <Input
              id="max-price-filter"
              type="number"
              inputMode="decimal"
              min={0}
              placeholder="Max"
              value={maxPrice ?? ''}
              onChange={handleMaxPriceChange}
              variant="primary"
              aria-label="Maximum price"
            />
          </div>
        </div>

        <div>
          <Text
            variant="label"
            as="p"
            className="mb-2 text-xs uppercase tracking-wide text-muted-foreground"
          >
            Sort by
          </Text>
          <Select
            id="sort-by"
            variant="primary"
            value={sortBy}
            onChange={handleSortChange}
            aria-label="Sort marketplace listings"
          >
            <option value="date-newest">Newest</option>
            <option value="funded">Most Funded</option>
            <option value="ending-soon">Ending Soon</option>
            <option value="alphabetical">Alphabetical</option>
            <option value="price-asc">Price: Low to High</option>
            <option value="price-desc">Price: High to Low</option>
            <option value="date-oldest">Oldest</option>
          </Select>
        </div>
      </div>

      {(selectedType ||
        selectedLocation ||
        selectedFundingStatus ||
        selectedListingKind ||
        selectedRegions.length > 0 ||
        selectedSpecies.length > 0 ||
        selectedMethodologies.length > 0 ||
        selectedVintages.length > 0 ||
        minPrice != null ||
        maxPrice != null ||
        searchQuery) && (
        <div className="flex flex-col gap-3 rounded-2xl border border-border bg-muted/10 p-4">
          <div className="flex items-center justify-between gap-3">
            <Text variant="small" className="font-semibold">
              Active filters
            </Text>
            <Button
              onClick={onClearAllFilters}
              variant="ghost"
              size="sm"
              className="h-8"
              aria-label="Clear all filters"
            >
              Clear all
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {selectedType && (
              <Button
                onClick={() => onTypeChange(null)}
                stellar="primary-outline"
                size="sm"
                className="h-8 text-xs"
                aria-label={`Remove ${selectedType} category filter`}
              >
                {selectedType}
                <X className="ml-1 h-3 w-3" />
              </Button>
            )}
            {selectedLocation && (
              <Button
                onClick={() => onLocationChange?.(null)}
                stellar="primary-outline"
                size="sm"
                className="h-8 text-xs"
                aria-label={`Remove ${selectedLocation} location filter`}
              >
                {selectedLocation}
                <X className="ml-1 h-3 w-3" />
              </Button>
            )}
            {selectedFundingStatus && (
              <Button
                onClick={() => onFundingStatusChange(null)}
                stellar="primary-outline"
                size="sm"
                className="h-8 text-xs"
                aria-label={`Remove ${selectedFundingStatus} funding status filter`}
              >
                {selectedFundingStatus}
                <X className="ml-1 h-3 w-3" />
              </Button>
            )}
            {selectedListingKind && (
              <Button
                onClick={() => onListingKindChange(null)}
                stellar="primary-outline"
                size="sm"
                className="h-8 text-xs"
                aria-label={`Remove ${selectedListingKind} listing type filter`}
              >
                {selectedListingKind === 'auction' ? 'Auction' : 'Fixed price'}
                <X className="ml-1 h-3 w-3" />
              </Button>
            )}
            {selectedRegions.map((region) => (
              <Button
                key={`region-${region}`}
                onClick={() => onRegionsChange?.(selectedRegions.filter((item) => item !== region))}
                stellar="primary-outline"
                size="sm"
                className="h-8 text-xs"
                aria-label={`Remove ${region} region filter`}
              >
                Region: {region}
                <X className="ml-1 h-3 w-3" />
              </Button>
            ))}
            {selectedSpecies.map((species) => (
              <Button
                key={`species-${species}`}
                onClick={() =>
                  onSpeciesChange?.(selectedSpecies.filter((item) => item !== species))
                }
                stellar="primary-outline"
                size="sm"
                className="h-8 text-xs"
                aria-label={`Remove ${species} species filter`}
              >
                Species: {species}
                <X className="ml-1 h-3 w-3" />
              </Button>
            ))}
            {selectedMethodologies.map((methodology) => (
              <Button
                key={`methodology-${methodology}`}
                onClick={() =>
                  onMethodologiesChange?.(
                    selectedMethodologies.filter((item) => item !== methodology)
                  )
                }
                stellar="primary-outline"
                size="sm"
                className="h-8 text-xs"
                aria-label={`Remove ${methodology} methodology filter`}
              >
                Methodology: {methodology}
                <X className="ml-1 h-3 w-3" />
              </Button>
            ))}
            {selectedVintages.map((vintage) => (
              <Button
                key={`vintage-${vintage}`}
                onClick={() =>
                  onVintagesChange?.(selectedVintages.filter((item) => item !== vintage))
                }
                stellar="primary-outline"
                size="sm"
                className="h-8 text-xs"
                aria-label={`Remove ${vintage} vintage filter`}
              >
                Vintage: {vintage}
                <X className="ml-1 h-3 w-3" />
              </Button>
            ))}
            {(minPrice != null || maxPrice != null) && (
              <Button
                onClick={() => onPriceRangeChange?.(null, null)}
                stellar="primary-outline"
                size="sm"
                className="h-8 text-xs"
                aria-label="Remove price range filter"
              >
                Price: {minPrice != null ? `$${minPrice}` : 'Any'} –{' '}
                {maxPrice != null ? `$${maxPrice}` : 'Any'}
                <X className="ml-1 h-3 w-3" />
              </Button>
            )}
            {searchQuery && (
              <Button
                onClick={handleClearSearch}
                stellar="primary-outline"
                size="sm"
                className="h-8 text-xs"
                aria-label="Clear search query"
              >
                Search: {searchQuery.length > 20 ? `${searchQuery.slice(0, 20)}...` : searchQuery}
                <X className="ml-1 h-3 w-3" />
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
