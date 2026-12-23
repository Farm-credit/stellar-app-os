'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useWalletContext } from '@/contexts/WalletContext';
import { authenticateFreighter } from '@/lib/auth/authenticateFreighter';
import {
  enqueuePhoto,
  listQueuedPhotos,
  removeQueuedPhoto,
  type FieldPhoto,
} from '@/lib/field-photos/queue';
import {
  photoDetailError,
  photoDimensionsError,
  photoFileError,
} from '@/lib/field-photos/validation';

function locate(): Promise<{ latitude: number | null; longitude: number | null }> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({ latitude: null, longitude: null });
    navigator.geolocation.getCurrentPosition(
      ({ coords }) =>
        resolve({
          latitude: Math.round(coords.latitude * 100) / 100,
          longitude: Math.round(coords.longitude * 100) / 100,
        }),
      () => resolve({ latitude: null, longitude: null }),
      { timeout: 8000, maximumAge: 0 }
    );
  });
}

function FieldCapture({ wallet }: { wallet: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [queue, setQueue] = useState<FieldPhoto[]>([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);
  const [tree, setTree] = useState('');
  const [tag, setTag] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const syncing = useRef(false);

  const refresh = useCallback(async () => setQueue(await listQueuedPhotos(wallet)), [wallet]);
  const sync = useCallback(
    async (access: string | null) => {
      if (!access || !navigator.onLine || syncing.current) return;
      syncing.current = true;
      setSyncingNow(true);
      try {
        for (const item of await listQueuedPhotos(wallet)) {
          const body = new FormData();
          body.append('id', item.id);
          body.append('tree', item.tree);
          body.append('tag', item.tag);
          body.append('photo', item.photo);
          if (item.latitude !== null && item.longitude !== null) {
            body.append('latitude', String(item.latitude));
            body.append('longitude', String(item.longitude));
          }
          setStatus(`Synchronizing ${item.tree}...`);
          const result = await fetch('/api/field-team/photos', {
            method: 'POST',
            headers: { Authorization: `Bearer ${access}` },
            body,
          });
          if (!result.ok) {
            const detail = await result.json().catch(() => ({}));
            setStatus(`${item.tree}: ${detail.error ?? 'Sync failed'}. Submission remains queued.`);
            if (result.status === 401) {
              setToken(null);
              break;
            }
            if (result.status >= 500) break;
            continue;
          }
          await removeQueuedPhoto(item.id);
          setStatus(`${item.tree}: synchronized successfully.`);
        }
      } catch {
        setStatus('Synchronization interrupted. Your queue is retained.');
      } finally {
        syncing.current = false;
        setSyncingNow(false);
        await refresh().catch(() => setStatus('Unable to read the local queue.'));
      }
    },
    [wallet, refresh]
  );

  useEffect(() => {
    void refresh().catch(() => setStatus('Unable to open local photo storage.'));
    const online = () => void sync(token);
    window.addEventListener('online', online);
    online();
    return () => window.removeEventListener('online', online);
  }, [refresh, sync, token]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!photo || !tree.trim() || !tag.trim()) return;
    setBusy(true);
    try {
      const fileError = photoFileError(photo);
      if (fileError) throw new Error(fileError);
      const bitmap = await createImageBitmap(photo);
      const dimensionsError = photoDimensionsError(bitmap.width, bitmap.height);
      try {
        if (dimensionsError) throw new Error(dimensionsError);
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 64;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Unable to verify photo quality on this device.');
        context.drawImage(bitmap, 0, 0, 64, 64);
        const detailError = photoDetailError(context.getImageData(0, 0, 64, 64).data);
        if (detailError) throw new Error(detailError);
      } finally {
        bitmap.close();
      }
      setStatus('Capturing device location...');
      const coords = await locate();
      await enqueuePhoto({
        id: crypto.randomUUID(),
        wallet,
        tree: tree.trim(),
        tag: tag.trim(),
        photo,
        ...coords,
      });
      setStatus(
        coords.latitude === null
          ? 'Saved to queue without GPS. Location was unavailable or permission was denied.'
          : 'Saved to the offline queue.'
      );
      setPhoto(null);
      setTree('');
      setTag('');
      await refresh();
      await sync(token);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Unable to queue photo.');
    } finally {
      setBusy(false);
    }
  }

  async function authorize() {
    try {
      const access = await authenticateFreighter(wallet);
      setToken(access);
    } catch {
      setStatus('Wallet verification failed. Please try again when connected.');
    }
  }

  return (
    <section className="space-y-5">
      <button type="button" className="rounded-lg border p-3" onClick={() => void authorize()}>
        {token ? 'Verify wallet again' : 'Verify wallet for synchronization'}
      </button>
      <form onSubmit={submit} className="space-y-4 rounded-xl border p-4">
        <label className="block">
          Tree identification
          <input
            className="mt-1 block w-full rounded border bg-background p-3"
            required
            maxLength={100}
            value={tree}
            onChange={(event) => setTree(event.target.value)}
          />
        </label>
        <label className="block">
          Observation tag
          <input
            className="mt-1 block w-full rounded border bg-background p-3"
            required
            maxLength={100}
            value={tag}
            onChange={(event) => setTag(event.target.value)}
          />
        </label>
        <label className="block">
          Tree photograph
          <input
            key={photo ? 'selected' : 'empty'}
            className="mt-1 block max-w-full"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            required={!photo}
            onChange={(event) => setPhoto(event.target.files?.[0] ?? null)}
          />
        </label>
        {photo && <p className="text-sm">Selected: {photo.name}</p>}
        <p className="text-sm text-muted-foreground">
          Capture a clear, detailed photograph of at least 640 × 640 pixels. Device location is
          requested automatically.
        </p>
        <button
          className="w-full rounded-lg bg-stellar-green p-3 font-semibold text-white disabled:opacity-50"
          disabled={busy || !photo}
        >
          {busy ? 'Saving...' : 'Save photo'}
        </button>
      </form>
      <p role="status">{status}</p>
      <h2 className="text-xl font-bold">Pending photos ({queue.length})</h2>
      <button className="rounded-lg border p-3" disabled={!token} onClick={() => void sync(token)}>
        Sync now
      </button>
      <ul className="space-y-2">
        {queue.map((item) => (
          <li key={item.id} className="flex flex-wrap justify-between gap-2 rounded border p-3">
            <span>
              {item.tree} · {item.tag}
            </span>
            <button
              className="underline"
              onClick={() => void removeQueuedPhoto(item.id).then(refresh)}
              disabled={syncingNow}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function FieldPhotosPage() {
  const { wallet, connect } = useWalletContext();
  return (
    <main className="mx-auto max-w-xl space-y-5 px-4 py-8">
      <h1 className="text-3xl font-bold">Field tree photos</h1>
      <p className="text-muted-foreground">
        Capture photos and synchronize observations when connectivity returns.
      </p>
      {wallet?.isConnected && wallet.type === 'freighter' ? (
        <FieldCapture key={wallet.publicKey} wallet={wallet.publicKey} />
      ) : (
        <button className="rounded border p-3" onClick={() => void connect('freighter')}>
          Connect field-team wallet
        </button>
      )}
    </main>
  );
}
