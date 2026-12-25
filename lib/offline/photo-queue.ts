/**
 * Durable offline photo queue (issue #1918).
 *
 * Planting photos that fail to upload (or that are captured while the device
 * has no signal) are stored in IndexedDB and retried automatically once the
 * device regains connectivity. IndexedDB is used instead of localStorage
 * because photos are binary blobs and can exceed the ~5 MB localStorage cap.
 *
 * The queue is backend-agnostic so it can be unit tested without a browser:
 *  - `IndexedDbPhotoQueueBackend` — browser persistence (production)
 *  - `InMemoryPhotoQueueBackend`  — tests / non-browser environments
 */

export type QueuedPhotoStatus = 'pending' | 'uploading' | 'failed';

export interface QueuedPhoto {
  id: string;
  /** Original file name, used when rebuilding the File for upload. */
  name: string;
  /** MIME type of the captured photo. */
  type: string;
  /** Size in bytes, kept separately so the UI can show totals. */
  size: number;
  /** The photo itself. Blobs are stored natively by IndexedDB. */
  blob: Blob;
  createdAt: number;
  status: QueuedPhotoStatus;
  retryCount: number;
  lastError?: string;
  lastAttemptAt?: number;
  /** Optional contextual fields forwarded with the upload (wallet, treeId…). */
  metadata?: Record<string, string>;
}

export interface PhotoQueueBackend {
  getAll(): Promise<QueuedPhoto[]>;
  put(item: QueuedPhoto): Promise<void>;
  delete(id: string): Promise<void>;
  clear(): Promise<void>;
}

export interface PhotoUploadResult {
  cid: string;
  hash?: string;
}

export type PhotoUploader = (file: File, item: QueuedPhoto) => Promise<PhotoUploadResult>;

export interface FlushResult {
  uploaded: QueuedPhoto[];
  failed: QueuedPhoto[];
  /** Items that were not attempted (still uploading, or waiting for backoff). */
  skipped: QueuedPhoto[];
}

/** Give up after this many failed attempts so a broken item cannot loop forever. */
export const MAX_PHOTO_RETRIES = 5;

/**
 * Exponential backoff between automatic retries: 2s, 4s, 8s, 16s, 32s
 * (capped at 60s). Prevents hammering the API on a flaky connection.
 */
export function retryDelayMs(retryCount: number): number {
  const delay = 2_000 * 2 ** Math.max(0, retryCount);
  return Math.min(60_000, delay);
}

/** In-memory backend used by tests and server-side rendering guards. */
export class InMemoryPhotoQueueBackend implements PhotoQueueBackend {
  private items = new Map<string, QueuedPhoto>();

  getAll(): Promise<QueuedPhoto[]> {
    return Promise.resolve([...this.items.values()].sort((a, b) => a.createdAt - b.createdAt));
  }

  put(item: QueuedPhoto): Promise<void> {
    this.items.set(item.id, item);
    return Promise.resolve();
  }

  delete(id: string): Promise<void> {
    this.items.delete(id);
    return Promise.resolve();
  }

  clear(): Promise<void> {
    this.items.clear();
    return Promise.resolve();
  }
}

const DB_NAME = 'farmcredit-offline-photo-queue';
const DB_VERSION = 1;
const STORE_NAME = 'photos';

/**
 * IndexedDB-backed queue storage. Falls back to an in-memory backend when the
 * browser has no IndexedDB (private mode on very old browsers, SSR, tests).
 */
export class IndexedDbPhotoQueueBackend implements PhotoQueueBackend {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private fallback: InMemoryPhotoQueueBackend | null = null;

  static isSupported(): boolean {
    return typeof indexedDB !== 'undefined';
  }

  private open(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
      });
    }
    return this.dbPromise;
  }

  private async store(mode: IDBTransactionMode): Promise<IDBObjectStore | null> {
    if (!IndexedDbPhotoQueueBackend.isSupported()) {
      this.fallback ??= new InMemoryPhotoQueueBackend();
      return null;
    }
    try {
      const db = await this.open();
      return db.transaction(STORE_NAME, mode).objectStore(STORE_NAME);
    } catch (err) {
      console.warn(
        '[offline-photo-queue] IndexedDB unavailable, using in-memory queue:',
        err instanceof Error ? err.message : String(err)
      );
      this.fallback ??= new InMemoryPhotoQueueBackend();
      return null;
    }
  }

  private withFallback<T>(action: (backend: InMemoryPhotoQueueBackend) => Promise<T>): Promise<T> {
    this.fallback ??= new InMemoryPhotoQueueBackend();
    return action(this.fallback);
  }

  async getAll(): Promise<QueuedPhoto[]> {
    const store = await this.store('readonly');
    if (!store) return this.withFallback((backend) => backend.getAll());

    return new Promise<QueuedPhoto[]>((resolve, reject) => {
      const request = store.getAll();
      request.onsuccess = () => {
        const items = (request.result as QueuedPhoto[]).sort((a, b) => a.createdAt - b.createdAt);
        resolve(items);
      };
      request.onerror = () => reject(request.error ?? new Error('Failed to read photo queue'));
    });
  }

  async put(item: QueuedPhoto): Promise<void> {
    const store = await this.store('readwrite');
    if (!store) return this.withFallback((backend) => backend.put(item));

    return new Promise<void>((resolve, reject) => {
      const request = store.put(item);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error ?? new Error('Failed to save photo to queue'));
    });
  }

  async delete(id: string): Promise<void> {
    const store = await this.store('readwrite');
    if (!store) return this.withFallback((backend) => backend.delete(id));

    return new Promise<void>((resolve, reject) => {
      const request = store.delete(id);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error ?? new Error('Failed to delete queued photo'));
    });
  }

  async clear(): Promise<void> {
    const store = await this.store('readwrite');
    if (!store) return this.withFallback((backend) => backend.clear());

    return new Promise<void>((resolve, reject) => {
      const request = store.clear();
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error ?? new Error('Failed to clear photo queue'));
    });
  }
}

