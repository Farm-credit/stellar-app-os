'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { MultiForestData, PortfolioMetrics } from '@/lib/portfolio/multi-forest';

const ForestPortfolioMap = dynamic(() => import('./ForestPortfolioMap'), { ssr: false });
const PAGE_SIZE = 25;

function Health({ metrics }: { metrics: PortfolioMetrics }) {
  return (
    <div>
      <p>{metrics.active} active · {metrics.pending} funded/pending · {metrics.failed} failed</p>
      <p>
        {metrics.averageHealth === null ? 'No health observations' : `Average health: ${metrics.averageHealth.toFixed(1)}/100`}
        {' · '}{metrics.observed} of {metrics.trees} trees observed
      </p>
    </div>
  );
}

export function MultiForestPortfolio({ sponsorAddress }: { sponsorAddress: string }) {
  const [portfolio, setPortfolio] = useState<MultiForestData | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/sponsor/forest-portfolio?sponsor=${encodeURIComponent(sponsorAddress)}`, { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw new Error('Portfolio unavailable');
        const data: MultiForestData = await response.json();
        if (!controller.signal.aborted) setPortfolio(data);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [sponsorAddress, attempt]);

  function selectProject(name: string | null) {
    setSelected(name);
    setPage(1);
  }
  if (error) return (
    <div role="alert">
      <p>Unable to load forest portfolio.</p>
      <button type="button" onClick={() => { setError(false); setAttempt((value) => value + 1); }}>Retry</button>
    </div>
  );
  if (!portfolio) return <p role="status">Loading forest portfolio…</p>;

  const project = portfolio.projects.find((item) => item.name === selected);
  const displayed = project ? [project] : portfolio.projects;
  const trees = project?.trees ?? [];
  const stats = [
    ['Trees sponsored', portfolio.totals.trees.toLocaleString()],
    ['Projects', portfolio.projects.length.toLocaleString()],
    ['Distinct species', portfolio.totals.species.toLocaleString()],
    ['Estimated annual CO₂', `${(portfolio.totals.annualCo2Kg / 1000).toFixed(2)} t/year`],
  ];
  return (
    <section className="space-y-6" aria-labelledby="multi-forest-heading">
      <h2 id="multi-forest-heading" className="text-2xl font-bold">Forest portfolio</h2>
      <p className="text-sm text-muted-foreground">
        Demo registry records only. Health observations may be seeded demo data.
        CO₂ is an annual estimate for active trees, not verified credits.
        Live ownership and protected-area totals are not available from this source.
      </p>
      {!portfolio.projects.length ? (
        <p role="status">No attributed trees are available in the current registry for this wallet.</p>
      ) : (
        <>
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {stats.map(([label, value]) => (
              <div key={label} className="rounded-xl border bg-card p-4">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="text-2xl font-bold">{value}</dd>
              </div>
            ))}
          </dl>
          <section aria-label="Portfolio health overview" className="rounded-xl border p-4">
            <h3 className="font-bold">Health overview</h3>
            <Health metrics={portfolio.totals} />
          </section>
          <div className="flex flex-wrap gap-2" aria-label="Project filters">
            <button type="button" aria-pressed={!project} className="rounded-lg border px-3 py-2" onClick={() => selectProject(null)}>All projects</button>
            {portfolio.projects.map((item) => (
              <button key={item.name} type="button" aria-pressed={project?.name === item.name} className="flex items-center gap-2 rounded-lg border px-3 py-2" onClick={() => selectProject(item.name)}>
                <span aria-hidden="true" className="h-3 w-3 rounded-full" style={{ backgroundColor: item.color }} />
                {item.name}
              </button>
            ))}
          </div>
          <ForestPortfolioMap projects={displayed} onProjectSelect={selectProject} />
          <div className="grid gap-3">
            {displayed.map((item) => (
              <article key={item.name} className="rounded-xl border bg-card p-4">
                <h3 className="font-bold">{item.name}</h3>
                <p>{item.metrics.trees} trees · {item.metrics.species} species · {(item.metrics.annualCo2Kg / 1000).toFixed(2)} t CO₂/year</p>
                <Health metrics={item.metrics} />
                <button type="button" className="mt-2 underline" onClick={() => selectProject(item.name)}>View trees in {item.name}</button>
              </article>
            ))}
          </div>
          {project && (
            <section aria-label="Project trees" className="space-y-3">
              <h3 className="font-bold">Trees in {project.name}</h3>
              <ul className="space-y-2">
                {trees.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((tree) => (
                  <li key={tree.id} className="rounded-lg border p-3">
                    <Link className="font-semibold underline" href={`/trees/${encodeURIComponent(tree.id)}`}>{tree.treeId}</Link>
                    <p>{tree.species} · {tree.region} · {tree.status}</p>
                    <p>{tree.healthScore === null ? 'Health unavailable' : `Health: ${tree.healthScore}/100`}</p>
                    {!tree.location && <p>Map location unavailable</p>}
                  </li>
                ))}
              </ul>
              <div className="flex items-center gap-3">
                <button type="button" disabled={page === 1} onClick={() => setPage((value) => value - 1)}>Previous</button>
                <span>Page {page} of {Math.ceil(trees.length / PAGE_SIZE)}</span>
                <button type="button" disabled={page * PAGE_SIZE >= trees.length} onClick={() => setPage((value) => value + 1)}>Next</button>
              </div>
            </section>
          )}
        </>
      )}
    </section>
  );
}
