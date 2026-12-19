import type { Metadata } from 'next';
import { OffRampStatusTracker } from '@/components/organisms/OffRampStatusTracker/OffRampStatusTracker';

export const metadata: Metadata = {
  title: 'Off-ramp | FarmCredit',
  description:
    'Track your Stellar USDC to local currency off-ramp status with Fundable.',
};

interface OffRampPageProps {
  searchParams?: Promise<{ payoutId?: string }>;
}

export default async function OffRampPage({ searchParams }: OffRampPageProps) {
  const params = searchParams ? await searchParams : {};
  return (
    <main className="min-h-screen bg-background">
      <OffRampStatusTracker initialPayoutId={params.payoutId} />
    </main>
  );
}
