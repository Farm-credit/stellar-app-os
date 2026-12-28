import type { Pool } from 'pg';
import {
  SEED_BATCH_STAGES,
  SEED_DISTRIBUTION_STATUSES,
  SEED_PROVENANCE_STAGES,
  type AdvanceSeedBatchInput,
  type AppendSeedProvenanceEventInput,
  type CreateSeedBankInput,
  type CreateSeedBatchInput,
  type CreateSeedDistributionInput,
  type PlantSeedDistributionInput,
  type SeedBank,
  type SeedBankInventoryDashboard,
  type SeedBankInventorySummary,
  type SeedBatch,
  type SeedBatchStage,
  type SeedDistribution,
  type SeedDistributionStatus,
  type SeedProvenanceEvent,
  type SeedProvenanceStage,
  type TreeSeedProvenance,
} from '@/types/seed-batch';

export class SeedDistributionError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 400, code = 'seed_distribution_error') {
    super(message);
    this.name = 'SeedDistributionError';
    this.status = status;
    this.code = code;
  }
}

type Timestamp = Date | string;

interface SeedBankRow {
  id: number | string;
  name: string;
  partner_org: string;
  location: string;
  country_code: string;
  region: string | null;
  capacity_kg: number | string;
  used_kg: number | string | null;
  contact_email: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

interface SeedBatchRow {
  id: number | string;
  batch_code: string;
  species: string | null;
  species_slug: string | null;
  scientific_name: string | null;
  seed_bank_id: number | string;
  seed_bank_name?: string | null;
  collection_site: string;
  collected_by: string | null;
  collected_at: Timestamp;
  quantity_kg: number | string;
  quantity_remaining_kg: number | string | null;
  status: SeedBatchStage;
  storage_location: string | null;
  germination_rate: number | string | null;
  tree_profile_id: string | null;
  provenance_notes: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

interface SeedProvenanceRow {
  id: number | string;
  batch_id: number | string;
  stage: SeedProvenanceStage;
  occurred_at: Timestamp;
  location: string | null;
  actor: string | null;
  notes: string | null;
  created_at: Timestamp;
}

interface SeedDistributionRow {
  id: number | string;
  batch_id: number | string;
  batch_code?: string | null;
  species?: string | null;
  nursery: string;
  nursery_id: string | null;
  planting_site: string;
  planting_site_id: string | null;
  tree_profile_id: string | null;
  quantity_kg: number | string;
  status: SeedDistributionStatus | null;
  distributed_at: Timestamp;
  received_at: Timestamp | null;
  planted_at: Timestamp | null;
  notes: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

function toIso(value: Timestamp | null | undefined): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

function toNumber(value: number | string | null | undefined, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function optionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function optionalId(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
}

function requiredString(value: unknown, field: string, maxLength = 500): string {
  const result = optionalString(value);
  if (!result) {
    throw new SeedDistributionError(`${field} is required.`, 400, 'validation_error');
  }
  if (result.length > maxLength) {
    throw new SeedDistributionError(
      `${field} must be ${maxLength} characters or fewer.`,
      400,
      'validation_error'
    );
  }
  return result;
}

function requiredId(value: unknown, field: string): string {
  const result = optionalId(value);
  if (!result) {
    throw new SeedDistributionError(`${field} is required.`, 400, 'validation_error');
  }
  return result;
}

function parsePositiveNumber(value: unknown, field: string): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new SeedDistributionError(`${field} must be greater than zero.`, 400, 'validation_error');
  }
  return parsed;
}

function optionalNonNegativeNumber(
  value: unknown,
  field: string,
  max?: number
): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || (max !== undefined && parsed > max)) {
    throw new SeedDistributionError(`${field} is invalid.`, 400, 'validation_error');
  }
  return parsed;
}

function optionalDate(value: unknown, field: string): string | undefined {
  const text = optionalString(value);
  if (!text) return undefined;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) {
    throw new SeedDistributionError(`${field} must be a valid date.`, 400, 'validation_error');
  }
  return date.toISOString();
}

function isStage(value: unknown): value is SeedBatchStage {
  return typeof value === 'string' && (SEED_BATCH_STAGES as readonly string[]).includes(value);
}

function isDistributionStatus(value: unknown): value is SeedDistributionStatus {
  return (
    typeof value === 'string' && (SEED_DISTRIBUTION_STATUSES as readonly string[]).includes(value)
  );
}

function isProvenanceStage(value: unknown): value is SeedProvenanceStage {
  return typeof value === 'string' && (SEED_PROVENANCE_STAGES as readonly string[]).includes(value);
}

export function parseCreateSeedBatchInput(input: unknown): CreateSeedBatchInput {
  if (!input || typeof input !== 'object') {
    throw new SeedDistributionError('Request body must be an object.', 400, 'validation_error');
  }
  const record = input as Record<string, unknown>;

  const quantityKg = parsePositiveNumber(record.quantityKg ?? record.quantity, 'quantityKg');
  const collectedAt = optionalDate(record.collectedAt, 'collectedAt');
  const germinationRate = optionalNonNegativeNumber(record.germinationRate, 'germinationRate', 100);

  let stage: SeedBatchStage | undefined;
  if (record.stage !== undefined) {
    if (!isStage(record.stage)) {
      throw new SeedDistributionError('stage is invalid.', 400, 'validation_error');
    }
    stage = record.stage;
  }

  return {
    batchCode: optionalString(record.batchCode),
    species: requiredString(record.species, 'species', 200),
    speciesSlug: optionalString(record.speciesSlug),
    scientificName: optionalString(record.scientificName),
    seedBankId: requiredId(record.seedBankId, 'seedBankId'),
    collectionSiteId: optionalId(record.collectionSiteId),
    collectionSite: requiredString(
      record.collectionSite ?? record.collectionSiteName,
      'collectionSite',
      300
    ),
    collectedBy: optionalString(record.collectedBy),
    collectedAt,
    quantityKg,
    quantityUnit: optionalString(record.quantityUnit),
    stage,
    storageLocation: optionalString(record.storageLocation),
    provenanceNotes: optionalString(record.provenanceNotes ?? record.notes),
    germinationRate,
    treeProfileId: optionalId(record.treeProfileId),
  };
}

