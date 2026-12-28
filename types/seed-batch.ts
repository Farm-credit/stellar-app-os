export const SEED_BATCH_STAGES = ['collection', 'storage', 'distribution', 'planting'] as const;

export type SeedBatchStage = (typeof SEED_BATCH_STAGES)[number];
export type SeedBatchStatus = SeedBatchStage;

export const SEED_DISTRIBUTION_STATUSES = [
  'pending',
  'in_transit',
  'received',
  'planted',
  'cancelled',
] as const;

export type SeedDistributionStatus = (typeof SEED_DISTRIBUTION_STATUSES)[number];

export const SEED_PROVENANCE_STAGES = [
  'collection',
  'storage',
  'distribution',
  'planting',
] as const;

export type SeedProvenanceStage = (typeof SEED_PROVENANCE_STAGES)[number];

export interface SeedBank {
  id: string;
  name: string;
  partnerOrg: string;
  location: string;
  countryCode: string;
  region?: string;
  capacityKg: number;
  usedKg: number;
  contactEmail?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SeedProvenanceEvent {
  id: string;
  batchId: string;
  stage: SeedProvenanceStage;
  occurredAt: string;
  location?: string;
  actor?: string;
  notes?: string;
  createdAt: string;
}

export interface SeedDistribution {
  id: string;
  batchId: string;
  batchCode?: string;
  species?: string;
  nurseryId?: string;
  nurseryName?: string;
  plantingSiteId?: string;
  plantingSiteName?: string;
  treeProfileId?: string;
  quantityKg: number;
  status: SeedDistributionStatus;
  distributedAt: string;
  receivedAt?: string;
  plantedAt?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SeedBatch {
  id: string;
  batchCode: string;
  species: string;
  speciesSlug?: string;
  scientificName?: string;
  seedBankId: string;
  seedBankName?: string;
  collectionSite: string;
  collectionSiteId?: string;
  collectedBy?: string;
  collectedAt: string;
  quantityKg: number;
  quantityRemainingKg: number;
  stage: SeedBatchStage;
  storageLocation?: string;
  germinationRate?: number;
  treeProfileId?: string;
  provenanceNotes?: string;
  createdAt: string;
  updatedAt: string;
  provenanceEvents?: SeedProvenanceEvent[];
  distributions?: SeedDistribution[];
}

export interface CreateSeedBatchInput {
  batchCode?: string;
  species: string;
  speciesSlug?: string;
  scientificName?: string;
  seedBankId: string;
  collectionSiteId?: string;
  collectionSite: string;
  collectedBy?: string;
  collectedAt?: string;
  quantityKg: number;
  quantityUnit?: string;
  stage?: SeedBatchStage;
  storageLocation?: string;
  provenanceNotes?: string;
  germinationRate?: number;
  treeProfileId?: string;
}

export interface AdvanceSeedBatchInput {
  stage?: SeedBatchStage;
  location?: string;
  actor?: string;
  notes?: string;
}

export interface AppendSeedProvenanceEventInput {
  stage?: SeedProvenanceStage;
  type?: SeedProvenanceStage;
  actor?: string;
  location?: string;
  notes?: string;
  occurredAt?: string;
}

export interface CreateSeedDistributionInput {
  batchId: string;
  nurseryId?: string;
  nurseryName?: string;
  nursery?: string;
  plantingSiteId?: string;
  plantingSiteName?: string;
  plantingSite?: string;
  treeProfileId?: string;
  quantityKg: number;
  quantityUnit?: string;
  status?: SeedDistributionStatus;
  distributedAt?: string;
  notes?: string;
}

export interface PlantSeedDistributionInput {
  treeProfileId: string;
  plantingSiteId?: string;
  plantingSiteName?: string;
  plantedAt?: string;
  notes?: string;
}

export interface CreateSeedBankInput {
  name: string;
  partnerOrg: string;
  location: string;
  countryCode: string;
  region?: string;
  capacityKg: number;
  contactEmail?: string;
}

export interface SeedBankInventorySummary {
  seedBankId?: string;
  totalBatches: number;
  totalQuantityKg: number;
  storedQuantityKg: number;
  plantedQuantityKg: number;
  inNurseryQuantityKg: number;
  activeDistributions: number;
  bySpecies: Record<string, number>;
  byStage: Record<SeedBatchStage, number>;
  capacityKg?: number;
  capacityUsedPercentage: number;
}

export interface SeedBankInventoryDashboardItem {
  seedBank: SeedBank;
  inventory: SeedBankInventorySummary;
}

export interface SeedBankInventoryDashboard {
  seedBanks: SeedBankInventoryDashboardItem[];
  totals: SeedBankInventorySummary;
}

export interface TreeSeedProvenance {
  treeProfileId: string;
  seedBatchId: string;
  batchCode: string;
  species: string;
  seedBankId: string;
  seedBankName?: string;
  collectionSite: string;
  collectedBy?: string;
  collectedAt: string;
  provenanceEvents: SeedProvenanceEvent[];
  distributions: SeedDistribution[];
  distributionChain: Array<{
    stage: SeedBatchStage;
    occurredAt: string;
    location?: string;
    actor?: string;
    notes?: string;
  }>;
}
