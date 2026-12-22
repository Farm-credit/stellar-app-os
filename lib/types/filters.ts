import { z } from 'zod';
import type { ProjectType, VerificationStatus } from './carbon';

export interface ProjectFilters {
  search?: string;
  types: ProjectType[];
  locations: string[];
  priceRange: {
    min: number;
    max: number;
  };
  coBenefits: string[];
  certificationStandards: (VerificationStatus | string)[];
}

export interface FilterSidebarProps {
  filters: ProjectFilters;
  onFiltersChange: (filters: ProjectFilters) => void;
  availableTypes: ProjectType[];
  availableLocations: string[];
  availableCoBenefits: string[];
  availableStandards?: string[];
  priceRange: {
    min: number;
    max: number;
  };
  isOpen?: boolean;
  onClose?: () => void;
}

export function createDefaultFilters(priceRange?: { min: number; max: number }): ProjectFilters {
  return {
    search: '',
    types: [],
    locations: [],
    priceRange: priceRange || {
      min: 0,
      max: 100,
    },
    coBenefits: [],
    certificationStandards: [],
  };
}

export const DEFAULT_FILTERS: ProjectFilters = createDefaultFilters();

/* -------------------------------------------------------------------------- */
/*                    Multi-facet marketplace filter types                    */
/* -------------------------------------------------------------------------- */

export const MARKETPLACE_PRICE_BOUNDS = {
  min: 0,
  max: 1000,
} as const;

export const MARKETPLACE_VINTAGE_BOUNDS = {
  min: 1990,
  max: 2100,
} as const;

const trimmedString = z.string().trim().min(1);

export const marketplacePriceRangeSchema = z
  .object({
    min: z.number().finite().min(MARKETPLACE_PRICE_BOUNDS.min),
    max: z.number().finite().max(MARKETPLACE_PRICE_BOUNDS.max),
  })
  .refine((range) => range.min <= range.max, {
    message: 'Minimum price must be less than or equal to maximum price',
    path: ['min'],
  });

export const marketplaceFiltersSchema = z.object({
  search: z.string().trim().optional(),
  regions: z.array(trimmedString).default([]),
  species: z.array(trimmedString).default([]),
  methodologies: z.array(trimmedString).default([]),
  vintages: z
    .array(
      z
        .number()
        .int()
        .min(MARKETPLACE_VINTAGE_BOUNDS.min)
        .max(MARKETPLACE_VINTAGE_BOUNDS.max),
    )
    .default([]),
  priceRange: marketplacePriceRangeSchema.default({
    min: MARKETPLACE_PRICE_BOUNDS.min,
    max: MARKETPLACE_PRICE_BOUNDS.max,
  }),
});

export type MarketplaceFilters = z.infer<typeof marketplaceFiltersSchema>;

export type MarketplaceFilterKey = keyof MarketplaceFilters;

export type MarketplaceFilterChipKind =
  | 'search'
  | 'region'
  | 'species'
  | 'methodology'
  | 'vintage'
  | 'priceRange';

export interface MarketplaceFilterChip {
  /** Stable identifier, e.g. `region:brazil` or `priceRange:10-50`. */
  id: string;
  kind: MarketplaceFilterChipKind;
  /** Human readable label rendered inside the chip. */
  label: string;
  /** Value that should be removed when the chip is dismissed. */
  value: string | number | { min: number; max: number };
}

export const DEFAULT_MARKETPLACE_FILTERS: MarketplaceFilters = {
  search: '',
  regions: [],
  species: [],
  methodologies: [],
  vintages: [],
  priceRange: {
    min: MARKETPLACE_PRICE_BOUNDS.min,
    max: MARKETPLACE_PRICE_BOUNDS.max,
  },
};

export function createDefaultMarketplaceFilters(
  overrides: Partial<MarketplaceFilters> = {},
): MarketplaceFilters {
  return {
    ...DEFAULT_MARKETPLACE_FILTERS,
    ...overrides,
    regions: overrides.regions ? [...overrides.regions] : [],
    species: overrides.species ? [...overrides.species] : [],
    methodologies: overrides.methodologies ? [...overrides.methodologies] : [],
    vintages: overrides.vintages ? [...overrides.vintages] : [],
    priceRange: overrides.priceRange
      ? { ...overrides.priceRange }
      : { ...DEFAULT_MARKETPLACE_FILTERS.priceRange },
  };
}

/* -------------------------------------------------------------------------- */
/*                        URL query serialization helpers                     */
/* -------------------------------------------------------------------------- */

export const MARKETPLACE_FILTER_QUERY_KEYS = {
  search: 'q',
  regions: 'region',
  species: 'species',
  methodologies: 'methodology',
  vintages: 'vintage',
  priceMin: 'priceMin',
  priceMax: 'priceMax',
} as const;

type QueryValue = string | string[] | null | undefined;

export type MarketplaceFilterQueryInput =
  | URLSearchParams
  | Record<string, QueryValue>
  | string;

