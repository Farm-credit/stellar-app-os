'use client';

import { useState } from 'react';
import { useWalletContext } from '@/contexts/WalletContext';
import { generateIdempotencyKey } from '@/lib/constants/donation';
import { processDonationPayment } from '@/lib/stellar/donation';
import type { NetworkType } from '@/lib/types/wallet';

export function PartnerFunding({ slug, networks }: { slug: string; networks: NetworkType[] }) {
  const { wallet, connect } = useWalletContext();
  const [count, setCount] = useState(2);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function fund() {
    if (!wallet?.isConnected || !networks.includes(wallet.network)) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await processDonationPayment(
        1,
        wallet,
        generateIdempotencyKey(),
        undefined,
        count,
        'USDC',
        undefined,
        slug
      );
      setMessage(`Sponsorship payment submitted. Transaction: ${result.transactionHash}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to submit sponsorship.');
    } finally {
      setBusy(false);
    }
  }
  if (!networks.length)
    return (
      <p>
        Partner-specific funding is unavailable until a verified payment destination is configured.
      </p>
    );
  return (
    <div className="space-y-3">
      <p>1 USDC per tree. 70% funds the selected partner and 30% supports the replanting buffer.</p>
      {!wallet?.isConnected ? (
        <button
          className="rounded border p-3"
          onClick={() => void connect('freighter', networks[0])}
        >
          Connect Freighter wallet
        </button>
      ) : !networks.includes(wallet.network) ? (
        <p>Partner funding is unavailable on your connected network.</p>
      ) : (
        <>
          <label>
            Number of trees{' '}
            <input
              className="rounded border bg-background p-2"
              type="number"
              min={2}
              max={50}
              value={count}
              onChange={(e) => setCount(Number(e.target.value))}
            />
          </label>
          <button
            className="ml-2 rounded bg-stellar-green p-3 text-white"
            disabled={busy || !Number.isInteger(count) || count < 2 || count > 50}
            onClick={() => void fund()}
          >
            {busy ? 'Submitting...' : `Fund ${count} trees`}
          </button>
        </>
      )}
      {message && (
        <p role="status" className="break-all">
          {message}
        </p>
      )}
    </div>
  );
}
