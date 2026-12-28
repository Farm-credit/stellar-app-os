import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetchCarbonProjectInventory: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock('@/lib/stellar/queries', () => ({
  fetchCarbonProjectInventory: mocks.fetchCarbonProjectInventory,
}));

vi.mock('@/lib/logger', () => ({
  default: {
    error: mocks.loggerError,
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

import { GET } from './route';

const inventoryProject = {
  id: 'proj-001',
  name: 'Amazon Rainforest Reforestation',
  location: 'Brazil, Amazon Basin',
  country: 'Brazil',
  projectType: 'Reforestation',
  registry: 'Gold Standard',
  registryProjectId: 'GS-1001',
  methodology: 'Reforestation and Afforestation',
  vintageYear: 2023,
  pricePerTon: 45.5,
  totalSupply: 100,
  availableSupply: 75,
  retiredSupply: 25,
  co2Tonnes: 100,
  verificationStatus: 'verified',
  contractProjectId: 'amazon_rainforest',
  imageUrl: null,
  description: 'Amazon restoration',
  coBenefits: ['Biodiversity'],
  latitude: -3.4653,
  longitude: -62.2159,
  onChainSynced: true,
  updatedAt: 1_700_000_000_000,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/credits/projects', () => {
  it('returns live projects mapped for the UI with no-store caching', async () => {
    mocks.fetchCarbonProjectInventory.mockResolvedValue({
      projects: [inventoryProject],
      timestamp: 12345,
    });

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(body).toEqual({
      timestamp: 12345,
      projects: [
        {
          id: 'proj-001',
          name: 'Amazon Rainforest Reforestation',
          description: 'Amazon restoration',
          vintageYear: 2023,
          pricePerTon: 45.5,
          availableSupply: 75,
          isOutOfStock: false,
          type: 'Reforestation',
          location: 'Brazil, Amazon Basin',
          coordinates: { latitude: -3.4653, longitude: -62.2159 },
          coBenefits: ['Biodiversity'],
          verificationStatus: 'Gold Standard',
        },
      ],
    });
  });

  it('returns 500 with no-store caching when the inventory query fails', async () => {
    mocks.fetchCarbonProjectInventory.mockRejectedValue(new Error('database unavailable'));

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toEqual({ error: 'Failed to load carbon projects' });
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(mocks.loggerError).toHaveBeenCalled();
  });
});