export function parseAppendProvenanceInput(input: unknown): AppendSeedProvenanceEventInput {
  if (!input || typeof input !== 'object') {
    throw new SeedDistributionError('Request body must be an object.', 400, 'validation_error');
  }
  const record = input as Record<string, unknown>;
  const rawStage = record.stage ?? record.type;
  if (rawStage !== undefined && !isProvenanceStage(rawStage)) {
    throw new SeedDistributionError('stage is invalid.', 400, 'validation_error');
  }
  return {
    stage: rawStage as SeedProvenanceStage | undefined,
    type: rawStage as SeedProvenanceStage | undefined,
    actor: optionalString(record.actor),
    location: optionalString(record.location),
    notes: optionalString(record.notes),
    occurredAt: optionalDate(record.occurredAt, 'occurredAt'),
  };
}

export function parseCreateSeedDistributionInput(input: unknown): CreateSeedDistributionInput {
  if (!input || typeof input !== 'object') {
    throw new SeedDistributionError('Request body must be an object.', 400, 'validation_error');
  }
  const record = input as Record<string, unknown>;
  const quantityKg = parsePositiveNumber(record.quantityKg ?? record.quantity, 'quantityKg');

  let status: SeedDistributionStatus | undefined;
  if (record.status !== undefined) {
    if (!isDistributionStatus(record.status)) {
      throw new SeedDistributionError('status is invalid.', 400, 'validation_error');
    }
    status = record.status;
  }

  const nurseryName = optionalString(record.nurseryName ?? record.nursery);
  const nurseryId = optionalId(record.nurseryId);
  if (!nurseryName && !nurseryId) {
    throw new SeedDistributionError('nurseryName is required.', 400, 'validation_error');
  }

  return {
    batchId: requiredId(record.batchId, 'batchId'),
    nurseryId,
    nurseryName,
    nursery: optionalString(record.nursery),
    plantingSiteId: optionalId(record.plantingSiteId),
    plantingSiteName: optionalString(record.plantingSiteName ?? record.plantingSite),
    plantingSite: optionalString(record.plantingSite),
    treeProfileId: optionalId(record.treeProfileId),
    quantityKg,
    quantityUnit: optionalString(record.quantityUnit),
    status,
    distributedAt: optionalDate(record.distributedAt, 'distributedAt'),
    notes: optionalString(record.notes),
  };
}

export function parsePlantDistributionInput(input: unknown): PlantSeedDistributionInput {
  if (!input || typeof input !== 'object') {
    throw new SeedDistributionError('Request body must be an object.', 400, 'validation_error');
  }
  const record = input as Record<string, unknown>;
  return {
    treeProfileId: requiredId(record.treeProfileId, 'treeProfileId'),
    plantingSiteId: optionalId(record.plantingSiteId),
    plantingSiteName: optionalString(record.plantingSiteName ?? record.plantingSite),
    plantedAt: optionalDate(record.plantedAt, 'plantedAt'),
    notes: optionalString(record.notes),
  };
}

export function parseCreateSeedBankInput(input: unknown): CreateSeedBankInput {
  if (!input || typeof input !== 'object') {
    throw new SeedDistributionError('Request body must be an object.', 400, 'validation_error');
  }
  const record = input as Record<string, unknown>;
  const countryCode = requiredString(record.countryCode, 'countryCode', 10).toUpperCase();
  if (!/^[A-Z]{2}$/.test(countryCode)) {
    throw new SeedDistributionError(
      'countryCode must be a 2-letter code.',
      400,
      'validation_error'
    );
  }
  return {
    name: requiredString(record.name, 'name', 200),
    partnerOrg: requiredString(record.partnerOrg ?? record.partner_org, 'partnerOrg', 200),
    location: requiredString(record.location, 'location', 300),
    countryCode,
    region: optionalString(record.region),
    capacityKg: parsePositiveNumber(record.capacityKg ?? record.capacity, 'capacityKg'),
    contactEmail: optionalString(record.contactEmail),
  };
}

export function nextSeedStage(stage: SeedBatchStage): SeedBatchStage | undefined {
  const index = SEED_BATCH_STAGES.indexOf(stage);
  return index >= 0 && index < SEED_BATCH_STAGES.length - 1
    ? SEED_BATCH_STAGES[index + 1]
    : undefined;
}

export function validateSeedBatchTransition(
  currentStage: SeedBatchStage,
  targetStage: SeedBatchStage
): { valid: boolean; error?: string } {
  const expected = nextSeedStage(currentStage);
  if (!expected) {
    return {
      valid: false,
      error: `Seed batch is already in the terminal stage "${currentStage}".`,
    };
  }
  if (targetStage !== expected) {
    return {
      valid: false,
      error: `Seed batch must move from "${currentStage}" to "${expected}".`,
    };
  }
  return { valid: true };
}

