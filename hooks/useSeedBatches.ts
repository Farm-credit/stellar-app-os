'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AdvanceSeedBatchInput,
  AppendSeedProvenanceEventInput,
  CreateSeedBatchInput,
  CreateSeedDistributionInput,
  PlantSeedDistributionInput,
  SeedBank,
  SeedBankInventorySummary,
  SeedBatch,
  SeedBatchStage,
  SeedDistribution,
  SeedDistributionStatus,
  SeedProvenanceEvent,
} from '@/types/seed-batch';

export type {
  CreateSeedBatchInput,
  CreateSeedDistributionInput,
  PlantSeedDistributionInput,
  SeedBank,
  SeedBatch,
  SeedBatchStage,
  SeedDistribution,
  SeedDistributionStatus,
  SeedProvenanceEvent,
} from '@/types/seed-batch';

export interface UseSeedBatchesOptions {
  seedBankId?: string;
  species?: string;
  status?: SeedBatchStage;
  stage?: SeedBatchStage;
  treeProfileId?: string;
  partnerOrg?: string;
  autoFetch?: boolean;
}

export interface UseSeedBatchesResult {
  batches: SeedBatch[];
  distributions: SeedDistribution[];
  seedBanks: SeedBank[];
  summary: SeedBankInventorySummary;
  loading: boolean;
  error: Error | null;
  refetch: () => Promise<void>;
  createBatch: (input: CreateSeedBatchInput) => Promise<SeedBatch | null>;
  advanceBatch: (
    batchId: string,
    stage?: SeedBatchStage,
    details?: AdvanceSeedBatchInput
  ) => Promise<SeedBatch | null>;
  linkTreeProfile: (
    batchId: string,
    treeProfileId: string,
    provenanceNotes?: string
  ) => Promise<SeedBatch | null>;
  appendProvenanceEvent: (
    batchId: string,
    input: AppendSeedProvenanceEventInput
  ) => Promise<SeedProvenanceEvent | null>;
  createDistribution: (input: CreateSeedDistributionInput) => Promise<SeedDistribution | null>;
  plantDistribution: (
    input: PlantSeedDistributionInput & { distributionId: string }
  ) => Promise<SeedDistribution | null>;
  transitionBatchStatus: (batchId: string, status: SeedBatchStage) => Promise<SeedBatch | null>;
  transitionDistributionStatus: (
    distributionId: string,
    status: SeedDistributionStatus
  ) => Promise<SeedDistribution | null>;
  getBatchesForTreeProfile: (treeProfileId: string) => SeedDistribution[];
  getDistributionsForBatch: (batchId: string) => SeedDistribution[];
}

const EMPTY_SUMMARY: SeedBankInventorySummary = {
  totalBatches: 0,
  totalQuantityKg: 0,
  storedQuantityKg: 0,
  plantedQuantityKg: 0,
  inNurseryQuantityKg: 0,
  activeDistributions: 0,
  bySpecies: {},
  byStage: {
    collection: 0,
    storage: 0,
    distribution: 0,
    planting: 0,
  },
  capacityUsedPercentage: 0,
};

function buildQuery(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      search.append(key, value);
    }
  }
  const query = search.toString();
  return query ? `?${query}` : '';
}

async function parseError(response: Response): Promise<Error> {
  try {
    const body = (await response.json()) as { error?: string; message?: string };
    if (typeof body.error === 'string') return new Error(body.error);
    if (typeof body.message === 'string') return new Error(body.message);
  } catch {
    // Ignore parse failures and use the HTTP status below.
  }
  return new Error(`Request failed with status ${response.status}`);
}

