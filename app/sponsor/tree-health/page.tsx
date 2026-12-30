'use client';

import { useCallback, useEffect, useState } from 'react';
import { useWalletContext } from '@/contexts/WalletContext';
import { authenticateFreighter } from '@/lib/auth/authenticateFreighter';

interface FieldObservation {
  id: string;
  tree: string;
  tag: string;
  capturedAt: string;
  url: string;
}

function SponsorPhotos({ wallet }: { wallet: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [photos, setPhotos] = useState<FieldObservation[]>([]);
  const [error, setError] = useState('');
  const load = useCallback(async (access: string) => {
    try {
      const response = await fetch('/api/field-team/photos', {
        headers: { Authorization: `Bearer ${access}` },
        cache: 'no-store',
      });
      if (!response.ok) throw new Error('Unable to load observations. Verify your wallet again.');
      const data = (await response.json()) as { photos: FieldObservation[] };
      setPhotos(data.photos);
      setError('');
    } catch (err) {
      setPhotos([]);
      setError(err instanceof Error ? err.message : 'Unable to load observations');
    }
  }, []);
  useEffect(() => {
    if (!token) return;
    void load(token);
    const timer = window.setInterval(() => void load(token), 15000);
    return () => window.clearInterval(timer);
  }, [token, load]);
  async function authorize() {
    try {
      setToken(await authenticateFreighter(wallet));
    } catch {
      setError('Wallet verification failed.');
    }
  }
  return (
    <section className="space-y-4">
      <button className="rounded border p-3" onClick={() => void authorize()}>
        Verify wallet to view field observations
      </button>
      {error && <p role="alert">{error}</p>}
      {token && !error && photos.length === 0 && <p>No field observations available.</p>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {photos.map((photo) => (
          <article className="rounded-xl border p-4" key={photo.id}>
            {/* Signed, short-lived URL from the authorized endpoint. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className="aspect-video w-full rounded object-cover"
              src={photo.url}
              alt={`Field photo of ${photo.tree}`}
              referrerPolicy="no-referrer"
            />
            <h2 className="mt-3 font-semibold">{photo.tree}</h2>
            <p>{photo.tag}</p>
            <time>{new Date(photo.capturedAt).toLocaleString()}</time>
          </article>
        ))}
      </div>
    </section>
  );
}

export default function SponsorTreeHealthPage() {
  const { wallet, connect } = useWalletContext();
  return (
    <main className="mx-auto max-w-5xl space-y-5 p-6">
      <h1 className="text-3xl font-bold">Tree health · Field observations</h1>
      {wallet?.isConnected && wallet.type === 'freighter' ? (
        <SponsorPhotos key={wallet.publicKey} wallet={wallet.publicKey} />
      ) : (
        <button className="rounded border p-3" onClick={() => void connect('freighter')}>
          Connect sponsor wallet
        </button>
      )}
    </main>
  );
}
