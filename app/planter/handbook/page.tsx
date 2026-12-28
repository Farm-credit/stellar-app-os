import type { Metadata } from 'next';
import Link from 'next/link';
import { PlantingHandbook } from '@/components/organisms/PlantingHandbook/PlantingHandbook';
import { getHandbookEntries } from '@/lib/species/plantingGuide';

export const metadata: Metadata = {
  title: 'Planting Handbook: Species ID & Planting Tips | FarmCredit',
  description:
    'Illustrated quick reference for planters: identify each tree species and follow its soil preparation, watering interval and pruning guidance.',
};

export default function PlantingHandbookPage() {
  const entries = getHandbookEntries();

  return (
    <main className="min-h-screen bg-background px-4 py-8 sm:px-6 lg:px-8">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8">
        <header className="rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <span className="inline-flex items-center rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              Planting Handbook
            </span>
            <Link
              href="/planter/guide"
              className="text-xs font-medium text-stellar-blue hover:underline sm:text-sm"
            >
              Tree verification guide &rarr;
            </Link>
          </div>
          <h1 className="mt-4 text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
            Species Identification &amp; Planting Tips
          </h1>
          <p className="mt-3 text-base text-muted-foreground sm:text-lg">
            A quick field reference for farmers, urban planters, schools and verifiers: recognise
            each species we plant and give it the soil, water and pruning it needs to survive.
          </p>
        </header>

        <PlantingHandbook entries={entries} />
      </div>
    </main>
  );
}
