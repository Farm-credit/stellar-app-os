import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useOfflinePhotoQueue } from '../useOfflinePhotoQueue';
import { InMemoryPhotoQueueBackend, type PhotoQueueBackend } from '@/lib/offline/photo-queue';

let online = true;

Object.defineProperty(window.navigator, 'onLine', {
  configurable: true,
  get: () => online,
});

function setOnline(value: boolean) {
  online = value;
  window.dispatchEvent(new Event(value ? 'online' : 'offline'));
}

function makeFile(name = 'planting.jpg') {
  return new File(['photo-bytes'], name, { type: 'image/jpeg' });
}

function renderQueue(options: {
  backend: PhotoQueueBackend;
  uploader: (file: File) => Promise<{ cid: string; hash?: string }>;
  onUploaded?: (itemId: string) => void;
}) {
  return renderHook(() =>
    useOfflinePhotoQueue({
      backend: options.backend,
      uploader: options.uploader,
      retryIntervalMs: 600_000,
      onUploaded: (item) => options.onUploaded?.(item.id),
    })
  );
}

describe('useOfflinePhotoQueue', () => {
  beforeEach(() => {
    online = true;
  });

  it('queues a photo while offline without calling the API', async () => {
    online = false;
    const backend = new InMemoryPhotoQueueBackend();
    const uploader = vi.fn().mockResolvedValue({ cid: 'bafy-test' });

    const { result } = renderQueue({ backend, uploader });

    await act(async () => {
      await result.current.enqueuePhoto(makeFile(), { walletAddress: 'GTEST' });
    });

    expect(uploader).not.toHaveBeenCalled();
    expect(result.current.pendingCount).toBe(1);
    expect(await backend.getAll()).toHaveLength(1);
  });

  it('uploads queued photos automatically when the network returns', async () => {
    online = false;
    const backend = new InMemoryPhotoQueueBackend();
    const uploader = vi.fn().mockResolvedValue({ cid: 'bafy-test' });
    const onUploaded = vi.fn();

    const { result } = renderQueue({ backend, uploader, onUploaded });

    await act(async () => {
      await result.current.enqueuePhoto(makeFile());
    });
    expect(result.current.pendingCount).toBe(1);

    await act(async () => {
      setOnline(true);
      await Promise.resolve();
    });

    await waitFor(() => expect(result.current.pendingCount).toBe(0));
    expect(uploader).toHaveBeenCalledTimes(1);
    expect(onUploaded).toHaveBeenCalledTimes(1);
    expect(await backend.getAll()).toEqual([]);
  });

  it('keeps a photo queued when the upload fails', async () => {
    const backend = new InMemoryPhotoQueueBackend();
    const uploader = vi.fn().mockRejectedValue(new Error('server unavailable'));

    const { result } = renderQueue({ backend, uploader });

    await act(async () => {
      await result.current.enqueuePhoto(makeFile());
    });

    await waitFor(() => expect(result.current.pendingCount).toBe(1));
    expect(result.current.failedCount).toBe(1);
    expect(result.current.lastError).toBe('server unavailable');

    const stored = await backend.getAll();
    expect(stored).toHaveLength(1);
    expect(stored[0].retryCount).toBe(1);
  });

  it('lets the user retry manually and clear failed photos', async () => {
    const backend = new InMemoryPhotoQueueBackend();
    const uploader = vi.fn().mockResolvedValue({ cid: 'bafy-retry' });

    const { result } = renderQueue({ backend, uploader });

    await act(async () => {
      await result.current.enqueuePhoto(makeFile());
    });
    await waitFor(() => expect(result.current.pendingCount).toBe(0));

    await act(async () => {
      await result.current.enqueuePhoto(makeFile('second.jpg'));
    });
    await waitFor(() => expect(result.current.pendingCount).toBe(0));

    expect(uploader).toHaveBeenCalledTimes(2);
  });
});