export function useSeedBatches(options: UseSeedBatchesOptions = {}): UseSeedBatchesResult {
  const {
    seedBankId,
    species,
    status,
    stage,
    treeProfileId,
    partnerOrg,
    autoFetch = true,
  } = options;
  const activeStage = stage ?? status;

  const [batches, setBatches] = useState<SeedBatch[]>([]);
  const [distributions, setDistributions] = useState<SeedDistribution[]>([]);
  const [seedBanks, setSeedBanks] = useState<SeedBank[]>([]);
  const [loading, setLoading] = useState<boolean>(autoFetch);
  const [error, setError] = useState<Error | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const bankQuery = buildQuery({ partnerOrg });
      const batchQuery = buildQuery({
        seedBankId: partnerOrg ? undefined : seedBankId,
        species,
        stage: activeStage,
        treeProfileId,
      });
      const distributionQuery = buildQuery({
        seedBankId: partnerOrg ? undefined : seedBankId,
        treeProfileId,
      });

      const [banksResponse, batchesResponse, distributionsResponse] = await Promise.all([
        fetch(`/api/seed-banks${bankQuery}`),
        fetch(`/api/seed-batches${batchQuery}`),
        fetch(`/api/seed-distributions${distributionQuery}`),
      ]);

      if (!banksResponse.ok) throw await parseError(banksResponse);
      if (!batchesResponse.ok) throw await parseError(batchesResponse);
      if (!distributionsResponse.ok) throw await parseError(distributionsResponse);

      const banksData = (await banksResponse.json()) as SeedBank[];
      const batchesData = (await batchesResponse.json()) as SeedBatch[];
      const distributionsData = (await distributionsResponse.json()) as SeedDistribution[];

      const safeBanks = Array.isArray(banksData) ? banksData : [];
      let safeBatches = Array.isArray(batchesData) ? batchesData : [];
      let safeDistributions = Array.isArray(distributionsData) ? distributionsData : [];

      if (partnerOrg || seedBankId) {
        const allowedBankIds = new Set(
          seedBankId && !partnerOrg ? [seedBankId] : safeBanks.map((bank) => bank.id)
        );
        safeBatches = safeBatches.filter((batch) => allowedBankIds.has(batch.seedBankId));
        const batchIds = new Set(safeBatches.map((batch) => batch.id));
        safeDistributions = safeDistributions.filter((distribution) =>
          batchIds.has(distribution.batchId)
        );
      }

      setSeedBanks(safeBanks);
      setBatches(safeBatches);
      setDistributions(safeDistributions);
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Failed to load seed batches.'));
    } finally {
      setLoading(false);
    }
  }, [partnerOrg, seedBankId, species, activeStage, treeProfileId]);

  useEffect(() => {
    if (autoFetch) void fetchData();
  }, [autoFetch, fetchData]);

  const createBatch = useCallback(
    async (input: CreateSeedBatchInput): Promise<SeedBatch | null> => {
      setError(null);
      try {
        const response = await fetch('/api/seed-batches', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        });
        if (!response.ok) throw await parseError(response);
        const created = (await response.json()) as SeedBatch;
        setBatches((prev) => [created, ...prev]);
        return created;
      } catch (err) {
        setError(err instanceof Error ? err : new Error('Failed to create seed batch.'));
        return null;
      }
    },
    []
  );

  const advanceBatch = useCallback(
    async (
      batchId: string,
      nextStage?: SeedBatchStage,
      details: AdvanceSeedBatchInput = {}
    ): Promise<SeedBatch | null> => {
      setError(null);
      try {
        const response = nextStage
          ? await fetch(`/api/seed-batches/${batchId}/status`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ status: nextStage, ...details }),
            })
          : await fetch(`/api/seed-batches/${batchId}/advance`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(details),
            });
        if (!response.ok) throw await parseError(response);
        const updated = (await response.json()) as SeedBatch;
        setBatches((prev) => prev.map((batch) => (batch.id === batchId ? updated : batch)));
        return updated;
      } catch (err) {
        setError(err instanceof Error ? err : new Error('Failed to advance seed batch.'));
        return null;
      }
    },
    []
  );

  const linkTreeProfile = useCallback(
    async (
      batchId: string,
      treeProfileId: string,
      provenanceNotes?: string
    ): Promise<SeedBatch | null> => {
      setError(null);
      try {
        const response = await fetch(`/api/seed-batches/${batchId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ treeProfileId, provenanceNotes }),
        });
        if (!response.ok) throw await parseError(response);
        const updated = (await response.json()) as SeedBatch;
        setBatches((prev) => prev.map((batch) => (batch.id === batchId ? updated : batch)));
        return updated;
      } catch (err) {
        setError(err instanceof Error ? err : new Error('Failed to link tree profile.'));
        return null;
      }
    },
    []
  );

  const appendProvenanceEvent = useCallback(
    async (
      batchId: string,
      input: AppendSeedProvenanceEventInput
    ): Promise<SeedProvenanceEvent | null> => {
      setError(null);
      try {
        const response = await fetch(`/api/seed-batches/${batchId}/provenance`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        });
        if (!response.ok) throw await parseError(response);
        const event = (await response.json()) as SeedProvenanceEvent;
        setBatches((prev) =>
          prev.map((batch) =>
            batch.id === batchId
              ? { ...batch, provenanceEvents: [...(batch.provenanceEvents ?? []), event] }
              : batch
          )
        );
        return event;
      } catch (err) {
        setError(err instanceof Error ? err : new Error('Failed to add provenance event.'));
        return null;
      }
    },
    []
  );

  const createDistribution = useCallback(
    async (input: CreateSeedDistributionInput): Promise<SeedDistribution | null> => {
      setError(null);
      try {
        const response = await fetch('/api/seed-distributions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        });
        if (!response.ok) throw await parseError(response);
        const created = (await response.json()) as SeedDistribution;
        setDistributions((prev) => [created, ...prev]);
        return created;
      } catch (err) {
        setError(err instanceof Error ? err : new Error('Failed to create seed distribution.'));
        return null;
      }
    },
    []
  );

  const plantDistribution = useCallback(
    async (
      input: PlantSeedDistributionInput & { distributionId: string }
    ): Promise<SeedDistribution | null> => {
      setError(null);
      try {
        const response = await fetch(`/api/seed-distributions/${input.distributionId}/plant`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            treeProfileId: input.treeProfileId,
            plantingSiteId: input.plantingSiteId,
            plantingSiteName: input.plantingSiteName,
            plantedAt: input.plantedAt,
            notes: input.notes,
          }),
        });
        if (!response.ok) throw await parseError(response);
        const updated = (await response.json()) as SeedDistribution;
        setDistributions((prev) =>
          prev.map((distribution) =>
            distribution.id === input.distributionId ? updated : distribution
          )
        );
        setBatches((prev) =>
          prev.map((batch) =>
            batch.id === updated.batchId
              ? { ...batch, stage: 'planting', treeProfileId: updated.treeProfileId }
              : batch
          )
        );
        return updated;
      } catch (err) {
        setError(err instanceof Error ? err : new Error('Failed to plant seed distribution.'));
        return null;
      }
    },
    []
  );

  const transitionBatchStatus = useCallback(
    (batchId: string, nextStatus: SeedBatchStage) => advanceBatch(batchId, nextStatus),
    [advanceBatch]
  );

  const transitionDistributionStatus = useCallback(
    async (
      distributionId: string,
      nextStatus: SeedDistributionStatus
    ): Promise<SeedDistribution | null> => {
      setError(null);
      try {
        const response = await fetch(`/api/seed-distributions/${distributionId}/status`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: nextStatus }),
        });
        if (!response.ok) throw await parseError(response);
        const updated = (await response.json()) as SeedDistribution;
        setDistributions((prev) =>
          prev.map((distribution) => (distribution.id === distributionId ? updated : distribution))
        );
        return updated;
      } catch (err) {
        setError(
          err instanceof Error ? err : new Error('Failed to update seed distribution status.')
        );
        return null;
      }
    },
    []
  );

  const getBatchesForTreeProfile = useCallback(
    (profileId: string): SeedDistribution[] =>
      distributions.filter((distribution) => distribution.treeProfileId === profileId),
    [distributions]
  );

  const getDistributionsForBatch = useCallback(
    (batchId: string): SeedDistribution[] =>
      distributions.filter((distribution) => distribution.batchId === batchId),
    [distributions]
  );

  const summary = useMemo<SeedBankInventorySummary>(() => {
    if (batches.length === 0 && distributions.length === 0) return EMPTY_SUMMARY;

    const bySpecies: Record<string, number> = {};
    const byStage: SeedBankInventorySummary['byStage'] = {
      collection: 0,
      storage: 0,
      distribution: 0,
      planting: 0,
    };
    let totalQuantityKg = 0;
    let storedQuantityKg = 0;
    let plantedQuantityKg = 0;
    let inNurseryQuantityKg = 0;

    for (const batch of batches) {
      totalQuantityKg += batch.quantityKg;
      bySpecies[batch.species] = (bySpecies[batch.species] ?? 0) + batch.quantityKg;
      byStage[batch.stage] += 1;
      if (batch.stage === 'storage') storedQuantityKg += batch.quantityKg;
      if (batch.stage === 'planting') plantedQuantityKg += batch.quantityKg;
      if (batch.stage === 'distribution') inNurseryQuantityKg += batch.quantityKg;
    }

    const activeDistributions = distributions.filter(
      (distribution) => distribution.status === 'pending' || distribution.status === 'in_transit'
    ).length;

    return {
      totalBatches: batches.length,
      totalQuantityKg,
      storedQuantityKg,
      plantedQuantityKg,
      inNurseryQuantityKg,
      activeDistributions,
      bySpecies,
      byStage,
      capacityUsedPercentage: 0,
    };
  }, [batches, distributions]);

  return {
    batches,
    distributions,
    seedBanks,
    summary,
    loading,
    error,
    refetch: fetchData,
    createBatch,
    advanceBatch,
    linkTreeProfile,
    appendProvenanceEvent,
    createDistribution,
    plantDistribution,
    transitionBatchStatus,
    transitionDistributionStatus,
    getBatchesForTreeProfile,
    getDistributionsForBatch,
  };
}

export default useSeedBatches;
