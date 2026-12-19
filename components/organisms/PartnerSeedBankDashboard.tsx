'use client';

import { useCallback, useEffect, useState } from 'react';
import SeedBankInventory from '@/components/seed-batches/SeedBankInventory';
import type { SeedBankInventoryDashboard, SeedBatch, SeedDistribution } from '@/types/seed-batch';

interface PartnerSeedBankDashboardProps {
  partnerId: string;
}

function formatKg(value: number): string {
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} kg`;
}

export default function PartnerSeedBankDashboard({ partnerId }: PartnerSeedBankDashboardProps) {
  const [dashboard, setDashboard] = useState<SeedBankInventoryDashboard | null>(null);
  const [batches, setBatches] = useState<SeedBatch[]>([]);
  const [distributions, setDistributions] = useState<SeedDistribution[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const query = `partnerOrg=${encodeURIComponent(partnerId)}`;
      const [dashboardResponse, batchesResponse, distributionsResponse] = await Promise.all([
        fetch(`/api/seed-banks/inventory?${query}`),
        fetch('/api/seed-batches'),
        fetch('/api/seed-distributions'),
      ]);

      if (!dashboardResponse.ok) {
        throw new Error('Failed to load seed bank inventory.');
      }
      const dashboardData = (await dashboardResponse.json()) as SeedBankInventoryDashboard;
      const batchData = batchesResponse.ok ? ((await batchesResponse.json()) as SeedBatch[]) : [];
      const distributionData = distributionsResponse.ok
        ? ((await distributionsResponse.json()) as SeedDistribution[])
        : [];

      setDashboard(dashboardData);
      const bankIds = new Set(dashboardData.seedBanks.map((item) => item.seedBank.id));
      setBatches(
        (Array.isArray(batchData) ? batchData : []).filter((batch) => bankIds.has(batch.seedBankId))
      );
      const batchIds = new Set(
        (Array.isArray(batchData) ? batchData : [])
          .filter((batch) => bankIds.has(batch.seedBankId))
          .map((batch) => batch.id)
      );
      setDistributions(
        (Array.isArray(distributionData) ? distributionData : []).filter((distribution) =>
          batchIds.has(distribution.batchId)
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load seed bank inventory.');
    } finally {
      setLoading(false);
    }
  }, [partnerId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return <p className="text-sm text-gray-500">Loading seed bank inventory…</p>;
  }

  if (error) {
    return (
      <div
        role="alert"
        className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
      >
        {error}
      </div>
    );
  }

  const banks = dashboard?.seedBanks ?? [];
  const totals = dashboard?.totals;

  return (
    <div className="space-y-6">
      {totals ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-gray-200 bg-white p-4">
            <p className="text-xs uppercase tracking-wide text-gray-500">Seed banks</p>
            <p className="mt-1 text-xl font-semibold text-gray-900">{banks.length}</p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-white p-4">
            <p className="text-xs uppercase tracking-wide text-gray-500">Total batches</p>
            <p className="mt-1 text-xl font-semibold text-gray-900">{totals.totalBatches}</p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-white p-4">
            <p className="text-xs uppercase tracking-wide text-gray-500">Seed tracked</p>
            <p className="mt-1 text-xl font-semibold text-gray-900">
              {formatKg(totals.totalQuantityKg)}
            </p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-white p-4">
            <p className="text-xs uppercase tracking-wide text-gray-500">Active distributions</p>
            <p className="mt-1 text-xl font-semibold text-gray-900">{totals.activeDistributions}</p>
          </div>
        </div>
      ) : null}

      {banks.length === 0 ? (
        <p className="rounded-lg border border-dashed border-gray-300 bg-white p-6 text-center text-sm text-gray-500">
          No seed banks are linked to this partner organisation yet.
        </p>
      ) : (
        banks.map(({ seedBank }) => (
          <SeedBankInventory
            key={seedBank.id}
            seedBank={seedBank}
            partnerName={seedBank.partnerOrg}
            batches={batches.filter((batch) => batch.seedBankId === seedBank.id)}
            distributions={distributions}
          />
        ))
      )}
    </div>
  );
}
