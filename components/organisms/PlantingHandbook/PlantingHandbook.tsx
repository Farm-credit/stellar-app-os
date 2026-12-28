'use client';

/**
 * Species identification guide and planting tips quick reference — Issue #1920.
 */

import { useId, useMemo, useState } from 'react';
import Link from 'next/link';
import { Droplets, Search, Scissors, Shovel, Sun, Ruler } from 'lucide-react';
import {
  HANDBOOK_SECTIONS,
  searchHandbook,
  type HandbookSection,
  type SpeciesHandbookEntry,
} from '@/lib/species/plantingGuide';
import { speciesPathForSlug } from '@/lib/species/education';
import { LeafIllustration } from './LeafIllustration';

const SECTION_ICONS: Record<HandbookSection['id'], typeof Shovel> = {
  soil: Shovel,
  watering: Droplets,
  pruning: Scissors,
};

function wateringSummary(entry: SpeciesHandbookEntry): string {
  const w = entry.watering;
  if (w.tidal) return 'Tidal: no hand watering';
  return `Every ${w.establishmentIntervalDays} days for ${w.establishmentMonths} months (${w.litresPerWatering} L), then every ${w.establishedIntervalDays} days in dry spells`;
}

export function PlantingHandbook({ entries }: { entries: readonly SpeciesHandbookEntry[] }) {
  const [query, setQuery] = useState('');
  const searchId = useId();
  const results = useMemo(() => searchHandbook(entries, query), [entries, query]);

  const status =
    results.length === 0
      ? `No species match “${query.trim()}”. Try a leaf, bark or tree name.`
      : query.trim()
        ? `${results.length} of ${entries.length} species match.`
        : `Showing all ${entries.length} species.`;

  return (
    <div className="flex flex-col gap-10">
      <section aria-labelledby="handbook-basics" className="flex flex-col gap-4">
        <h2 id="handbook-basics" className="text-2xl font-semibold text-foreground">
          Planting basics
        </h2>
        <div className="grid gap-4 md:grid-cols-3">
          {HANDBOOK_SECTIONS.map((section) => {
            const Icon = SECTION_ICONS[section.id];
            return (
              <article
                key={section.id}
                id={`basics-${section.id}`}
                className="rounded-xl border border-border bg-card p-5 shadow-sm"
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600">
                    <Icon className="h-5 w-5" aria-hidden />
                  </span>
                  <h3 className="text-lg font-semibold text-foreground">{section.title}</h3>
                </div>
                <p className="mt-3 text-sm text-muted-foreground">{section.summary}</p>
                <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-muted-foreground">
                  {section.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </article>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="handbook-species" className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 id="handbook-species" className="text-2xl font-semibold text-foreground">
              Species quick reference
            </h2>
            <p className="text-sm text-muted-foreground">
              Identify a tree in the field, then follow its soil, watering and pruning tips.
            </p>
          </div>
          <div className="relative w-full sm:w-72">
            <label htmlFor={searchId} className="sr-only">
              Search species by name, leaf or bark
            </label>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <input
              id={searchId}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="e.g. needles, thorns, latex"
              className="w-full rounded-lg border border-border bg-background py-2 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-stellar-blue"
            />
          </div>
        </div>

        <p
          role="status"
          aria-live="polite"
          className={
            results.length === 0
              ? 'rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200'
              : 'text-xs text-muted-foreground'
          }
        >
          {status}
        </p>

        <ul className="grid gap-4 lg:grid-cols-2">
          {results.map((entry) => (
            <li
              key={entry.slug}
              className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5 shadow-sm"
            >
              <article aria-labelledby={`species-${entry.slug}`} className="flex flex-col gap-4">
                <header className="flex items-start gap-4">
                  <LeafIllustration
                    shape={entry.identification.leafShape}
                    className="h-16 w-16 shrink-0 text-emerald-600"
                  />
                  <div>
                    <h3
                      id={`species-${entry.slug}`}
                      className="text-lg font-semibold text-foreground"
                    >
                      <Link href={speciesPathForSlug(entry.slug)} className="hover:underline">
                        {entry.name}
                      </Link>
                    </h3>
                    <p className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
                      {entry.identification.keyFeature}
                    </p>
                  </div>
                </header>

                <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[6rem_1fr]">
                  <dt className="font-medium text-foreground">Leaves</dt>
                  <dd className="text-muted-foreground">{entry.identification.leaves}</dd>
                  <dt className="font-medium text-foreground">Bark</dt>
                  <dd className="text-muted-foreground">{entry.identification.bark}</dd>
                  <dt className="font-medium text-foreground">Form</dt>
                  <dd className="text-muted-foreground">{entry.identification.form}</dd>
                </dl>

                <div className="flex flex-wrap gap-2 text-xs">
                  <span className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1">
                    <Sun className="h-3 w-3" aria-hidden /> {entry.sunlight}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1">
                    <Ruler className="h-3 w-3" aria-hidden /> {entry.spacingMeters} m spacing
                  </span>
                  <span className="rounded-full border border-border px-2.5 py-1">
                    Soil pH {entry.soil.phRange[0]}–{entry.soil.phRange[1]}
                  </span>
                </div>

                <div className="grid gap-3 text-sm">
                  <div>
                    <h4 className="flex items-center gap-1.5 font-semibold text-foreground">
                      <Shovel className="h-4 w-4 text-amber-700" aria-hidden /> Soil
                    </h4>
                    <p className="text-muted-foreground">{entry.soil.preferred}.</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
                      {entry.soil.preparation.map((tip) => (
                        <li key={tip}>{tip}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h4 className="flex items-center gap-1.5 font-semibold text-foreground">
                      <Droplets className="h-4 w-4 text-sky-600" aria-hidden /> Watering
                    </h4>
                    <p className="text-muted-foreground">{wateringSummary(entry)}.</p>
                    <p className="text-muted-foreground">{entry.watering.notes}</p>
                  </div>
                  <div>
                    <h4 className="flex items-center gap-1.5 font-semibold text-foreground">
                      <Scissors className="h-4 w-4 text-stellar-blue" aria-hidden /> Pruning
                    </h4>
                    <p className="text-muted-foreground">{entry.pruning.timing}</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
                      {entry.pruning.techniques.map((tip) => (
                        <li key={tip}>{tip}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </article>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
