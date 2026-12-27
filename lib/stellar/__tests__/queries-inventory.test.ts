import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  getCarbonCreditsContractState: vi.fn(),
}));

vi.mock('@/lib/db/client', () => ({
  query: mocks.query,
}));

vi.mock('@/lib/stellar/carbon-credits', () => ({
  getCarbonCreditsContractState: mocks.getCarbonCreditsContractState,
}));

import { fetchCarbonProjectById, fetchCarbonProjectInventory } from '../queries';

const dbRow = {
  id: 'proj-001',
  name: 'Amazon Rainforest Reforestation',
  location: 'Brazil, Amazon Basin',
  country: 'Brazil',
  project_type: 'Reforestation',
  registry: 'Gold Standard',
  registry_project_id: 'GS-1001',
  methodology: 'Reforestation and Afforestation',
  vintage_year: 2023,
  price_per_ton: '45.50',
  total_supply: '1250.75',
  available_supply: '1250.75',
  retired_supply: '0',
  co2_tonnes: '1250.75',
  verification_status: 'verified',
  contract_project_id: 'amazon_rainforest',
  image_url: null,
  description: 'Amazon restoration',
  co_benefits: '["Biodiversity", "Water Conservation"]',
  latitude: '-3.4653',
  longitude: '-62.2159',
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-02T00:00:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('live carbon project inventory queries', () => {
  it('reconciles PostgreSQL project metadata with Soroban contract supply', async () => {
    mocks.query.mockResolvedValue([dbRow]);
    mocks.getCarbonCreditsContractState.mockResolvedValue({
      totalSupply: 900,
      availableSupply: 850,
      retiredSupply: 50,
    });

    const result = await fetchCarbonProjectInventory();

    expect(mocks.getCarbonCreditsContractState).toHaveBeenCalledWith('amazon_rainforest');
    expect(result.projects).toHaveLength(1);
    expect(result.projects[0]).toMatchObject({
      id: 'proj-001',
      pricePerTon: 45.5,
      totalSupply: 900,
      availableSupply: 850,
      retiredSupply: 50,
      coBenefits: ['Biodiversity', 'Water Conservation'],
      latitude: -3.4653,
      longitude: -62.2159,
      onChainSynced: true,
    });
  });

  it('falls back to database supply when contract state is unavailable', async () => {
    mocks.query.mockResolvedValue([dbRow]);
    mocks.getCarbonCreditsContractState.mockRejectedValue(new Error('rpc down'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const result = await fetchCarbonProjectInventory();

    expect(result.projects[0]).toMatchObject({
      totalSupply: 1250.75,
      availableSupply: 1250.75,
      retiredSupply: 0,
      onChainSynced: false,
    });
    warnSpy.mockRestore();
  });

  it('does not query the contract for projects without a contract symbol', async () => {
    mocks.query.mockResolvedValue([{ ...dbRow, contract_project_id: null }]);

    const result = await fetchCarbonProjectInventory();

    expect(mocks.getCarbonCreditsContractState).not.toHaveBeenCalled();
    expect(result.projects[0].onChainSynced).toBe(false);
  });

  it('fetches a single project by id from the live inventory', async () => {
    mocks.query.mockResolvedValue([dbRow]);
    mocks.getCarbonCreditsContractState.mockResolvedValue(null);

    const project = await fetchCarbonProjectById('proj-001');
    const missing = await fetchCarbonProjectById('proj-999');

    expect(project?.id).toBe('proj-001');
    expect(missing).toBeNull();
  });
});
