import type { Pool } from 'pg';
import { mockCarbonProjects } from '@/lib/api/mock/carbonProjects';
import { projectMatchesCoBenefit } from '@/lib/utils/filterUtils';
import type { CarbonProject } from '@/lib/types/carbon';

export interface OffsetProjectSearchParams {
  projectType?: string;
  location?: string;
  /** Co-benefits a project must all provide, e.g. `biodiversity`, `water`, `soil`. */
  coBenefits?: string[];
  certificationStandard?: string;
  minPrice?: number;
  maxPrice?: number;
}

export interface OffsetProject {
  id: string;
  name: string;
  projectType: string;
  location: string;
  coBenefits: string[];
  certificationStandard: string;
  price: number;
}

function readParam(
  input: URLSearchParams | Record<string, unknown>,
  key: string
): string | undefined {
  const raw = input instanceof URLSearchParams ? input.get(key) : input[key];
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed === '' ? undefined : trimmed;
}

function readPrice(
  input: URLSearchParams | Record<string, unknown>,
  key: 'minPrice' | 'maxPrice'
): number | undefined {
  const raw = readParam(input, key);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${key} must be a non-negative number`);
  }
  return value;
}

function readList(
  input: URLSearchParams | Record<string, unknown>,
  key: string
): string[] | undefined {
  const raw = input instanceof URLSearchParams ? input.getAll(key).join(',') : input[key];
  const items = Array.isArray(raw)
    ? raw.map(String)
    : typeof raw === 'string'
      ? raw.split(',')
      : [];
  const cleaned = items.map((item) => item.trim()).filter(Boolean);
  return cleaned.length > 0 ? cleaned : undefined;
}

export function parseOffsetProjectSearchParams(
  input: URLSearchParams | Record<string, unknown>
): OffsetProjectSearchParams {
  const minPrice = readPrice(input, 'minPrice');
  const maxPrice = readPrice(input, 'maxPrice');
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
    throw new Error('minPrice must be less than or equal to maxPrice');
  }

  return {
    projectType: readParam(input, 'projectType'),
    location: readParam(input, 'location'),
    coBenefits: readList(input, 'coBenefits'),
    certificationStandard: readParam(input, 'certificationStandard'),
    minPrice,
    maxPrice,
  };
}

function includesCI(haystack: string, needle: string): boolean {
  return haystack.toLowerCase().includes(needle.toLowerCase());
}

function matches(project: CarbonProject, params: OffsetProjectSearchParams): boolean {
  if (params.projectType && project.type.toLowerCase() !== params.projectType.toLowerCase()) {
    return false;
  }
  if (params.location && !includesCI(project.location, params.location)) return false;
  if (
    params.certificationStandard &&
    !includesCI(project.verificationStatus, params.certificationStandard)
  ) {
    return false;
  }
  if (params.minPrice !== undefined && project.pricePerTon < params.minPrice) return false;
  if (params.maxPrice !== undefined && project.pricePerTon > params.maxPrice) return false;
  if (
    params.coBenefits &&
    !params.coBenefits.every((benefit) => projectMatchesCoBenefit(project, benefit))
  ) {
    return false;
  }
  return true;
}

/**
 * Search carbon offset projects by type, location, co-benefits, certification
 * standard and price range. Every supplied filter must match; co-benefits are
 * ANDed so `coBenefits=biodiversity,water` returns projects providing both.
 *
 * The catalogue is served from the in-memory project registry, so `_pool` is
 * accepted only to keep the call signature stable for DB-backed callers.
 */
export function searchOffsetProjects(
  _pool: Pick<Pool, 'query'>,
  params: OffsetProjectSearchParams
): Promise<OffsetProject[]> {
  const results = mockCarbonProjects
    .filter((project) => matches(project, params))
    .map((project): OffsetProject => ({
      id: project.id,
      name: project.name,
      projectType: project.type,
      location: project.location,
      coBenefits: project.coBenefits,
      certificationStandard: project.verificationStatus,
      price: project.pricePerTon,
    }));
  return Promise.resolve(results);
}
