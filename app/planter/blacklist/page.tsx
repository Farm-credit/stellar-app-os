import type { Metadata } from 'next';
import { PlanterBlacklistAppealCenter } from '@/components/organisms/PlanterBlacklistAppealCenter/PlanterBlacklistAppealCenter';

export const metadata: Metadata = {
  title: 'Blacklist Status & Appeals | FarmCredit',
  description:
    'Check planter blacklist status against the Stellar planter-blacklist contract and submit an appeal with supporting evidence.',
};

interface PlanterBlacklistPageProps {
  searchParams?: Promise<{ address?: string }>;
}

export default async function PlanterBlacklistPage({ searchParams }: PlanterBlacklistPageProps) {
  const params = searchParams ? await searchParams : {};
  return (
    <main className="min-h-screen bg-background">
      <PlanterBlacklistAppealCenter initialAddress={params.address} />
    </main>
  );
}
