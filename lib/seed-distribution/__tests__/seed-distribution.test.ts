import { describe, expect, it } from 'vitest';
import {
  buildDistributionChain,
  nextSeedStage,
  parseAppendProvenanceInput,
  parseCreateSeedBankInput,
  parseCreateSeedBatchInput,
  parseCreateSeedDistributionInput,
  parsePlantDistributionInput,
  summarisePartnerInventory,
  summariseSeedBankInventory,
  validateSeedBatchTransition,
} from '@/lib/seed-distribution/service';
import type {
  SeedBank,
  SeedBatch,
  SeedDistribution,
  SeedProvenanceEvent,
} from '@/types/seed-batch';

const bank: SeedBank = {
  id: '1',
  name: 'Riverside Seed Bank',
  partnerOrg: 'Green Futures',
  location: 'Riverside',
  countryCode: 'KE',
  region: 'Rift Valley',
  capacityKg: 500,
  usedKg: 100,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const batches: SeedBatch[] = [
  {
    id: '10',
    batchCode: 'SB-2026-001',
    species: 'Moringa',
    seedBankId: '1',
    collectionSite: 'Riverside Woodland',
    collectedAt: '2026-01-02T00:00:00.000Z',
    quantityKg: 100,
    quantityRemainingKg: 100,
    stage: 'storage',
    createdAt: '2026-01-02T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  },
  {
    id: '11',
    batchCode: 'SB-2026-002',
    species: 'Acacia',
    seedBankId: '1',
    collectionSite: 'Acacia Ridge',
    collectedAt: '2026-01-03T00:00:00.000Z',
    quantityKg: 50,
    quantityRemainingKg: 20,
    stage: 'distribution',
    createdAt: '2026-01-03T00:00:00.000Z',
    updatedAt: '2026-01-03T00:00:00.000Z',
  },
  {
    id: '12',
    batchCode: 'SB-2026-003',
    species: 'Moringa',
    seedBankId: '1',
    collectionSite: 'Riverside Woodland',
    collectedAt: '2026-01-04T00:00:00.000Z',
    quantityKg: 30,
    quantityRemainingKg: 0,
    stage: 'planting',
    createdAt: '2026-01-04T00:00:00.000Z',
    updatedAt: '2026-01-04T00:00:00.000Z',
  },
];

const distributions: SeedDistribution[] = [
  {
    id: '20',
    batchId: '11',
    nurseryName: 'Riverside Nursery',
    plantingSiteName: 'North Field',
    quantityKg: 30,
    status: 'in_transit',
    distributedAt: '2026-01-05T00:00:00.000Z',
    createdAt: '2026-01-05T00:00:00.000Z',
    updatedAt: '2026-01-05T00:00:00.000Z',
  },
];

describe('seed distribution input parsing', () => {
  it('parses a valid seed batch and defaults the quantity alias', () => {
    const parsed = parseCreateSeedBatchInput({
      species: '  Moringa  ',
      collectionSite: 'Riverside Woodland',
      quantity: 25,
      seedBankId: 1,
    });
    expect(parsed.species).toBe('Moringa');
    expect(parsed.collectionSite).toBe('Riverside Woodland');
    expect(parsed.quantityKg).toBe(25);
    expect(parsed.seedBankId).toBe('1');
  });

  it('rejects incomplete seed batches', () => {
    expect(() => parseCreateSeedBatchInput({ species: 'Moringa' })).toThrow();
    expect(() =>
      parseCreateSeedBatchInput({
        species: 'Moringa',
        collectionSite: 'Riverside',
        quantityKg: 0,
        seedBankId: '1',
      })
    ).toThrow(/greater than zero/);
  });

  it('parses provenance events with a valid stage', () => {
    const parsed = parseAppendProvenanceInput({
      type: 'storage',
      location: 'Cold room',
      actor: 'Seed bank team',
    });
    expect(parsed.stage).toBe('storage');
    expect(() => parseAppendProvenanceInput({ stage: 'unknown' })).toThrow();
  });

  it('parses distribution aliases and validates nursery and quantity', () => {
    const parsed = parseCreateSeedDistributionInput({
      batchId: 10,
      nursery: 'Riverside Nursery',
      plantingSite: 'North Field',
      quantityKg: 12,
    });
    expect(parsed.batchId).toBe('10');
    expect(parsed.nurseryName).toBe('Riverside Nursery');
    expect(parsed.plantingSiteName).toBe('North Field');
    expect(parsed.nursery).toBe('Riverside Nursery');
    expect(() => parseCreateSeedDistributionInput({ batchId: '10', quantityKg: 5 })).toThrow(
      /nurseryName/
    );
  });

  it('requires a tree profile when planting a distribution', () => {
    expect(parsePlantDistributionInput({ treeProfileId: 'tree-001' }).treeProfileId).toBe(
      'tree-001'
    );
    expect(() => parsePlantDistributionInput({})).toThrow(/treeProfileId/);
  });

  it('parses seed banks and normalises country codes', () => {
    const parsed = parseCreateSeedBankInput({
      name: 'Riverside Seed Bank',
      partnerOrg: 'Green Futures',
      location: 'Riverside',
      countryCode: 'ke',
      capacityKg: 500,
    });
    expect(parsed.countryCode).toBe('KE');
    expect(() =>
      parseCreateSeedBankInput({
        name: 'Bad',
        partnerOrg: 'Green Futures',
        location: 'Riverside',
        countryCode: 'KEN',
        capacityKg: 500,
      })
    ).toThrow(/2-letter/);
  });
});

describe('seed batch lifecycle transitions', () => {
  it('only allows the next lifecycle stage', () => {
    expect(nextSeedStage('collection')).toBe('storage');
    expect(nextSeedStage('storage')).toBe('distribution');
    expect(nextSeedStage('distribution')).toBe('planting');
    expect(nextSeedStage('planting')).toBeUndefined();
    expect(validateSeedBatchTransition('collection', 'storage').valid).toBe(true);
    expect(validateSeedBatchTransition('collection', 'planting').valid).toBe(false);
    expect(validateSeedBatchTransition('planting', 'planting').valid).toBe(false);
  });

  it('builds a distribution chain from provenance events', () => {
    const events: SeedProvenanceEvent[] = [
      {
        id: 'e1',
        batchId: '10',
        stage: 'collection',
        occurredAt: '2026-01-02T00:00:00.000Z',
        location: 'Riverside Woodland',
        actor: 'Collector',
        createdAt: '2026-01-02T00:00:00.000Z',
      },
      {
        id: 'e2',
        batchId: '10',
        stage: 'storage',
        occurredAt: '2026-01-03T00:00:00.000Z',
        location: 'Cold room',
        createdAt: '2026-01-03T00:00:00.000Z',
      },
    ];
    const chain = buildDistributionChain(batches[0], events);
    expect(chain).toHaveLength(2);
    expect(chain[1].stage).toBe('storage');
  });
});

describe('seed bank inventory summary', () => {
  it('aggregates batches and distributions per seed bank', () => {
    const summary = summariseSeedBankInventory(bank, batches, distributions);
    expect(summary.totalBatches).toBe(3);
    expect(summary.totalQuantityKg).toBe(180);
    expect(summary.storedQuantityKg).toBe(100);
    expect(summary.inNurseryQuantityKg).toBe(50);
    expect(summary.plantedQuantityKg).toBe(30);
    expect(summary.activeDistributions).toBe(1);
    expect(summary.bySpecies).toEqual({ Moringa: 130, Acacia: 50 });
    expect(summary.byStage).toEqual({
      collection: 0,
      storage: 1,
      distribution: 1,
      planting: 1,
    });
    expect(summary.capacityUsedPercentage).toBe(20);
  });

  it('combines multiple seed banks for a partner dashboard', () => {
    const secondBank: SeedBank = {
      ...bank,
      id: '2',
      name: 'Highland Seed Bank',
      capacityKg: 500,
    };
    const secondBatch: SeedBatch = {
      ...batches[0],
      id: '13',
      batchCode: 'SB-2026-004',
      seedBankId: '2',
      quantityKg: 40,
    };
    const partner = summarisePartnerInventory(
      [bank, secondBank],
      [...batches, secondBatch],
      distributions
    );
    expect(partner.totalBatches).toBe(4);
    expect(partner.totalQuantityKg).toBe(220);
    expect(partner.storedQuantityKg).toBe(140);
    expect(partner.capacityKg).toBe(1000);
  });
});
