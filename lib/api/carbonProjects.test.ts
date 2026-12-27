import { describe, expect, it, vi } from 'vitest';
import {
  fetchCarbonProject,
  fetchCarbonProjects,
  parseCarbonProjectsEnvelope,
  parseCarbonProjectsResponse,
} from './carbonProjects';

const project = {
  id: 'proj-001',
  name: 'Amazon Rainforest Reforestation',
  description: 'Amazon restoration',
  vintageYear: 2023,
  pricePerTon: 45.5,
  availableSupply: 1250.75,
  isOutOfStock: false,
  type: 'Reforestation' as const,
  location: 'Brazil, Amazon Basin',
  coordinates: { latitude: -3.4653, longitude: -62.2159 },
  coBenefits: ['Biodiversity'],
  verificationStatus: 'Gold Standard' as const,
};

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
  } as Response;
}

describe('carbonProjects API client', () => {
  it('parses raw arrays and API envelopes', () => {
    expect(parseCarbonProjectsResponse([project])).toEqual([project]);
    expect(parseCarbonProjectsResponse({ projects: [project] })).toEqual([project]);
    expect(parseCarbonProjectsEnvelope({ projects: [project], timestamp: 123 })).toEqual({
      projects: [project],
      timestamp: 123,
    });
  });

  it('rejects malformed project payloads', () => {
    expect(() => parseCarbonProjectsResponse(null)).toThrow('Invalid carbon projects response');
    expect(() => parseCarbonProjectsResponse({ projects: [{ id: 'missing-fields' }] })).toThrow(
      'Invalid carbon projects response'
    );
  });

  it('fetches live projects with no-store caching', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ projects: [project] }));

    const result = await fetchCarbonProjects({ fetchImpl: fetchImpl as unknown as typeof fetch });

    expect(result).toEqual([project]);
    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/credits/projects',
      expect.objectContaining({
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      })
    );
  });

  it('throws a descriptive error when the API responds with a failure status', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ error: 'db down' }, false, 500));

    await expect(
      fetchCarbonProjects({ fetchImpl: fetchImpl as unknown as typeof fetch })
    ).rejects.toThrow('Failed to load carbon projects (status 500)');
  });

  it('looks up a single project by id', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ projects: [project] }));

    await expect(
      fetchCarbonProject('proj-001', { fetchImpl: fetchImpl as unknown as typeof fetch })
    ).resolves.toEqual(project);
    await expect(
      fetchCarbonProject('missing', { fetchImpl: fetchImpl as unknown as typeof fetch })
    ).resolves.toBeNull();
  });
});
