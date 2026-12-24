'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAnnouncer } from '@/components/ui/live-region';
import {
  IndexedDbPhotoQueueBackend,
  MAX_PHOTO_RETRIES,
  OfflinePhotoQueue,
  type PhotoQueueBackend,
  type PhotoUploadResult,
  type QueuedPhoto,
} from '@/lib/offline/photo-queue';

export interface UseOfflinePhotoQueueOptions {
  /** Storage backend — defaults to IndexedDB, tests inject an in-memory one. */
  backend?: PhotoQueueBackend;
  /** Performs the actual upload for one queued photo. */
  uploader?: (file: File, item: QueuedPhoto) => Promise<PhotoUploadResult>;
  /** Called after a queued photo uploads successfully (e.g. to store the CID). */
  onUploaded?: (item: QueuedPhoto, result: PhotoUploadResult) => void;
  /** How often to check whether failed uploads are due for a retry. */
  retryIntervalMs?: number;
  maxRetries?: number;
}

export interface UseOfflinePhotoQueueReturn {
  items: QueuedPhoto[];
  /** Photos still waiting for a successful upload. */
  pendingCount: number;
  failedCount: number;
  isOnline: boolean;
  isSyncing: boolean;
  lastError: string | null;
  /** Queue a photo now; it uploads immediately if the device is online. */
  enqueuePhoto: (file: File, metadata?: Record<string, string>) => Promise<QueuedPhoto>;
  removePhoto: (id: string) => Promise<void>;
  clearFailedPhotos: () => Promise<void>;
  /** Retry waiting photos immediately, ignoring the backoff delay. */
  syncNow: () => Promise<void>;
}

async function defaultUploader(file: File, item: QueuedPhoto): Promise<PhotoUploadResult> {
  const formData = new FormData();
  formData.append('photo', file);
  for (const [key, value] of Object.entries(item.metadata ?? {})) {
    if (value) formData.append(key, value);
  }

  const res = await fetch('/api/planters/upload-photo', {
    method: 'POST',
    body: formData,
  });

  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? 'Photo upload failed. Please try again.');
  }

  return (await res.json()) as PhotoUploadResult;
}

/**
 * React binding for the durable offline photo queue (#1918).
 *
 * Responsibilities:
 *  - persist photos to IndexedDB when the device is offline,
 *  - retry automatically when `window` fires `online`,
 *  - retry failed uploads with exponential backoff while online,
 *  - announce every state change through a screen-reader live region.
 */
export function useOfflinePhotoQueue(
  options: UseOfflinePhotoQueueOptions = {}
): UseOfflinePhotoQueueReturn {
  const {
    backend,
    uploader,
    onUploaded,
    retryIntervalMs = 15_000,
    maxRetries = MAX_PHOTO_RETRIES,
  } = options;

  const queue = useMemo(
    () => new OfflinePhotoQueue(backend ?? new IndexedDbPhotoQueueBackend()),
    [backend]
  );
  const announce = useAnnouncer('offline-photo-queue-status', false);

  const [items, setItems] = useState<QueuedPhoto[]>([]);
  const [isOnline, setIsOnline] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);

  const syncInFlight = useRef(false);
  const mounted = useRef(true);
  const uploaderRef = useRef(uploader ?? defaultUploader);
  const onUploadedRef = useRef(onUploaded);

  useEffect(() => {
    uploaderRef.current = uploader ?? defaultUploader;
    onUploadedRef.current = onUploaded;
  }, [uploader, onUploaded]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const next = await queue.list();
      if (mounted.current) setItems(next);
    } catch (err) {
      console.warn(
        '[offline-photo-queue] Could not read the photo queue:',
        err instanceof Error ? err.message : String(err)
      );
    }
  }, [queue]);

  /** Upload every due photo. Safe to call repeatedly — concurrent calls are ignored. */
  const syncNow = useCallback(async () => {
    if (syncInFlight.current) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    syncInFlight.current = true;
    setIsSyncing(true);
    setLastError(null);

    try {
      const result = await queue.flush(
        async (file, item) => {
          const uploadResult = await uploaderRef.current(file, item);
          onUploadedRef.current?.(item, uploadResult);
          return uploadResult;
        },
        { maxRetries, ignoreBackoff: true }
      );

      if (result.uploaded.length > 0) {
        announce(
          `${result.uploaded.length.toString()} queued photo${
            result.uploaded.length === 1 ? '' : 's'
          } uploaded successfully.`
        );
      }

      if (result.failed.length > 0) {
        const message = result.failed[0].lastError ?? 'Photo upload failed. Will retry shortly.';
        setLastError(message);
        announce(
          `Photo upload failed. ${message} The photo stays queued and will retry automatically.`
        );
      }

      if (result.uploaded.length > 0 || result.failed.length > 0) {
        await refresh();
      }
    } finally {
      syncInFlight.current = false;
      if (mounted.current) setIsSyncing(false);
    }
  }, [announce, maxRetries, queue, refresh]);

  // Restore the queue and watch connectivity.
  useEffect(() => {
    if (typeof window === 'undefined') return;

    setIsOnline(navigator.onLine);
    void refresh();

    const handleOnline = () => {
      setIsOnline(true);
      console.warn('[offline-photo-queue] Connection restored — retrying queued photos.');
      announce('Connection restored. Uploading saved photos.');
      void syncNow();
    };

    const handleOffline = () => {
      setIsOnline(false);
      announce('You are offline. New photos are saved on this device until the signal returns.');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [announce, refresh, syncNow]);

  // Periodic retry for uploads that failed while online (backoff is enforced
  // inside the queue, so this tick only picks up items that are due).
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const timer = window.setInterval(() => {
      if (navigator.onLine) void syncNow();
    }, retryIntervalMs);

    return () => window.clearInterval(timer);
  }, [retryIntervalMs, syncNow]);

  const enqueuePhoto = useCallback(
    async (file: File, metadata?: Record<string, string>) => {
      const item = await queue.enqueue(file, metadata);
      await refresh();

      console.warn(
        `[offline-photo-queue] Queued ${file.name} (${file.size.toString()} bytes); ` +
          'it will upload automatically when the connection returns.'
      );
      announce(
        'Photo saved on this device. It will upload automatically when you are back online.'
      );

      // If we are actually online (e.g. a single request failed), try at once.
      if (typeof navigator !== 'undefined' && navigator.onLine) void syncNow();

      return item;
    },
    [announce, queue, refresh, syncNow]
  );

  const removePhoto = useCallback(
    async (id: string) => {
      await queue.remove(id);
      await refresh();
    },
    [queue, refresh]
  );

  const clearFailedPhotos = useCallback(async () => {
    await queue.clearFailed();
    setLastError(null);
    await refresh();
  }, [queue, refresh]);

  const { pendingCount, failedCount } = useMemo(() => {
    let pending = 0;
    let failed = 0;
    for (const item of items) {
      if (item.status === 'failed') failed += 1;
      if (item.status !== 'uploading' && item.retryCount < maxRetries) pending += 1;
    }
    return { pendingCount: pending, failedCount: failed };
  }, [items, maxRetries]);

  return {
    items,
    pendingCount,
    failedCount,
    isOnline,
    isSyncing,
    lastError,
    enqueuePhoto,
    removePhoto,
    clearFailedPhotos,
    syncNow,
  };
}
