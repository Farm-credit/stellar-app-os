/**
 * URL query-param helpers for the marketplace filter and sort state.
 *
 * Issue #404: filters and sort order live in the URL so that filtered views
 * can be shared, bookmarked and restored on page load without a page reload.
 */

import type { FundingStatus, ListingKind, ProjectType, SortOption } from '@/lib/types/marketplace';
import {
  SUSTAINABILITY_CERTIFICATIONS,
  type SustainabilityCertification,
} from '@/lib/types/issue-1374-1377';

export const MARKETPLACE_PROJECT_TYPES: readonly ProjectType[] = [
  'Reforestation',
  'Renewable Energy',
  'Mangrove Restoration',
  'Sustainable Agriculture',
  'Other',
];

export const MARKETPLACE_FUNDING_STATUSES: readonly FundingStatus[] = [
  'Open',
  'Closing Soon',
  'Fully Funded',
];

export const MARKETPLACE_LISTING_KINDS: readonly ListingKind[] = ['fixed', 'auction'];

export const MARKETPLACE_CERTIFICATION_PROVIDERS = ['verra', 'gold-standard'] as const;
export type MarketplaceCertificationProvider = (typeof MARKETPLACE_CERTIFICATION_PROVIDERS)[number];

export const MARKETPLACE_SORT_OPTIONS: readonly SortOption[] = [
  'date-newest',
  'date-oldest',
  'price-asc',
  'price-desc',
  'alphabetical',
  'funded',
  'ending-soon',
];

export const MARKETPLACE_PAGE_SIZE = 9;

export const MARKETPLACE_FILTER_PARAM_KEYS = [
  'type',
  'fundingStatus',
  'certification',
  'kind',
  'provider',
  'vintageMin',
  'vintageMax',
  'region',
  'species',
  'methodology',
  'priceMin',
  'priceMax',
  'search',
] as const;

export type MarketplaceFilterParamKey = (typeof MARKETPLACE_FILTER_PARAM_KEYS)[number];

export interface MarketplaceFilterState {
  type: ProjectType | null;
  fundingStatus: FundingStatus | null;
  certification: SustainabilityCertification | null;
  kind: ListingKind | null;
  provider: MarketplaceCertificationProvider | null;
  vintageMin: number | null;
  vintageMax: number | null;
  regions: string[];
  species: string[];
  methodologies: string[];
  priceMin: number | null;
  priceMax: number | null;
}

export const DEFAULT_MARKETPLACE_FILTER_STATE: MarketplaceFilterState = {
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
};

type SearchParamsLike = Pick<URLSearchParams, 'get' | 'getAll'>;

function isOneOf<T extends string>(
  value: string | null | undefined,
  options: readonly T[]
): value is T {
  return typeof value === 'string' && (options as readonly string[]).includes(value);
}

function parseIntegerInRange(
  raw: string | null | undefined,
  min: number,
  max: number
): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) return null;
  return parsed;
}

function parseNonNegativeNumber(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined || raw.trim() === '') return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

function parseMultiValue(params: SearchParamsLike, key: string): string[] {
  const seen = new Set<string>();
  const values: string[] = [];
  for (const raw of params.getAll(key)) {
    if (typeof raw !== 'string') continue;
    const value = raw.trim();
    if (!value) continue;
    const normalized = value.toLowerCase();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    values.push(value);
  }
  return values;
}

/**
 * Parse the marketplace filter state from URL search params.
 *
 * Invalid or unknown values are ignored so a malformed URL falls back to the
 * default (unfiltered) view instead of throwing. `overrides` takes precedence
 * over parsed values for fields the caller already resolved.
 */
