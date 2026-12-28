import { describe, expect, it } from 'vitest';
import { toCarbonProject } from '../project-mapper';
import type { CarbonProjectInventory } from '@/lib/stellar/queries';

function inventory(overrides: Partial<CarbonProjectInventory> = {}): CarbonProjectInventory {
  return {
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
    totalSupply: 1250.75,
    availableSupply: 1250.75,
    retiredSupply: 0,
    co2Tonnes: 1250.75,
    verificationStatus: 'verified',
    contractProjectId: null,
    imageUrl: null,
    description: 'Amazon restoration',
    coBenefits: ['Biodiversity'],
    latitude: -3.4653,
    longitude: -62.2159,
    onChainSynced: false,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe('toCarbonProject', () => {
  it('maps live inventory fields to the UI carbon project shape', () => {
    expect(toCarbonProject(inventory())).toEqual({
      id: 'proj-001',
      name: 'Amazon Rainforest Reforestation',
      description: 'Amazon restoration',
      vintageYear: 2023,
      pricePerTon: 45.5,
      availableSupply: 1250.75,
      isOutOfStock: false,
      type: 'Reforestation',
      location: 'Brazil, Amazon Basin',
      coordinates: { latitude: -3.4653, longitude: -62.2159 },
      coBenefits: ['Biodiversity'],
      verificationStatus: 'Gold Standard',
    });
  });

  it('marks projects with zero available supply as out of stock', () => {
    const project = toCarbonProject(inventory({ availableSupply: 0 }));

    expect(project.isOutOfStock).toBe(true);
  });

  it('normalizes registry verification standards', () => {
    expect(toCarbonProject(inventory({ registry: 'Verra (VCS)' })).verificationStatus).toBe(
      'Verra (VCS)'
    );
    expect(
      toCarbonProject(
        inventory({ registry: 'Climate Action Reserve', projectType: 'Renewable Energy' })
      )
    ).toMatchObject({
      verificationStatus: 'Climate Action Reserve',
      type: 'Renewable Energy',
    });
    expect(
      toCarbonProject(inventory({ registry: 'Plan Vivo', projectType: 'Mangrove Restoration' }))
        .verificationStatus
    ).toBe('Plan Vivo');
    expect(toCarbonProject(inventory({ registry: 'Unknown Registry' })).verificationStatus).toBe(
      'Pending'
    );
    expect(
      toCarbonProject(inventory({ projectType: 'Unknown Type', verificationStatus: 'pending' }))
    ).toMatchObject({ type: 'Other', verificationStatus: 'Pending' });
  });

  it('falls back to safe defaults for missing description, coordinates, and co-benefits', () => {
    const project = toCarbonProject(
      inventory({
        description: null,
        coBenefits: [],
        latitude: null,
        longitude: null,
      })
    );

    expect(project.description).toBe('');
    expect(project.coBenefits).toEqual([]);
    expect(project.coordinates).toEqual({ latitude: 0, longitude: 0 });
  });
});