export function summariseSeedBankInventory(
  seedBank: SeedBank,
  batches: SeedBatch[],
  distributions: SeedDistribution[] = []
): SeedBankInventorySummary {
  const relevantBatches = batches.filter((batch) => batch.seedBankId === seedBank.id);
  const batchIds = new Set(relevantBatches.map((batch) => batch.id));
  const relevantDistributions = distributions.filter((distribution) =>
    batchIds.has(distribution.batchId)
  );

  const bySpecies: Record<string, number> = {};
  const byStage: Record<SeedBatchStage, number> = {
    collection: 0,
    storage: 0,
    distribution: 0,
    planting: 0,
  };

  let totalQuantityKg = 0;
  let storedQuantityKg = 0;
  let plantedQuantityKg = 0;
  let inNurseryQuantityKg = 0;

  for (const batch of relevantBatches) {
    totalQuantityKg += batch.quantityKg;
    bySpecies[batch.species] = (bySpecies[batch.species] ?? 0) + batch.quantityKg;
    byStage[batch.stage] += 1;
    if (batch.stage === 'storage') storedQuantityKg += batch.quantityKg;
    if (batch.stage === 'planting') plantedQuantityKg += batch.quantityKg;
    if (batch.stage === 'distribution') inNurseryQuantityKg += batch.quantityKg;
  }

  const activeDistributions = relevantDistributions.filter(
    (distribution) => distribution.status === 'pending' || distribution.status === 'in_transit'
  ).length;

  const capacityUsedPercentage =
    seedBank.capacityKg > 0 ? Math.min(100, (storedQuantityKg / seedBank.capacityKg) * 100) : 0;

  return {
    seedBankId: seedBank.id,
    totalBatches: relevantBatches.length,
    totalQuantityKg,
    storedQuantityKg,
    plantedQuantityKg,
    inNurseryQuantityKg,
    activeDistributions,
    bySpecies,
    byStage,
    capacityKg: seedBank.capacityKg,
    capacityUsedPercentage,
  };
}

export function summarisePartnerInventory(
  banks: SeedBank[],
  batches: SeedBatch[],
  distributions: SeedDistribution[] = []
): SeedBankInventorySummary {
  const bySpecies: Record<string, number> = {};
  const byStage: Record<SeedBatchStage, number> = {
    collection: 0,
    storage: 0,
    distribution: 0,
    planting: 0,
  };
  let totalBatches = 0;
  let totalQuantityKg = 0;
  let storedQuantityKg = 0;
  let plantedQuantityKg = 0;
  let inNurseryQuantityKg = 0;
  let activeDistributions = 0;
  let capacityKg = 0;

  for (const bank of banks) {
    const summary = summariseSeedBankInventory(bank, batches, distributions);
    totalBatches += summary.totalBatches;
    totalQuantityKg += summary.totalQuantityKg;
    storedQuantityKg += summary.storedQuantityKg;
    plantedQuantityKg += summary.plantedQuantityKg;
    inNurseryQuantityKg += summary.inNurseryQuantityKg;
    activeDistributions += summary.activeDistributions;
    capacityKg += bank.capacityKg;
    byStage.collection += summary.byStage.collection;
    byStage.storage += summary.byStage.storage;
    byStage.distribution += summary.byStage.distribution;
    byStage.planting += summary.byStage.planting;
    for (const [species, quantity] of Object.entries(summary.bySpecies)) {
      bySpecies[species] = (bySpecies[species] ?? 0) + quantity;
    }
  }

  return {
    totalBatches,
    totalQuantityKg,
    storedQuantityKg,
    plantedQuantityKg,
    inNurseryQuantityKg,
    activeDistributions,
    bySpecies,
    byStage,
    capacityKg,
    capacityUsedPercentage:
      capacityKg > 0 ? Math.min(100, (storedQuantityKg / capacityKg) * 100) : 0,
  };
}

function mapSeedBank(row: SeedBankRow): SeedBank {
  return {
    id: String(row.id),
    name: row.name,
    partnerOrg: row.partner_org,
    location: row.location,
    countryCode: row.country_code,
    region: row.region ?? undefined,
    capacityKg: toNumber(row.capacity_kg),
    usedKg: toNumber(row.used_kg),
    contactEmail: row.contact_email ?? undefined,
    createdAt: toIso(row.created_at) ?? new Date().toISOString(),
    updatedAt: toIso(row.updated_at) ?? new Date().toISOString(),
  };
}

function mapSeedBatch(row: SeedBatchRow): SeedBatch {
  return {
    id: String(row.id),
    batchCode: row.batch_code,
    species: row.species ?? row.species_slug ?? 'Unknown species',
    speciesSlug: row.species_slug ?? undefined,
    scientificName: row.scientific_name ?? undefined,
    seedBankId: String(row.seed_bank_id),
    seedBankName: row.seed_bank_name ?? undefined,
    collectionSite: row.collection_site,
    collectedBy: row.collected_by ?? undefined,
    collectedAt: toIso(row.collected_at) ?? new Date().toISOString(),
    quantityKg: toNumber(row.quantity_kg),
    quantityRemainingKg: toNumber(row.quantity_remaining_kg, toNumber(row.quantity_kg)),
    stage: row.status,
    storageLocation: row.storage_location ?? undefined,
    germinationRate:
      row.germination_rate === null || row.germination_rate === undefined
        ? undefined
        : toNumber(row.germination_rate),
    treeProfileId: row.tree_profile_id ?? undefined,
    provenanceNotes: row.provenance_notes ?? undefined,
    createdAt: toIso(row.created_at) ?? new Date().toISOString(),
    updatedAt: toIso(row.updated_at) ?? new Date().toISOString(),
  };
}

function mapProvenanceEvent(row: SeedProvenanceRow): SeedProvenanceEvent {
  return {
    id: String(row.id),
    batchId: String(row.batch_id),
    stage: row.stage,
    occurredAt: toIso(row.occurred_at) ?? new Date().toISOString(),
    location: row.location ?? undefined,
    actor: row.actor ?? undefined,
    notes: row.notes ?? undefined,
    createdAt: toIso(row.created_at) ?? new Date().toISOString(),
  };
}