export function parseMarketplaceFilters(
  params: SearchParamsLike,
  overrides: Partial<MarketplaceFilterState> = {}
): MarketplaceFilterState {
  const rawType = params.get('type');
  const rawFundingStatus = params.get('fundingStatus');
  const rawCertification = params.get('certification');
  const rawKind = params.get('kind');
  const rawProvider = params.get('provider');

  const parsed: MarketplaceFilterState = {
    type: isOneOf(rawType, MARKETPLACE_PROJECT_TYPES) ? rawType : null,
    fundingStatus: isOneOf(rawFundingStatus, MARKETPLACE_FUNDING_STATUSES)
      ? rawFundingStatus
      : null,
    certification: isOneOf(rawCertification, SUSTAINABILITY_CERTIFICATIONS)
      ? rawCertification
      : null,
    kind: isOneOf(rawKind, MARKETPLACE_LISTING_KINDS) ? rawKind : null,
    provider: isOneOf(rawProvider, MARKETPLACE_CERTIFICATION_PROVIDERS) ? rawProvider : null,
    vintageMin: parseIntegerInRange(params.get('vintageMin'), 2000, 2100),
    vintageMax: parseIntegerInRange(params.get('vintageMax'), 2000, 2100),
    regions: parseMultiValue(params, 'region'),
    species: parseMultiValue(params, 'species'),
    methodologies: parseMultiValue(params, 'methodology'),
    priceMin: parseNonNegativeNumber(params.get('priceMin')),
    priceMax: parseNonNegativeNumber(params.get('priceMax')),
  };

  return {
    ...parsed,
    ...Object.fromEntries(Object.entries(overrides).filter(([, value]) => value !== undefined)),
  } as MarketplaceFilterState;
}

/**
 * Write the marketplace filter state into a URLSearchParams object.
 *
 * Single-value keys are replaced (never duplicated) and multi-value keys are
 * written as repeated params. Absent values are removed from the params.
 */
export function serializeMarketplaceFilters(
  filters: Partial<MarketplaceFilterState>,
  params: URLSearchParams = new URLSearchParams()
): URLSearchParams {
  const setSingle = (key: string, value: string | number | null | undefined) => {
    if (value === null || value === undefined || value === '') {
      params.delete(key);
    } else {
      params.set(key, String(value));
    }
  };

  const setMulti = (key: string, values: string[] | undefined) => {
    params.delete(key);
    if (!values) return;
    for (const value of values) {
      const trimmed = value.trim();
      if (trimmed) params.append(key, trimmed);
    }
  };

  if ('type' in filters) setSingle('type', filters.type);
  if ('fundingStatus' in filters) setSingle('fundingStatus', filters.fundingStatus);
  if ('certification' in filters) setSingle('certification', filters.certification);
  if ('kind' in filters) setSingle('kind', filters.kind);
  if ('provider' in filters) setSingle('provider', filters.provider);
  if ('vintageMin' in filters) setSingle('vintageMin', filters.vintageMin);
  if ('vintageMax' in filters) setSingle('vintageMax', filters.vintageMax);
  if ('priceMin' in filters) setSingle('priceMin', filters.priceMin);
  if ('priceMax' in filters) setSingle('priceMax', filters.priceMax);
  if ('regions' in filters) setMulti('region', filters.regions);
  if ('species' in filters) setMulti('species', filters.species);
  if ('methodologies' in filters) setMulti('methodology', filters.methodologies);

  return params;
}

/**
 * Count the active filters represented by a filter state.
 * The search query is counted separately by callers because it lives outside
 * the filter state.
 */
export function countActiveFilters(filters: MarketplaceFilterState): number {
  return [
    filters.type,
    filters.fundingStatus,
    filters.certification,
    filters.kind,
    filters.provider,
    filters.vintageMin,
    filters.vintageMax,
    filters.priceMin,
    filters.priceMax,
    filters.regions.length > 0 ? filters.regions : null,
    filters.species.length > 0 ? filters.species : null,
    filters.methodologies.length > 0 ? filters.methodologies : null,
  ].filter((value) => value !== null).length;
}

/** Validate and fall back to the default sort option. */
export function normalizeMarketplaceSort(sort?: string | null): SortOption {
  return isOneOf(sort, MARKETPLACE_SORT_OPTIONS) ? sort : 'date-newest';
}

/** Validate a page number from the URL. */
export function normalizeMarketplacePage(page?: string | null): number {
  const parsed = Number(page);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
}