function toSearchParams(input: MarketplaceFilterQueryInput): URLSearchParams {
  if (input instanceof URLSearchParams) {
    return new URLSearchParams(input);
  }
  if (typeof input === 'string') {
    const normalized = input.startsWith('?') ? input.slice(1) : input;
    return new URLSearchParams(normalized);
  }
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== null && item !== undefined && item !== '') {
          params.append(key, String(item));
        }
      }
    } else if (value !== '') {
      params.append(key, String(value));
    }
  }
  return params;
}

function readMultiValue(params: URLSearchParams, key: string): string[] {
  const values: string[] = [];
  for (const raw of params.getAll(key)) {
    for (const part of raw.split(',')) {
      const trimmed = part.trim();
      if (trimmed.length > 0 && !values.includes(trimmed)) {
        values.push(trimmed);
      }
    }
  }
  return values;
}

function readNumber(params: URLSearchParams, key: string): number | undefined {
  const raw = params.get(key);
  if (raw === null || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Parses marketplace filters from a URL query string, `URLSearchParams`, or a
 * plain record. Invalid values are dropped and defaults are applied so that
 * malformed deep links never throw.
 */
export function parseMarketplaceFiltersFromQuery(
  input: MarketplaceFilterQueryInput,
): MarketplaceFilters {
  const params = toSearchParams(input);

  const search = params.get(MARKETPLACE_FILTER_QUERY_KEYS.search)?.trim() ?? '';

  const regions = readMultiValue(params, MARKETPLACE_FILTER_QUERY_KEYS.regions);
  const species = readMultiValue(params, MARKETPLACE_FILTER_QUERY_KEYS.species);
  const methodologies = readMultiValue(params, MARKETPLACE_FILTER_QUERY_KEYS.methodologies);

  const vintages = readMultiValue(params, MARKETPLACE_FILTER_QUERY_KEYS.vintages)
    .map((value) => Number(value))
    .filter(
      (value): value is number =>
        Number.isInteger(value) &&
        value >= MARKETPLACE_VINTAGE_BOUNDS.min &&
        value <= MARKETPLACE_VINTAGE_BOUNDS.max,
    )
    .filter((value, index, arr) => arr.indexOf(value) === index)
    .sort((a, b) => a - b);

  const rawMin = readNumber(params, MARKETPLACE_FILTER_QUERY_KEYS.priceMin);
  const rawMax = readNumber(params, MARKETPLACE_FILTER_QUERY_KEYS.priceMax);

  const min = clamp(
    rawMin ?? MARKETPLACE_PRICE_BOUNDS.min,
    MARKETPLACE_PRICE_BOUNDS.min,
    MARKETPLACE_PRICE_BOUNDS.max,
  );
  const max = clamp(
    rawMax ?? MARKETPLACE_PRICE_BOUNDS.max,
    MARKETPLACE_PRICE_BOUNDS.min,
    MARKETPLACE_PRICE_BOUNDS.max,
  );

  const priceRange = min <= max ? { min, max } : { min: max, max: min };

  const candidate: MarketplaceFilters = {
    search,
    regions,
    species,
    methodologies,
    vintages,
    priceRange,
  };

  const parsed = marketplaceFiltersSchema.safeParse(candidate);
  if (parsed.success) {
    return parsed.data;
  }
  return createDefaultMarketplaceFilters({
    search,
    regions,
    species,
    methodologies,
    vintages,
  });
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Serializes marketplace filters into a `URLSearchParams` instance. Default
 * values are omitted so that URLs stay clean and shareable.
 */
export function serializeMarketplaceFiltersToSearchParams(
  filters: MarketplaceFilters,
): URLSearchParams {
  const params = new URLSearchParams();

  const search = filters.search?.trim();
  if (search) {
    params.set(MARKETPLACE_FILTER_QUERY_KEYS.search, search);
  }

  for (const region of filters.regions) {
    params.append(MARKETPLACE_FILTER_QUERY_KEYS.regions, region);
  }
  for (const item of filters.species) {
    params.append(MARKETPLACE_FILTER_QUERY_KEYS.species, item);
  }
  for (const item of filters.methodologies) {
    params.append(MARKETPLACE_FILTER_QUERY_KEYS.methodologies, item);
  }
  for (const vintage of filters.vintages) {
    params.append(MARKETPLACE_FILTER_QUERY_KEYS.vintages, String(vintage));
  }

  if (filters.priceRange.min !== MARKETPLACE_PRICE_BOUNDS.min) {
    params.set(MARKETPLACE_FILTER_QUERY_KEYS.priceMin, String(filters.priceRange.min));
  }
  if (filters.priceRange.max !== MARKETPLACE_PRICE_BOUNDS.max) {
    params.set(MARKETPLACE_FILTER_QUERY_KEYS.priceMax, String(filters.priceRange.max));
  }

  return params;
}

/**
 * Serializes marketplace filters into a query string (without the leading `?`).
 */
export function serializeMarketplaceFiltersToQuery(filters: MarketplaceFilters): string {
  return serializeMarketplaceFiltersToSearchParams(filters).toString();
}

/**
 * Builds a full marketplace URL (path + query) for the given filters.
 */
export function buildMarketplaceUrl(
  filters: MarketplaceFilters,
  basePath = '/marketplace',
): string {
  const query = serializeMarketplaceFiltersToQuery(filters);
  return query ? `${basePath}?${query}` : basePath;
}

/* -------------------------------------------------------------------------- */
/*                    Active-filter chips & removal helpers                   */
/* -------------------------------------------------------------------------- */

export function getActiveMarketplaceFilterChips(
  filters: MarketplaceFilters,
): MarketplaceFilterChip[] {
  const chips: MarketplaceFilterChip[] = [];

  const search = filters.search?.trim();
  if (search) {
    chips.push({
      id: `search:${search}`,
      kind: 'search',
      label: `Search: ${search}`,
      value: search,
    });
  }

  for (const region of filters.regions) {
    chips.push({
      id: `region:${region}`,
      kind: 'region',
      label: region,
      value: region,
    });
  }

  for (const item of filters.species) {
    chips.push({
      id: `species:${item}`,
      kind: 'species',
      label: item,
      value: item,
    });
  }

  for (const item of filters.methodologies) {
    chips.push({
      id: `methodology:${item}`,
      kind: 'methodology',
      label: item,
      value: item,
    });
  }

  for (const vintage of filters.vintages) {
    chips.push({
      id: `vintage:${vintage}`,
      kind: 'vintage',
      label: String(vintage),
      value: vintage,
    });
  }

  const { min, max } = filters.priceRange;
  if (min !== MARKETPLACE_PRICE_BOUNDS.min || max !== MARKETPLACE_PRICE_BOUNDS.max) {
    chips.push({
      id: `priceRange:${min}-${max}`,
      kind: 'priceRange',
      label: `$${min} - $${max}`,
      value: { min, max },
    });
  }

  return chips;
}

export function hasActiveMarketplaceFilters(filters: MarketplaceFilters): boolean {
  return getActiveMarketplaceFilterChips(filters).length > 0;
}

/**
 * Removes a single active filter chip from the current filter state, returning
 * a new immutable filters object.
 */
export function removeMarketplaceFilterChip(
  filters: MarketplaceFilters,
  chip: MarketplaceFilterChip | string,
): MarketplaceFilters {
  const kind = typeof chip === 'string' ? chip.split(':')[0] : chip.kind;
  const value = typeof chip === 'string' ? chip.slice(chip.indexOf(':') + 1) : chip.value;

  switch (kind) {
    case 'search':
      return { ...filters, search: '' };
    case 'region':
      return {
        ...filters,
        regions: filters.regions.filter((region) => region !== value),
      };
    case 'species':
      return {
        ...filters,
        species: filters.species.filter((item) => item !== value),
      };
    case 'methodology':
      return {
        ...filters,
        methodologies: filters.methodologies.filter((item) => item !== value),
      };
    case 'vintage':
      return {
        ...filters,
        vintages: filters.vintages.filter((vintage) => String(vintage) !== String(value)),
      };
    case 'priceRange':
      return {
        ...filters,
        priceRange: { ...DEFAULT_MARKETPLACE_FILTERS.priceRange },
      };
    default:
      return filters;
  }
}

/**
 * Resets all marketplace filters back to their default values.
 */
export function resetMarketplaceFilters(): MarketplaceFilters {
  return createDefaultMarketplaceFilters();
}

/**
 * Toggles a value within a multi-select facet, returning a new filters object.
 */
export function toggleMarketplaceFacetValue(
  filters: MarketplaceFilters,
  facet: 'regions' | 'species' | 'methodologies',
  value: string,
): MarketplaceFilters {
  const current = filters[facet];
  const next = current.includes(value)
    ? current.filter((item) => item !== value)
    : [...current, value];
  return { ...filters, [facet]: next };
}

/**
 * Toggles a vintage year within the vintage facet.
 */
export function toggleMarketplaceVintage(
  filters: MarketplaceFilters,
  vintage: number,
): MarketplaceFilters {
  const current = filters.vintages;
  const next = current.includes(vintage)
    ? current.filter((item) => item !== vintage)
    : [...current, vintage].sort((a, b) => a - b);
  return { ...filters, vintages: next };
}

/**
 * Validates arbitrary input as marketplace filters, returning defaults on
 * failure. Useful for API route handlers and server-side filtering.
 */
export function validateMarketplaceFilters(input: unknown): MarketplaceFilters {
  const parsed = marketplaceFiltersSchema.safeParse(input);
  if (parsed.success) {
    return parsed.data;
  }
  return createDefaultMarketplaceFilters();
}
</｜｜DSML｜｜ parameter>
</｜｜DSML｜｜ invoke>
</｜｜DSML｜｜ calls>