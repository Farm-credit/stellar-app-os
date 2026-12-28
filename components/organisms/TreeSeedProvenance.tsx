'use client';

import { useEffect, useState } from 'react';
import type { TreeSeedProvenance } from '@/types/seed-batch';

const STAGE_LABELS: Record<string, string> = {
  collection: 'Collected',
  storage: 'Stored',
  distribution: 'Distributed to nursery',
  planting: 'Planted',
};

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export default function TreeSeedProvenance({ treeId }: { treeId: string }) {
  const [provenance, setProvenance] = useState<TreeSeedProvenance | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const response = await fetch(`/api/trees/${encodeURIComponent(treeId)}/provenance`);
        if (!response.ok) {
          if (active) setProvenance(null);
          return;
        }
        const body = (await response.json()) as { provenance?: TreeSeedProvenance };
        if (active) setProvenance(body.provenance ?? null);
      } catch {
        if (active) setProvenance(null);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [treeId]);

  if (!provenance) return null;

  return (
    <section
      aria-label="Seed provenance"
      className="mx-auto max-w-3xl px-4 pb-6"
      data-testid="tree-seed-provenance"
    >
      <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-gray-900">Seed provenance</h2>
            <p className="mt-0.5 text-xs text-gray-500">
              Batch {provenance.batchCode} · {provenance.species}
              {provenance.seedBankName ? ` · ${provenance.seedBankName}` : ''}
            </p>
          </div>
          {provenance.seedBankName ? (
            <span className="rounded-full border border-green-200 bg-green-50 px-2 py-0.5 text-xs font-medium text-green-800">
              {provenance.seedBankName}
            </span>
          ) : null}
        </div>

        <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
          <div>
            <dt className="text-gray-500">Collection site</dt>
            <dd className="text-gray-900">{provenance.collectionSite}</dd>
          </div>
          <div>
            <dt className="text-gray-500">Collected</dt>
            <dd className="text-gray-900">
              {formatDate(provenance.collectedAt)}
              {provenance.collectedBy ? ` by ${provenance.collectedBy}` : ''}
            </dd>
          </div>
        </dl>

        <ol className="mt-4 space-y-3 border-t border-gray-100 pt-3">
          {provenance.distributionChain.map((step, index) => (
            <li key={`${step.stage}-${step.occurredAt}-${index}`} className="flex gap-2 text-xs">
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-green-500" />
              <div>
                <p className="font-medium text-gray-900">
                  {STAGE_LABELS[step.stage] ?? step.stage} · {formatDate(step.occurredAt)}
                </p>
                {step.location || step.actor || step.notes ? (
                  <p className="text-gray-500">
                    {[step.location, step.actor, step.notes].filter(Boolean).join(' — ')}
                  </p>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
