'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import { useWalletContext } from '@/contexts/WalletContext';
import { authenticateFreighter } from '@/lib/auth/authenticateFreighter';
import { forestSummary, type ForestTree } from '@/lib/trees/my-forest';

const ForestMap = dynamic(() => import('@/components/organisms/SponsorImpact/ForestPortfolioMap'), {
  ssr: false,
  loading: () => <p role="status">Loading map...</p>,
});

function SponsorForest({ address }: { address: string }) {
  const [trees, setTrees] = useState<ForestTree[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [species, setSpecies] = useState('');
  const [health, setHealth] = useState('');
  const [region, setRegion] = useState('');
  const [sort, setSort] = useState<'treeId' | 'species' | 'region' | 'health'>('treeId');
  const [map, setMap] = useState(false);

  async function load() {
    setBusy(true);
    setError('');
    setTrees(null);
    try {
      const token = await authenticateFreighter(address);
      const result = await fetch('/api/sponsor/my-forest', {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (!result.ok)
        throw new Error('Unable to load your forest. Please verify your wallet again.');
      const data = (await result.json()) as { trees: ForestTree[] };
      setTrees(data.trees);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your forest');
    } finally {
      setBusy(false);
    }
  }

  const summary = forestSummary(trees ?? []);
  const filtered = (trees ?? [])
    .filter(
      (tree) =>
        (!species || tree.species === species) &&
        (!health || tree.health === health) &&
        (!region || tree.region === region)
    )
    .sort((a, b) => a[sort].localeCompare(b[sort]));
  const filters = [
    { label: 'Species', field: 'species', value: species, update: setSpecies },
    { label: 'Health', field: 'health', value: health, update: setHealth },
    { label: 'Location', field: 'region', value: region, update: setRegion },
  ] as const;

  return (
    <section className="space-y-6">
      <button className="rounded-lg border px-4 py-2" disabled={busy} onClick={() => void load()}>
        {busy ? 'Loading your forest...' : 'Verify wallet and load forest'}
      </button>
      {error && <p role="alert">{error}</p>}
      {trees && (
        <>
          <dl className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-xl border p-4">
              <dt>Total sponsored trees</dt>
              <dd className="text-2xl font-bold">{summary.totalTrees}</dd>
            </div>
            <div className="rounded-xl border p-4">
              <dt>Verified CO₂ absorbed (credited measurements)</dt>
              <dd className="text-2xl font-bold">
                {summary.co2Kg === null ? 'Unavailable' : `${summary.co2Kg.toFixed(2)} kg`}
              </dd>
              <p className="text-sm text-muted-foreground">
                Measurements for {summary.measuredTrees} of {summary.totalTrees} trees
              </p>
            </div>
            <div className="rounded-xl border p-4">
              <dt>Years sponsored</dt>
              <dd className="text-2xl font-bold">{summary.yearsSponsored.toFixed(1)}</dd>
            </div>
          </dl>
          {trees.length === 0 ? (
            <p>No sponsored trees found for this wallet.</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-4">
                {filters.map(({ label, field, value, update }) => (
                  <label key={field} className="flex flex-col gap-1">
                    {label}
                    <select
                      className="rounded border bg-background p-2"
                      value={value}
                      onChange={(e) => update(e.target.value)}
                    >
                      <option value="">All</option>
                      {[...new Set(trees.map((tree) => tree[field]))].sort().map((option) => (
                        <option key={option}>{option}</option>
                      ))}
                    </select>
                  </label>
                ))}
                <label className="flex flex-col gap-1">
                  Sort by
                  <select
                    className="rounded border bg-background p-2"
                    value={sort}
                    onChange={(e) => setSort(e.target.value as typeof sort)}
                  >
                    <option value="treeId">Tree ID</option>
                    <option value="species">Species</option>
                    <option value="region">Location</option>
                    <option value="health">Health</option>
                  </select>
                </label>
              </div>
              <div className="flex gap-2">
                <button
                  className="rounded border px-4 py-2"
                  aria-pressed={!map}
                  onClick={() => setMap(false)}
                >
                  List
                </button>
                <button
                  className="rounded border px-4 py-2"
                  aria-pressed={map}
                  onClick={() => setMap(true)}
                >
                  Map
                </button>
              </div>
              {filtered.length === 0 ? (
                <p>No trees match these filters.</p>
              ) : map ? (
                <ForestMap
                  projects={[{ name: 'My forest', color: '#00B36B', trees: filtered }]}
                  onProjectSelect={() => setMap(false)}
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr>
                        {[
                          'Tree ID',
                          'Species',
                          'Location',
                          'Lifecycle',
                          'Health',
                          'Verified height',
                        ].map((heading) => (
                          <th className="p-3" key={heading}>
                            {heading}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((tree) => (
                        <tr className="border-t" key={tree.id}>
                          <td className="p-3">{tree.treeId}</td>
                          <td>{tree.species}</td>
                          <td>{tree.region}</td>
                          <td>{tree.status}</td>
                          <td>{tree.health}</td>
                          <td>{tree.heightCm === null ? 'Unavailable' : `${tree.heightCm} cm`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

export default function MyForestPage() {
  const { wallet, connect } = useWalletContext();
  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-10">
      <h1 className="text-3xl font-bold">My Forest</h1>
      {wallet?.isConnected && wallet.type === 'freighter' ? (
        <SponsorForest key={wallet.publicKey} address={wallet.publicKey} />
      ) : (
        <button className="rounded-lg border px-4 py-2" onClick={() => void connect('freighter')}>
          Connect Freighter wallet
        </button>
      )}
    </main>
  );
}