/**
 * Queue operations shared by the UI hook and the background retry loop.
 * Every mutation persists through the backend before it is reported back.
 */
export class OfflinePhotoQueue {
  constructor(
    private readonly backend: PhotoQueueBackend = new IndexedDbPhotoQueueBackend(),
    private readonly now: () => number = () => Date.now()
  ) {}

  list(): Promise<QueuedPhoto[]> {
    return this.backend.getAll();
  }

  async pending(): Promise<QueuedPhoto[]> {
    const items = await this.backend.getAll();
    return items.filter((item) => item.status !== 'uploading');
  }

  async enqueue(file: File, metadata?: Record<string, string>): Promise<QueuedPhoto> {
    const item: QueuedPhoto = {
      id: crypto.randomUUID(),
      name: file.name,
      type: file.type,
      size: file.size,
      blob: file,
      createdAt: this.now(),
      status: 'pending',
      retryCount: 0,
      metadata,
    };

    await this.backend.put(item);
    return item;
  }

  async remove(id: string): Promise<void> {
    await this.backend.delete(id);
  }

  async clear(): Promise<void> {
    await this.backend.clear();
  }

  /** Drop items that exhausted their retries. */
  async clearFailed(): Promise<void> {
    const items = await this.backend.getAll();
    await Promise.all(
      items.filter((item) => item.status === 'failed').map((item) => this.backend.delete(item.id))
    );
  }

  async markFailed(id: string, error: string): Promise<QueuedPhoto | null> {
    const item = await this.find(id);
    if (!item) return null;

    const failed: QueuedPhoto = {
      ...item,
      status: 'failed',
      retryCount: item.retryCount + 1,
      lastError: error,
      lastAttemptAt: this.now(),
    };

    await this.backend.put(failed);
    return failed;
  }

  /** Reset an item so a manual "Retry" can attempt it immediately. */
  async resetForRetry(id: string): Promise<QueuedPhoto | null> {
    const item = await this.find(id);
    if (!item) return null;

    const reset: QueuedPhoto = {
      ...item,
      status: 'pending',
      lastError: undefined,
      lastAttemptAt: undefined,
    };

    await this.backend.put(reset);
    return reset;
  }

  /**
   * Upload every queue item that is due. Items are processed oldest first so
   * photos reach the verification pipeline in the order they were captured.
   * One failure never stops the rest of the queue.
   *
   * @param upload Uploads a single file and resolves with its CID.
   * @param options.ignoreBackoff Retry immediately (manual "Sync now").
   */
  async flush(
    upload: PhotoUploader,
    options: { maxRetries?: number; ignoreBackoff?: boolean } = {}
  ): Promise<FlushResult> {
    const maxRetries = options.maxRetries ?? MAX_PHOTO_RETRIES;
    const items = await this.backend.getAll();
    const result: FlushResult = { uploaded: [], failed: [], skipped: [] };

    for (const item of items) {
      if (item.status === 'uploading') {
        result.skipped.push(item);
        continue;
      }

      if (item.status === 'failed' && item.retryCount >= maxRetries) {
        result.skipped.push(item);
        continue;
      }

      if (
        item.status === 'failed' &&
        !options.ignoreBackoff &&
        item.lastAttemptAt !== undefined &&
        this.now() - item.lastAttemptAt < retryDelayMs(item.retryCount)
      ) {
        result.skipped.push(item);
        continue;
      }

      const uploading: QueuedPhoto = { ...item, status: 'uploading' };
      await this.backend.put(uploading);

      try {
        const file = new File([item.blob], item.name, { type: item.type });
        const uploaded = await upload(file, item);
        await this.backend.delete(item.id);
        result.uploaded.push({ ...item, status: 'pending' });
        console.info(
          `[offline-photo-queue] Uploaded queued photo ${item.name} (${uploaded.cid.slice(0, 12)}…)`
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown upload error';
        const failed = await this.markFailed(item.id, message);
        if (failed) result.failed.push(failed);
        console.warn(
          `[offline-photo-queue] Upload failed for ${item.name} ` +
            `(attempt ${(item.retryCount + 1).toString()}/${maxRetries.toString()}): ${message}`
        );
      }
    }

    return result;
  }

  private async find(id: string): Promise<QueuedPhoto | null> {
    const items = await this.backend.getAll();
    return items.find((item) => item.id === id) ?? null;
  }
}
