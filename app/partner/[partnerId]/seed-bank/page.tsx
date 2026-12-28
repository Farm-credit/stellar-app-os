import type { ReactNode } from 'react';
import PartnerSeedBankDashboard from '@/components/organisms/PartnerSeedBankDashboard';

interface Props {
  params: Promise<{ partnerId: string }>;
}

/**
 * Partner seed bank inventory dashboard (Issue #1709).
 * Shows batches, storage capacity, and provenance for a partner organisation.
 */
export default async function PartnerSeedBankPage({ params }: Props): Promise<ReactNode> {
  const { partnerId } = await params;

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-8">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wide text-green-700">
          Partner dashboard
        </p>
        <h1 className="mt-1 text-2xl font-bold text-gray-900">Seed Bank Inventory</h1>
        <p className="mt-1 text-sm text-gray-600">
          Track native plant seeds from collection to storage, nursery distribution, and planting.
          Every batch keeps its provenance trail.
        </p>
      </header>
      <PartnerSeedBankDashboard partnerId={partnerId} />
    </div>
  );
}
