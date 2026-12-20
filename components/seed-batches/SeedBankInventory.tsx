'use client';

import { useMemo, useState } from 'react';
import {
  SEED_BATCH_STAGES,
  type SeedBank,
  type SeedBatch,
  type SeedBatchStage,
  type SeedDistribution,
} from '@/types/seed-batch';

const STAGE_LABELS: Record<SeedBatchStage, string> = {
  collection: 'Collection',
  storage: 'Storage',
  distribution: 'Distribution',
  planting: 'Planting',
};

const STAGE_COLORS: Record<SeedBatchStage, string> = {
  collection: 'bg-amber-100 text-amber-800 border-amber-200',
  storage: 'bg-blue-100 text-blue-800 border-blue-200',
  distribution: 'bg-purple-100 text-purple-800 border-purple-200',
  planting: 'bg-green-100 text-green-800 border-green-200',
};

export interface SeedBankInventoryProps {
  seedBank?: SeedBank | null;
  batches: SeedBatch[];
  distributions?: SeedDistribution[];
  partnerName?: string;
  className?: string;
}

function formatKg(value: number): string {
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} kg`;
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function MetricCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-3">
      <p className="text-xs uppercase tracking-wide text-gray-500">{label}</p>
      <p className="mt-1 text-lg font-semibold text-gray-900">{value}</p>
    </div>
  );
}

function BatchRow({
  batch,
  distributions,
}: {
  batch: SeedBatch;
  distributions: SeedDistribution[];
}) {
  const [expanded, setExpanded] = useState(false);
  const batchDistributions = distributions.filter(
    (distribution) => distribution.batchId === batch.id
  );

  return (
    <li className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="text-sm font-semibold text-gray-900">
            {batch.species}
            {batch.scientificName ? (
              <span className="ml-1 font-normal italic text-gray-500">
                ({batch.scientificName})
              </span>
            ) : null}
          </h4>
          <p className="mt-0.5 text-xs text-gray-500">
            Batch {batch.batchCode} · {formatKg(batch.quantityKg)} · Collected{' '}
            {formatDate(batch.collectedAt)} from {batch.collectionSite}
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium ${STAGE_COLORS[batch.stage]}`}
        >
          {STAGE_LABELS[batch.stage]}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-gray-500">
        <span>{formatKg(batch.quantityRemainingKg)} remaining</span>
        {batch.storageLocation ? <span>Stored at {batch.storageLocation}</span> : null}
        {batch.seedBankName ? <span>Seed bank: {batch.seedBankName}</span> : null}
        {batch.treeProfileId ? (
          <a
            href={`/trees/${batch.treeProfileId}`}
            className="font-medium text-green-700 underline hover:text-green-800"
          >
            Tree profile {batch.treeProfileId}
          </a>
        ) : (
          <span>Tree profile not linked</span>
        )}
      </div>

      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="mt-3 text-xs font-medium text-green-700 hover:text-green-800"
        aria-expanded={expanded}
      >
        {expanded ? 'Hide provenance & distributions' : 'View provenance & distributions'}
      </button>

      {expanded ? (
        <div className="mt-3 grid gap-4 border-t border-gray-100 pt-3 md:grid-cols-2">
          <div>
            <h5 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
              Provenance
            </h5>
            {batch.provenanceEvents && batch.provenanceEvents.length > 0 ? (
              <ol className="mt-2 space-y-2">
                {batch.provenanceEvents.map((event) => (
                  <li key={event.id} className="flex gap-2 text-xs">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-green-500" />
                    <div>
                      <p className="text-gray-900">
                        {STAGE_LABELS[event.stage]} · {formatDate(event.occurredAt)}
                        {event.location ? ` · ${event.location}` : ''}
                      </p>
                      {event.actor || event.notes ? (
                        <p className="text-gray-500">
                          {[event.actor, event.notes].filter(Boolean).join(' — ')}
                        </p>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-1 text-xs text-gray-400">No provenance events recorded.</p>
            )}
          </div>

          <div>
            <h5 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
              Distributions
            </h5>
            {batchDistributions.length > 0 ? (
              <ul className="mt-2 space-y-2">
                {batchDistributions.map((distribution) => (
                  <li key={distribution.id} className="text-xs">
                    <p className="text-gray-900">
                      {formatKg(distribution.quantityKg)} to {distribution.nurseryName} ·{' '}
                      {distribution.status}
                    </p>
                    <p className="text-gray-500">
                      {distribution.plantingSiteName
                        ? `Planting site: ${distribution.plantingSiteName}`
                        : 'Planting site pending'}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-xs text-gray-400">No distributions recorded.</p>
            )}
          </div>
        </div>
      ) : null}
    </li>
  );
}

export function SeedBankInventory({
  seedBank = null,
  batches,
  distributions = [],
  partnerName,
  className = '',
}: SeedBankInventoryProps) {
  const [activeStage, setActiveStage] = useState<SeedBatchStage | 'all'>('all');
  const [activeSpecies, setActiveSpecies] = useState('all');

  const stageCounts = useMemo(() => {
    const counts: Record<SeedBatchStage, number> = {
      collection: 0,
      storage: 0,
      distribution: 0,
      planting: 0,
    };
    for (const batch of batches) counts[batch.stage] += 1;
    return counts;
  }, [batches]);

  const speciesBreakdown = useMemo(() => {
    const map = new Map<string, { count: number; quantityKg: number }>();
    for (const batch of batches) {
      const entry = map.get(batch.species) ?? { count: 0, quantityKg: 0 };
      entry.count += 1;
      entry.quantityKg += batch.quantityKg;
      map.set(batch.species, entry);
    }
    return Array.from(map.entries())
      .map(([species, value]) => ({ species, ...value }))
      .sort((a, b) => b.quantityKg - a.quantityKg);
  }, [batches]);

  const filteredBatches = useMemo(
    () =>
      batches.filter((batch) => {
        if (activeStage !== 'all' && batch.stage !== activeStage) return false;
        if (activeSpecies !== 'all' && batch.species !== activeSpecies) return false;
        return true;
      }),
    [batches, activeStage, activeSpecies]
  );

  const totalQuantityKg = useMemo(
    () => batches.reduce((sum, batch) => sum + batch.quantityKg, 0),
    [batches]
  );
  const storedQuantityKg = useMemo(
    () =>
      batches
        .filter((batch) => batch.stage === 'storage')
        .reduce((sum, batch) => sum + batch.quantityKg, 0),
    [batches]
  );
  const inNurseryQuantityKg = useMemo(
    () =>
      batches
        .filter((batch) => batch.stage === 'distribution')
        .reduce((sum, batch) => sum + batch.quantityKg, 0),
    [batches]
  );
  const plantedQuantityKg = useMemo(
    () =>
      batches
        .filter((batch) => batch.stage === 'planting')
        .reduce((sum, batch) => sum + batch.quantityKg, 0),
    [batches]
  );

  const capacityKg = seedBank?.capacityKg ?? 0;
  const usedKg = seedBank?.usedKg ?? storedQuantityKg;
  const capacityPercent =
    capacityKg > 0 ? Math.min(100, Math.round((usedKg / capacityKg) * 100)) : 0;

  return (
    <section
      className={`rounded-xl border border-gray-200 bg-gray-50 p-4 ${className}`}
      aria-label="Seed bank inventory"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Seed Bank Inventory</h2>
          <p className="text-xs text-gray-500">
            {partnerName ?? seedBank?.partnerOrg ?? 'Partner organisation'}
            {seedBank ? ` · ${seedBank.name}` : ''} · {batches.length} batch
            {batches.length === 1 ? '' : 'es'} · {formatKg(totalQuantityKg)} tracked
          </p>
        </div>
      </header>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard label="Total batches" value={String(batches.length)} />
        <MetricCard label="In storage" value={formatKg(storedQuantityKg)} />
        <MetricCard label="At nurseries" value={formatKg(inNurseryQuantityKg)} />
        <MetricCard label="Planted" value={formatKg(plantedQuantityKg)} />
      </div>

      {seedBank ? (
        <div className="mt-4 rounded-lg border border-gray-200 bg-white p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-sm font-medium text-gray-900">
              {seedBank.name} storage capacity
            </span>
            <span className="text-xs text-gray-500">
              {formatKg(usedKg)} / {formatKg(capacityKg)} ({capacityPercent}%)
            </span>
          </div>
          <div
            className="mt-2 h-2 w-full overflow-hidden rounded-full bg-gray-100"
            role="progressbar"
            aria-valuenow={capacityPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`${seedBank.name} capacity used`}
          >
            <div
              className={`h-full rounded-full ${
                capacityPercent >= 90
                  ? 'bg-red-500'
                  : capacityPercent >= 70
                    ? 'bg-amber-500'
                    : 'bg-green-500'
              }`}
              style={{ width: `${capacityPercent}%` }}
            />
          </div>
        </div>
      ) : null}

      {speciesBreakdown.length > 0 ? (
        <div className="mt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
            By species
          </h3>
          <ul className="mt-2 divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white">
            {speciesBreakdown.map((entry) => (
              <li
                key={entry.species}
                className="flex items-center justify-between px-3 py-2 text-xs"
              >
                <span className="font-medium text-gray-900">{entry.species}</span>
                <span className="text-gray-500">
                  {entry.count} batch{entry.count === 1 ? '' : 'es'} · {formatKg(entry.quantityKg)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeStage === 'all'}
          onClick={() => setActiveStage('all')}
          className={`rounded-full border px-3 py-1 text-xs font-medium ${
            activeStage === 'all'
              ? 'border-gray-900 bg-gray-900 text-white'
              : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-100'
          }`}
        >
          All ({batches.length})
        </button>
        {SEED_BATCH_STAGES.map((stage) => (
          <button
            key={stage}
            type="button"
            role="tab"
            aria-selected={activeStage === stage}
            onClick={() => setActiveStage(stage)}
            className={`rounded-full border px-3 py-1 text-xs font-medium ${
              activeStage === stage
                ? 'border-gray-900 bg-gray-900 text-white'
                : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-100'
            }`}
          >
            {STAGE_LABELS[stage]} ({stageCounts[stage]})
          </button>
        ))}
      </div>

      {speciesBreakdown.length > 1 ? (
        <div className="mt-3">
          <label htmlFor="seed-bank-species-filter" className="text-xs font-medium text-gray-600">
            Filter by species
          </label>
          <select
            id="seed-bank-species-filter"
            value={activeSpecies}
            onChange={(event) => setActiveSpecies(event.target.value)}
            className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900 sm:w-64"
          >
            <option value="all">All species</option>
            {speciesBreakdown.map((entry) => (
              <option key={entry.species} value={entry.species}>
                {entry.species}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {filteredBatches.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-gray-300 bg-white p-6 text-center text-sm text-gray-500">
          No seed batches match the current filters.
        </p>
      ) : (
        <ul className="mt-4 space-y-3">
          {filteredBatches.map((batch) => (
            <BatchRow key={batch.id} batch={batch} distributions={distributions} />
          ))}
        </ul>
      )}
    </section>
  );
}

export default SeedBankInventory;
