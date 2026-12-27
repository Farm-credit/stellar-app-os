import { z } from 'zod';
import type { CarbonProject } from '@/lib/types/carbon';

const projectTypeSchema = z.enum([
  'Reforestation',
  'Renewable Energy',
  'Mangrove Restoration',
  'Sustainable Agriculture',
  'Other',
]);

const verificationStatusSchema = z.enum([
  'Gold Standard',
  'Verra (VCS)',
  'Climate Action Reserve',
  'Plan Vivo',
  'Pending',
]);

const carbonProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  vintageYear: z.number().int(),
  pricePerTon: z.number().nonnegative(),
  availableSupply: z.number().nonnegative(),
  isOutOfStock: z.boolean(),
  type: projectTypeSchema,
  location: z.string(),
  coordinates: z.object({
    latitude: z.number(),
    longitude: z.number(),
  }),
  coBenefits: z.array(z.string()),
  verificationStatus: verificationStatusSchema,
  sellerId: z.string().optional(),
  sellerName: z.string().optional(),
  sellerTrustScore: z.unknown().optional(),
});

const carbonProjectsResponseSchema = z.object({
  projects: z.array(carbonProjectSchema),
  timestamp: z.number().optional(),
});

export function parseCarbonProjectsResponse(payload: unknown): CarbonProject[] {
  const candidate = Array.isArray(payload)
    ? payload
    : payload &&
        typeof payload === 'object' &&
        Array.isArray((payload as { projects?: unknown }).projects)
      ? (payload as { projects: unknown[] }).projects
      : null;

  if (candidate === null) {
    throw new Error('Invalid carbon projects response');
  }

  const parsed = z.array(carbonProjectSchema).safeParse(candidate);
  if (!parsed.success) {
    throw new Error('Invalid carbon projects response');
  }
  return parsed.data as unknown as CarbonProject[];
}

export function parseCarbonProjectsEnvelope(payload: unknown): {
  projects: CarbonProject[];
  timestamp?: number;
} {
  if (Array.isArray(payload)) {
    return { projects: parseCarbonProjectsResponse(payload) };
  }
  const parsed = carbonProjectsResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error('Invalid carbon projects response');
  }
  return {
    projects: parsed.data.projects as unknown as CarbonProject[],
    timestamp: parsed.data.timestamp,
  };
}

export interface FetchCarbonProjectsOptions {
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export async function fetchCarbonProjects(
  options: FetchCarbonProjectsOptions = {}
): Promise<CarbonProject[]> {
  const fetcher = options.fetchImpl ?? fetch;
  const response = await fetcher('/api/credits/projects', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: options.signal,
  });

  if (!response.ok) {
    throw new Error(`Failed to load carbon projects (status ${response.status})`);
  }

  return parseCarbonProjectsResponse(await response.json());
}

export async function fetchCarbonProject(
  projectId: string,
  options: FetchCarbonProjectsOptions = {}
): Promise<CarbonProject | null> {
  const projects = await fetchCarbonProjects(options);
  return projects.find((project) => project.id === projectId) ?? null;
}
