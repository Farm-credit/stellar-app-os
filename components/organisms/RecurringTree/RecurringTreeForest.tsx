'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useWalletContext } from '@/contexts/WalletContext';
import { authenticateFreighter } from '@/lib/auth/authenticateFreighter';
import type { PlanAction, RecurringForest } from '@/lib/recurring-tree/types';

function WalletForest({ address, manage }: { address: string; manage: boolean }) {
  const [data, setData] = useState<RecurringForest | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function load(access: string) {
    const response = await fetch('/api/recurring-tree', { headers: { Authorization: `Bearer ${access}` }, cache: 'no-store' });
    if (!response.ok) throw new Error('Unable to load plans. Verify your wallet again.');
    setData(await response.json());
  }
  async function verify() {
    setBusy(true);
    setError('');
    try {
      const access = await authenticateFreighter(address);
      setToken(access);
      await load(access);
    } catch (err) {
      setToken(null);
      setData(null);
      setError(err instanceof Error ? err.message : 'Wallet verification failed');
    } finally {
      setBusy(false);
    }
  }
  async function change(id: string, action: PlanAction) {
    if (!token || busy) return;
    if (action === 'cancel' && !window.confirm('Cancel future recurring payments? Already funded trees remain in your forest.')) return;
    if (action === 'pause' && !window.confirm('Pause future billing until you resume? Skipped periods do not fund a tree.')) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/recurring-tree', {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action }),
      });
      if (!response.ok) throw new Error('Billing change failed. Verify again to refresh the current status.');
      await load(token);
    } catch (err) {
      setToken(null);
      setData(null);
      setError(err instanceof Error ? err.message : 'Billing change failed');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <button type="button" className="rounded-lg border px-4 py-2" disabled={busy} onClick={() => void verify()}>
        {busy ? 'Working…' : data ? 'Verify and refresh' : 'Verify wallet to view subscriptions'}
      </button>
      {error && <p role="alert">{error}</p>}
      {data && (manage ? (
        <ul className="space-y-3">
          {data.plans.length === 0 && <li>No recurring plans yet.</li>}
          {data.plans.map((plan) => (
            <li key={plan.id} className="space-y-2 rounded-lg border p-4">
              <p className="font-semibold">{plan.cadence === 'month' ? 'Monthly' : 'Annual'} sponsorship · {plan.paused ? 'Collection paused' : plan.status}</p>
              {plan.status !== 'canceled' && plan.status !== 'incomplete_expired' && (
                <div className="flex gap-3">
                  {(plan.status === 'active' || plan.status === 'trialing') && (
                    <button type="button" className="underline" disabled={busy} onClick={() => void change(plan.id, plan.paused ? 'resume' : 'pause')}>{plan.paused ? 'Resume' : 'Pause'}</button>
                  )}
                  <button type="button" className="underline" disabled={busy} onClick={() => void change(plan.id, 'cancel')}>Cancel subscription</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div>
          <p className="font-semibold">{data.trees.length} trees funded by recurring payments</p>
          {data.trees.length === 0 && <p>No paid sponsorship cycles yet.</p>}
          <ul className="mt-3 space-y-2">
            {data.trees.map((tree) => (
              <li key={tree.id} className="rounded-lg border p-3">
                <p>{tree.cadence === 'month' ? 'Monthly' : 'Annual'} sponsorship · {new Date(tree.paid_at).toLocaleDateString()}</p>
                {tree.tree_ref ? <Link className="underline" href={`/trees/${encodeURIComponent(tree.tree_ref)}`}>{tree.tree_ref}</Link> : <p>Funded — awaiting tree allocation</p>}
              </li>
            ))}
          </ul>
          <Link className="mt-3 inline-block underline" href="/sponsor/settings">Manage recurring plans</Link>
        </div>
      ))}
    </div>
  );
}

export function RecurringTreeForest({ manage = false }: { manage?: boolean }) {
  const { wallet, connect } = useWalletContext();
  return (
    <section className="space-y-3 rounded-2xl border bg-card p-5">
      <h2 className="text-xl font-bold">{manage ? 'Manage recurring tree plans' : 'Trees from subscriptions'}</h2>
      {wallet?.isConnected && wallet.type === 'freighter' ? (
        <WalletForest key={wallet.publicKey} address={wallet.publicKey} manage={manage} />
      ) : (
        <button type="button" className="underline" onClick={() => void connect('freighter').catch(() => undefined)}>Connect Freighter wallet</button>
      )}
    </section>
  );
}