function mapDistribution(row: SeedDistributionRow): SeedDistribution {
  return {
    id: String(row.id),
    batchId: String(row.batch_id),
    batchCode: row.batch_code ?? undefined,
    species: row.species ?? undefined,
    nurseryId: row.nursery_id ?? undefined,
    nurseryName: row.nursery,
    plantingSiteId: row.planting_site_id ?? undefined,
    plantingSiteName: row.planting_site,
    treeProfileId: row.tree_profile_id ?? undefined,
    quantityKg: toNumber(row.quantity_kg),
    status: row.status ?? 'pending',
    distributedAt: toIso(row.distributed_at) ?? new Date().toISOString(),
    receivedAt: toIso(row.received_at),
    plantedAt: toIso(row.planted_at),
    notes: row.notes ?? undefined,
    createdAt: toIso(row.created_at) ?? new Date().toISOString(),
    updatedAt: toIso(row.updated_at) ?? new Date().toISOString(),
  };
}

function buildBatchCode(): string {
  const year = new Date().getFullYear();
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    .slice(-8)
    .toUpperCase();
  return `SB-${year}-${suffix}`;
}

export function buildDistributionChain(
  batch: SeedBatch,
  events: SeedProvenanceEvent[]
): TreeSeedProvenance['distributionChain'] {
  if (events.length > 0) {
    return events.map((event) => ({
      stage: event.stage,
      occurredAt: event.occurredAt,
      location: event.location,
      actor: event.actor,
      notes: event.notes,
    }));
  }
  return [
    {
      stage: 'collection',
      occurredAt: batch.collectedAt,
      location: batch.collectionSite,
      actor: batch.collectedBy,
      notes: batch.provenanceNotes,
    },
  ];
}

export async function listSeedBanks(
  pool: Pool,
  filters: { partnerOrg?: string } = {}
): Promise<SeedBank[]> {
  const params: unknown[] = [];
  let where = '';
  if (filters.partnerOrg?.trim()) {
    params.push(`%${filters.partnerOrg.trim()}%`);
    where = `WHERE partner_org ILIKE $1 OR id::text = $1`;
  }
  const { rows } = await pool.query<SeedBankRow>(
    `SELECT id, name, partner_org, location, country_code, region, capacity_kg,
            used_kg, contact_email, created_at, updated_at
     FROM seed_banks
     ${where}
     ORDER BY name ASC`,
    params
  );
  return rows.map(mapSeedBank);
}

export async function getSeedBank(pool: Pool, id: string): Promise<SeedBank | null> {
  const { rows } = await pool.query<SeedBankRow>(
    `SELECT id, name, partner_org, location, country_code, region, capacity_kg,
            used_kg, contact_email, created_at, updated_at
     FROM seed_banks
     WHERE id::text = $1
     LIMIT 1`,
    [id]
  );
  return rows[0] ? mapSeedBank(rows[0]) : null;
}

export async function createSeedBank(pool: Pool, input: CreateSeedBankInput): Promise<SeedBank> {
  try {
    const { rows } = await pool.query<SeedBankRow>(
      `INSERT INTO seed_banks
         (name, partner_org, location, country_code, region, capacity_kg, contact_email)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, name, partner_org, location, country_code, region, capacity_kg,
                 used_kg, contact_email, created_at, updated_at`,
      [
        input.name,
        input.partnerOrg,
        input.location,
        input.countryCode,
        input.region ?? null,
        input.capacityKg,
        input.contactEmail ?? null,
      ]
    );
    return mapSeedBank(rows[0]);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new SeedDistributionError('Seed bank already exists.', 409, 'conflict');
    }
    throw error;
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505'
  );
}

