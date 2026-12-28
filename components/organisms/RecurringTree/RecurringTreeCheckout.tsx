'use client';

import { useRef, useState } from 'react';
import { useWalletContext } from '@/contexts/WalletContext';
import { authenticateFreighter } from '@/lib/auth/authenticateFreighter';
import type { Cadence } from '@/lib/recurring-tree/types';

export function RecurringTreeCheckout({ cadence }: { cadence: Cadence }) {
  const { wallet, connect } = useWalletContext();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const attempt = useRef<{ wallet: string; cadence: Cadence; id: string } | null>(null);

  async function checkout() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (!wallet?.isConnected || wallet.type !== 'freighter') {
        await connect('freighter');
        return;
      }
      if (!attempt.current || attempt.current.wallet !== wallet.publicKey || attempt.current.cadence !== cadence) {
        attempt.current = { wallet: wallet.publicKey, cadence, id: crypto.randomUUID() };
      }
      const token = await authenticateFreighter(wallet.publicKey);
      const response = await fetch('/api/recurring-tree', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ cadence, requestId: attempt.current.id }),
      });
      const data = await response.json();
      if (!response.ok || typeof data.url !== 'string') throw new Error(data.error || 'Checkout failed');
      window.location.assign(data.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start checkout');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-3 rounded-xl border p-5">
      <h2 className="font-bold">{cadence === 'month' ? 'Monthly' : 'Annual'} tree sponsorship</h2>
      <p>Fund one new tree every {cadence === 'month' ? 'month' : 'year'}. Review the USD price and recurring payment terms in Stripe before confirming.</p>
      <p className="text-sm text-muted-foreground">Card payments only. This plan funds one tree per paid cycle; planting location and species are assigned by the planting team. Manage or cancel in account settings.</p>
      <button type="button" className="rounded-lg bg-stellar-green px-4 py-2 font-semibold text-white" disabled={busy} onClick={() => void checkout()}>
        {busy ? 'Preparing…' : wallet?.isConnected && wallet.type === 'freighter' ? 'Continue to Stripe' : 'Connect Freighter wallet'}
      </button>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