export async function listSeedBatches(
  pool: Pool,
  filters: {
    seedBankId?: string;
    species?: string;
    stage?: SeedBatchStage;
    treeProfileId?: string;
  } = {}
): Promise<SeedBatch[]> {
  const params: unknown[] = [];
  const clauses: string[] = [];

  if (filters.seedBankId) {
    params.push(filters.seedBankId);
    clauses.push(`b.seed_bank_id::text = $${params.length}`);
  }
  if (filters.species) {
    params.push(`%${filters.species}%`);
    clauses.push(`(b.species ILIKE $${params.length} OR b.species_slug ILIKE $${params.length})`);
  }
  if (filters.stage) {
    params.push(filters.stage);
    clauses.push(`b.status = $${params.length}`);
  }
  if (filters.treeProfileId) {
    params.push(filters.treeProfileId);
    clauses.push(
      `(b.tree_profile_id = $${params.length} OR EXISTS (
         SELECT 1 FROM seed_distributions d
         WHERE d.batch_id = b.id AND d.tree_profile_id = $${params.length}
       ))`
    );
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const { rows } = await pool.query<SeedBatchRow>(
    `SELECT b.id, b.batch_code, b.species, b.species_slug, b.scientific_name,
            b.seed_bank_id, sb.name AS seed_bank_name, b.collection_site,
            b.collected_by, b.collected_at, b.quantity_kg, b.quantity_remaining_kg,
            b.status, b.storage_location, b.germination_rate, b.tree_profile_id,
            b.provenance_notes, b.created_at, b.updated_at
     FROM seed_batches b
     LEFT JOIN seed_banks sb ON sb.id = b.seed_bank_id
     ${where}
     ORDER BY b.created_at DESC`,
    params
  );
  const batches = rows.map(mapSeedBatch);
  if (batches.length === 0) return batches;

  const batchIds = batches.map((batch) => batch.id);
  const [eventsResult, { rows: distributionRows }] = await Promise.all([
    pool.query<SeedProvenanceRow>(
      `SELECT id, batch_id, stage, occurred_at, location, actor, notes, created_at
       FROM seed_provenance_events
       WHERE batch_id::text = ANY($1::text[])
       ORDER BY occurred_at ASC, id ASC`,
      [batchIds]
    ),
    pool.query<SeedDistributionRow>(
      `SELECT d.id, d.batch_id, b.batch_code, b.species, d.nursery, d.nursery_id,
              d.planting_site, d.planting_site_id, d.tree_profile_id, d.quantity_kg,
              d.status, d.distributed_at, d.received_at, d.planted_at, d.notes,
              d.created_at, d.updated_at
       FROM seed_distributions d
       JOIN seed_batches b ON b.id = d.batch_id
       WHERE d.batch_id::text = ANY($1::text[])
       ORDER BY d.distributed_at DESC, d.id DESC`,
      [batchIds]
    ),
  ]);
  const events = eventsResult.rows.map(mapProvenanceEvent);
  const distributions = distributionRows.map(mapDistribution);

  return batches.map((batch) => ({
    ...batch,
    provenanceEvents: events.filter((event) => event.batchId === batch.id),
    distributions: distributions.filter((distribution) => distribution.batchId === batch.id),
  }));
}

export async function listProvenanceEvents(
  pool: Pool,
  batchId: string
): Promise<SeedProvenanceEvent[]> {
  const { rows } = await pool.query<SeedProvenanceRow>(
    `SELECT id, batch_id, stage, occurred_at, location, actor, notes, created_at
     FROM seed_provenance_events
     WHERE batch_id::text = $1
     ORDER BY occurred_at ASC, id ASC`,
    [batchId]
  );
  return rows.map(mapProvenanceEvent);
}

export async function listSeedDistributions(
  pool: Pool,
  filters: {
    seedBankId?: string;
    batchId?: string;
    treeProfileId?: string;
    status?: SeedDistributionStatus;
  } = {}
): Promise<SeedDistribution[]> {
  const params: unknown[] = [];
  const clauses: string[] = [];

  if (filters.seedBankId) {
    params.push(filters.seedBankId);
    clauses.push(`b.seed_bank_id::text = $${params.length}`);
  }
  if (filters.batchId) {
    params.push(filters.batchId);
    clauses.push(`d.batch_id::text = $${params.length}`);
  }
  if (filters.treeProfileId) {
    params.push(filters.treeProfileId);
    clauses.push(`d.tree_profile_id = $${params.length}`);
  }
  if (filters.status) {
    params.push(filters.status);
    clauses.push(`d.status = $${params.length}`);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const { rows } = await pool.query<SeedDistributionRow>(
    `SELECT d.id, d.batch_id, b.batch_code, b.species, d.nursery, d.nursery_id,
            d.planting_site, d.planting_site_id, d.tree_profile_id, d.quantity_kg,
            d.status, d.distributed_at, d.received_at, d.planted_at, d.notes,
            d.created_at, d.updated_at
     FROM seed_distributions d
     JOIN seed_batches b ON b.id = d.batch_id
     ${where}
     ORDER BY d.distributed_at DESC, d.id DESC`,
    params
  );
  return rows.map(mapDistribution);
}

export async function getSeedBatch(pool: Pool, id: string): Promise<SeedBatch | null> {
  const { rows } = await pool.query<SeedBatchRow>(
    `SELECT b.id, b.batch_code, b.species, b.species_slug, b.scientific_name,
            b.seed_bank_id, sb.name AS seed_bank_name, b.collection_site,
            b.collected_by, b.collected_at, b.quantity_kg, b.quantity_remaining_kg,
            b.status, b.storage_location, b.germination_rate, b.tree_profile_id,
            b.provenance_notes, b.created_at, b.updated_at
     FROM seed_batches b
     LEFT JOIN seed_banks sb ON sb.id = b.seed_bank_id
     WHERE b.id::text = $1
     LIMIT 1`,
    [id]
  );
  if (!rows[0]) return null;
  const batch = mapSeedBatch(rows[0]);
  const [provenanceEvents, distributions] = await Promise.all([
    listProvenanceEvents(pool, batch.id),
    listSeedDistributions(pool, { batchId: batch.id }),
  ]);
  return { ...batch, provenanceEvents, distributions };
}

export async function getSeedDistribution(
  pool: Pool,
  id: string
): Promise<SeedDistribution | null> {
  const { rows } = await pool.query<SeedDistributionRow>(
    `SELECT d.id, d.batch_id, b.batch_code, b.species, d.nursery, d.nursery_id,
            d.planting_site, d.planting_site_id, d.tree_profile_id, d.quantity_kg,
            d.status, d.distributed_at, d.received_at, d.planted_at, d.notes,
            d.created_at, d.updated_at
     FROM seed_distributions d
     JOIN seed_batches b ON b.id = d.batch_id
     WHERE d.id::text = $1
     LIMIT 1`,
    [id]
  );
  return rows[0] ? mapDistribution(rows[0]) : null;
}

async function refreshSeedBankUsage(pool: Pool, seedBankId: string): Promise<void> {
  await pool.query(
    `UPDATE seed_banks
     SET used_kg = COALESCE((
           SELECT SUM(quantity_kg)
           FROM seed_batches
           WHERE seed_bank_id = $1 AND status = 'storage'
         ), 0),
         updated_at = NOW()
     WHERE id::text = $1`,
    [seedBankId]
  );
}

export async function createSeedBatch(pool: Pool, input: CreateSeedBatchInput): Promise<SeedBatch> {
  const seedBank = await getSeedBank(pool, input.seedBankId);
  if (!seedBank) {
    throw new SeedDistributionError('Seed bank not found.', 404, 'not_found');
  }

  const stage = input.stage ?? 'collection';
  const collectedAt = input.collectedAt ?? new Date().toISOString();
  const batchCode = input.batchCode ?? buildBatchCode();

  try {
    const { rows } = await pool.query<{ id: number | string }>(
      `INSERT INTO seed_batches
         (batch_code, species, species_slug, scientific_name, seed_bank_id,
          collection_site, collected_by, collected_at, quantity_kg,
          quantity_remaining_kg, status, storage_location, germination_rate,
          tree_profile_id, provenance_notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $10, $11, $12, $13, $14)
       RETURNING id`,
      [
        batchCode,
        input.species,
        input.speciesSlug ?? null,
        input.scientificName ?? null,
        input.seedBankId,
        input.collectionSite,
        input.collectedBy ?? null,
        collectedAt,
        input.quantityKg,
        stage,
        input.storageLocation ?? null,
        input.germinationRate ?? null,
        input.treeProfileId ?? null,
        input.provenanceNotes ?? null,
      ]
    );

    const batchId = String(rows[0].id);
    await pool.query(
      `INSERT INTO seed_provenance_events
         (batch_id, stage, occurred_at, location, actor, notes)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        batchId,
        stage,
        collectedAt,
        input.collectionSite,
        input.collectedBy ?? null,
        input.provenanceNotes ?? null,
      ]
    );
    await refreshSeedBankUsage(pool, input.seedBankId);

    const created = await getSeedBatch(pool, batchId);
    if (!created) {
      throw new SeedDistributionError('Failed to load created seed batch.', 500, 'internal_error');
    }
    return created;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new SeedDistributionError('Batch code already exists.', 409, 'conflict');
    }
    throw error;
  }
}

export async function appendSeedProvenanceEvent(
  pool: Pool,
  batchId: string,
  input: AppendSeedProvenanceEventInput
): Promise<SeedProvenanceEvent> {
  const batch = await getSeedBatch(pool, batchId);
  if (!batch) {
    throw new SeedDistributionError('Seed batch not found.', 404, 'not_found');
  }
  const stage = input.stage ?? input.type ?? batch.stage;
  const occurredAt = input.occurredAt ?? new Date().toISOString();
  const { rows } = await pool.query<SeedProvenanceRow>(
    `INSERT INTO seed_provenance_events
       (batch_id, stage, occurred_at, location, actor, notes)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, batch_id, stage, occurred_at, location, actor, notes, created_at`,
    [batch.id, stage, occurredAt, input.location ?? null, input.actor ?? null, input.notes ?? null]
  );
  return mapProvenanceEvent(rows[0]);
}

export async function transitionSeedBatchStatus(
  pool: Pool,
  batchId: string,
  targetStage: SeedBatchStage,
  details: AdvanceSeedBatchInput = {}
): Promise<SeedBatch> {
  const batch = await getSeedBatch(pool, batchId);
  if (!batch) {
    throw new SeedDistributionError('Seed batch not found.', 404, 'not_found');
  }
  const transition = validateSeedBatchTransition(batch.stage, targetStage);
  if (!transition.valid) {
    throw new SeedDistributionError(
      transition.error ?? 'Invalid seed batch transition.',
      400,
      'invalid_transition'
    );
  }

  const occurredAt = new Date().toISOString();
  await pool.query(
    `UPDATE seed_batches
     SET status = $2, updated_at = NOW()
     WHERE id::text = $1`,
    [batch.id, targetStage]
  );
  await pool.query(
    `INSERT INTO seed_provenance_events
       (batch_id, stage, occurred_at, location, actor, notes)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      batch.id,
      targetStage,
      occurredAt,
      details.location ?? null,
      details.actor ?? null,
      details.notes ?? null,
    ]
  );
  await refreshSeedBankUsage(pool, batch.seedBankId);

  const updated = await getSeedBatch(pool, batch.id);
  if (!updated) {
    throw new SeedDistributionError('Failed to load updated seed batch.', 500, 'internal_error');
  }
  return updated;
}

export async function updateSeedBatch(
  pool: Pool,
  batchId: string,
  input: { treeProfileId?: string; provenanceNotes?: string; storageLocation?: string }
): Promise<SeedBatch> {
  const batch = await getSeedBatch(pool, batchId);
  if (!batch) {
    throw new SeedDistributionError('Seed batch not found.', 404, 'not_found');
  }

  const treeProfileId = input.treeProfileId ?? batch.treeProfileId ?? null;
  const provenanceNotes = input.provenanceNotes ?? batch.provenanceNotes ?? null;
  const storageLocation = input.storageLocation ?? batch.storageLocation ?? null;

  await pool.query(
    `UPDATE seed_batches
     SET tree_profile_id = $2,
         provenance_notes = $3,
         storage_location = $4,
         updated_at = NOW()
     WHERE id::text = $1`,
    [batch.id, treeProfileId, provenanceNotes, storageLocation]
  );

  if (input.treeProfileId) {
    await pool.query(
      `UPDATE trees
       SET seed_batch_id = $1,
           provenance_notes = COALESCE($2, provenance_notes),
           updated_at = NOW()
       WHERE id::text = $3 OR tree_ref = $3`,
      [batch.id, input.provenanceNotes ?? null, input.treeProfileId]
    );
    await pool.query(
      `INSERT INTO seed_provenance_events
         (batch_id, stage, occurred_at, location, actor, notes)
       VALUES ($1, $2, NOW(), $3, $4, $5)`,
      [
        batch.id,
        batch.stage,
        null,
        null,
        input.provenanceNotes ?? `Linked to tree profile ${input.treeProfileId}`,
      ]
    );
  }
  await refreshSeedBankUsage(pool, batch.seedBankId);

  const updated = await getSeedBatch(pool, batch.id);
  if (!updated) {
    throw new SeedDistributionError('Failed to load updated seed batch.', 500, 'internal_error');
  }
  return updated;
}

export async function createSeedDistribution(
  pool: Pool,
  input: CreateSeedDistributionInput
): Promise<SeedDistribution> {
  const batch = await getSeedBatch(pool, input.batchId);
  if (!batch) {
    throw new SeedDistributionError('Seed batch not found.', 404, 'not_found');
  }
  if (batch.stage === 'planting') {
    throw new SeedDistributionError(
      'This seed batch has already been planted.',
      400,
      'invalid_stage'
    );
  }

  const { rows: totalRows } = await pool.query<{ total: number | string }>(
    `SELECT COALESCE(SUM(quantity_kg), 0) AS total
     FROM seed_distributions
     WHERE batch_id::text = $1 AND status <> 'cancelled'`,
    [batch.id]
  );
  const alreadyDistributed = toNumber(totalRows[0]?.total);
  if (alreadyDistributed + input.quantityKg > batch.quantityKg) {
    throw new SeedDistributionError(
      `Cannot distribute ${input.quantityKg}kg from a batch with ${Math.max(
        0,
        batch.quantityKg - alreadyDistributed
      )}kg remaining.`,
      400,
      'insufficient_quantity'
    );
  }

  const nurseryName = input.nurseryName ?? input.nursery ?? input.nurseryId ?? 'Unnamed nursery';
  const plantingSiteName =
    input.plantingSiteName ?? input.plantingSite ?? input.plantingSiteId ?? 'Pending planting site';
  const distributedAt = input.distributedAt ?? new Date().toISOString();
  const status = input.status ?? 'pending';

  const { rows } = await pool.query<{ id: number | string }>(
    `INSERT INTO seed_distributions
       (batch_id, nursery, nursery_id, planting_site, planting_site_id,
        tree_profile_id, quantity_kg, status, distributed_at, notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id`,
    [
      batch.id,
      nurseryName,
      input.nurseryId ?? null,
      plantingSiteName,
      input.plantingSiteId ?? null,
      input.treeProfileId ?? null,
      input.quantityKg,
      status,
      distributedAt,
      input.notes ?? null,
    ]
  );
  const distributionId = String(rows[0].id);

  await pool.query(
    `UPDATE seed_batches b
     SET status = CASE WHEN b.status IN ('collection', 'storage') THEN 'distribution' ELSE b.status END,
         quantity_remaining_kg = GREATEST(
           b.quantity_kg - COALESCE((
             SELECT SUM(d.quantity_kg)
             FROM seed_distributions d
             WHERE d.batch_id = b.id AND d.status <> 'cancelled'
           ), 0),
           0
         ),
         updated_at = NOW()
     WHERE b.id::text = $1`,
    [batch.id]
  );
  await pool.query(
    `INSERT INTO seed_provenance_events
       (batch_id, stage, occurred_at, location, actor, notes)
     VALUES ($1, 'distribution', $2, $3, $4, $5)`,
    [
      batch.id,
      distributedAt,
      nurseryName,
      input.nurseryId ?? null,
      input.notes ?? `Distributed ${input.quantityKg}kg to ${nurseryName}`,
    ]
  );
  await refreshSeedBankUsage(pool, batch.seedBankId);

  const created = await getSeedDistribution(pool, distributionId);
  if (!created) {
    throw new SeedDistributionError(
      'Failed to load created seed distribution.',
      500,
      'internal_error'
    );
  }
  return created;
}

const DISTRIBUTION_TRANSITIONS: Record<SeedDistributionStatus, SeedDistributionStatus[]> = {
  pending: ['in_transit', 'received', 'cancelled'],
  in_transit: ['received', 'cancelled'],
  received: ['planted', 'cancelled'],
  planted: [],
  cancelled: [],
};

export async function transitionSeedDistributionStatus(
  pool: Pool,
  distributionId: string,
  targetStatus: SeedDistributionStatus
): Promise<SeedDistribution> {
  const distribution = await getSeedDistribution(pool, distributionId);
  if (!distribution) {
    throw new SeedDistributionError('Seed distribution not found.', 404, 'not_found');
  }
  if (!DISTRIBUTION_TRANSITIONS[distribution.status].includes(targetStatus)) {
    throw new SeedDistributionError(
      `Seed distribution cannot move from "${distribution.status}" to "${targetStatus}".`,
      400,
      'invalid_transition'
    );
  }

  await pool.query(
    `UPDATE seed_distributions
     SET status = $2,
         received_at = CASE WHEN $2 = 'received' THEN COALESCE(received_at, NOW()) ELSE received_at END,
         planted_at = CASE WHEN $2 = 'planted' THEN COALESCE(planted_at, NOW()) ELSE planted_at END,
         updated_at = NOW()
     WHERE id::text = $1`,
    [distribution.id, targetStatus]
  );

  if (targetStatus === 'received' || targetStatus === 'planted') {
    await pool.query(
      `INSERT INTO seed_provenance_events
         (batch_id, stage, occurred_at, location, notes)
       VALUES ($1, $2, NOW(), $3, $4)`,
      [
        distribution.batchId,
        targetStatus === 'planted' ? 'planting' : 'distribution',
        distribution.plantingSiteName ?? distribution.nurseryName ?? null,
        `Distribution marked ${targetStatus}.`,
      ]
    );
  }

  const updated = await getSeedDistribution(pool, distribution.id);
  if (!updated) {
    throw new SeedDistributionError(
      'Failed to load updated seed distribution.',
      500,
      'internal_error'
    );
  }
  return updated;
}

export async function plantSeedDistribution(
  pool: Pool,
  distributionId: string,
  input: PlantSeedDistributionInput
): Promise<SeedDistribution> {
  const distribution = await getSeedDistribution(pool, distributionId);
  if (!distribution) {
    throw new SeedDistributionError('Seed distribution not found.', 404, 'not_found');
  }
  if (distribution.status === 'cancelled') {
    throw new SeedDistributionError(
      'A cancelled seed distribution cannot be planted.',
      400,
      'invalid_transition'
    );
  }

  const plantedAt = input.plantedAt ?? new Date().toISOString();
  const plantingSite =
    input.plantingSiteName ??
    distribution.plantingSiteName ??
    input.plantingSiteId ??
    distribution.plantingSiteId ??
    'Unspecified planting site';

  await pool.query(
    `UPDATE seed_distributions
     SET status = 'planted',
         tree_profile_id = $2,
         planting_site = $3,
         planting_site_id = COALESCE($4, planting_site_id),
         planted_at = $5,
         notes = COALESCE($6, notes),
         updated_at = NOW()
     WHERE id::text = $1`,
    [
      distribution.id,
      input.treeProfileId,
      plantingSite,
      input.plantingSiteId ?? null,
      plantedAt,
      input.notes ?? null,
    ]
  );

  const batch = await getSeedBatch(pool, distribution.batchId);
  if (batch) {
    await pool.query(
      `UPDATE seed_batches
       SET status = 'planting',
           tree_profile_id = $2,
           provenance_notes = COALESCE($3, provenance_notes),
           updated_at = NOW()
       WHERE id::text = $1`,
      [batch.id, input.treeProfileId, input.notes ?? null]
    );
    await pool.query(
      `INSERT INTO seed_provenance_events
         (batch_id, stage, occurred_at, location, notes)
       VALUES ($1, 'planting', $2, $3, $4)`,
      [
        batch.id,
        plantedAt,
        plantingSite,
        input.notes ?? `Planted at ${plantingSite} (tree profile ${input.treeProfileId})`,
      ]
    );
    await pool.query(
      `UPDATE trees
       SET seed_batch_id = $1,
           provenance_notes = COALESCE($2, provenance_notes),
           updated_at = NOW()
       WHERE id::text = $3 OR tree_ref = $3`,
      [batch.id, input.notes ?? null, input.treeProfileId]
    );
    await refreshSeedBankUsage(pool, batch.seedBankId);
  }

  const updated = await getSeedDistribution(pool, distribution.id);
  if (!updated) {
    throw new SeedDistributionError(
      'Failed to load planted seed distribution.',
      500,
      'internal_error'
    );
  }
  return updated;
}

export async function getTreeSeedProvenance(
  pool: Pool,
  treeProfileId: string
): Promise<TreeSeedProvenance | null> {
  let batchId: string | undefined;

  const { rows: treeRows } = await pool.query<{
    id: number | string;
    tree_ref: string;
    seed_batch_id: number | string | null;
  }>(
    `SELECT id, tree_ref, seed_batch_id
     FROM trees
     WHERE id::text = $1 OR tree_ref = $1
     LIMIT 1`,
    [treeProfileId]
  );
  if (treeRows[0]?.seed_batch_id) {
    batchId = String(treeRows[0].seed_batch_id);
  }

  if (!batchId) {
    const { rows: batchRows } = await pool.query<{ id: number | string }>(
      `SELECT b.id
       FROM seed_batches b
       WHERE b.tree_profile_id = $1
          OR EXISTS (
            SELECT 1 FROM seed_distributions d
            WHERE d.batch_id = b.id AND d.tree_profile_id = $1
          )
       ORDER BY b.updated_at DESC
       LIMIT 1`,
      [treeProfileId]
    );
    if (batchRows[0]?.id) batchId = String(batchRows[0].id);
  }

  if (!batchId) return null;
  const batch = await getSeedBatch(pool, batchId);
  if (!batch) return null;

  const events = batch.provenanceEvents ?? [];
  return {
    treeProfileId,
    seedBatchId: batch.id,
    batchCode: batch.batchCode,
    species: batch.species,
    seedBankId: batch.seedBankId,
    seedBankName: batch.seedBankName,
    collectionSite: batch.collectionSite,
    collectedBy: batch.collectedBy,
    collectedAt: batch.collectedAt,
    provenanceEvents: events,
    distributions: batch.distributions ?? [],
    distributionChain: buildDistributionChain(batch, events),
  };
}

export async function getSeedBankInventory(
  pool: Pool,
  seedBankId: string
): Promise<{ seedBank: SeedBank; inventory: SeedBankInventorySummary }> {
  const seedBank = await getSeedBank(pool, seedBankId);
  if (!seedBank) {
    throw new SeedDistributionError('Seed bank not found.', 404, 'not_found');
  }
  const [batches, distributions] = await Promise.all([
    listSeedBatches(pool, { seedBankId: seedBank.id }),
    listSeedDistributions(pool, { seedBankId: seedBank.id }),
  ]);
  return {
    seedBank,
    inventory: summariseSeedBankInventory(seedBank, batches, distributions),
  };
}

export async function getSeedBankInventoryDashboard(
  pool: Pool,
  partnerOrg?: string
): Promise<SeedBankInventoryDashboard> {
  const [seedBanks, batches, distributions] = await Promise.all([
    listSeedBanks(pool, { partnerOrg }),
    listSeedBatches(pool),
    listSeedDistributions(pool),
  ]);
  const seedBankIds = new Set(seedBanks.map((bank) => bank.id));
  const scopedBatches = batches.filter((batch) => seedBankIds.has(batch.seedBankId));
  const batchIds = new Set(scopedBatches.map((batch) => batch.id));
  const scopedDistributions = distributions.filter((distribution) =>
    batchIds.has(distribution.batchId)
  );
  return {
    seedBanks: seedBanks.map((seedBank) => ({
      seedBank,
      inventory: summariseSeedBankInventory(seedBank, scopedBatches, scopedDistributions),
    })),
    totals: summarisePartnerInventory(seedBanks, scopedBatches, scopedDistributions),
  };
}
