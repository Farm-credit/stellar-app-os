/**
 * IndexedDB Offline Transaction Queueing for Signed Stellar XDRs — Issue #2020.
 *
 * Planters and field inspectors in 2G/offline zones can sign Stellar/Soroban
 * transactions locally, queue the signed XDRs in IndexedDB, and have them
 * auto-broadcast to Horizon once connectivity resumes.
 *
 * The queue is backed by a pluggable {@link TransactionQueueBackend} so the
 * queue logic can be unit tested against an in-memory backend while the
 * browser uses the {@link IndexedDBBackend}.
 */
import type { NetworkType } from '@/lib/types/wallet';
import { networkConfig } from '@/lib/config/network';

export type QueuedTransactionStatus =
  | 'pending' // queued, not yet broadcast
  | 'broadcasting' // currently being submitted to Horizon
  | 'failed' // broadcast failed (retryable)
  | 'needs_resign' // sequence number expired / tx_bad_seq — re-sign required
  | 'broadcast'; // successfully broadcast

export interface QueuedTransaction {
  id: string;
  signedXdr: string;
  networkPassphrase: string;
  network?: NetworkType;
  sourcePublicKey: string;
  description?: string;
  status: QueuedTransactionStatus;
  createdAt: number;
  updatedAt: number;
  error?: string;
  retryCount: number;
  lastBroadcastHash?: string;
}

/**
 * Pluggable storage backend. Production uses IndexedDB; tests use an in-memory
 * implementation so the queue logic can be exercised without a DOM/IndexedDB.
 */
export interface TransactionQueueBackend {
  enqueue(tx: QueuedTransaction): Promise<void>;
  get(id: string): Promise<QueuedTransaction | undefined>;
  list(): Promise<QueuedTransaction[]>;
  update(id: string, patch: Partial<QueuedTransaction>): Promise<QueuedTransaction | undefined>;
  remove(id: string): Promise<boolean>;
  clear(): Promise<void>;
}

/** In-memory backend for unit tests. */
export class InMemoryTransactionBackend implements TransactionQueueBackend {
  private store = new Map<string, QueuedTransaction>();

  async enqueue(tx: QueuedTransaction): Promise<void> {
    this.store.set(tx.id, tx);
  }

  async get(id: string): Promise<QueuedTransaction | undefined> {
    return this.store.get(id);
  }

  async list(): Promise<QueuedTransaction[]> {
    return Array.from(this.store.values()).sort((a, b) => a.createdAt - b.createdAt);
  }

  async update(
    id: string,
    patch: Partial<QueuedTransaction>
  ): Promise<QueuedTransaction | undefined> {
    const existing = this.store.get(id);
    if (!existing) return undefined;
    const updated: QueuedTransaction = { ...existing, ...patch, id, updatedAt: Date.now() };
    this.store.set(id, updated);
    return updated;
  }

  async remove(id: string): Promise<boolean> {
    return this.store.delete(id);
  }

  async clear(): Promise<void> {
    this.store.clear();
  }
}

// ─── IndexedDB backend ──────────────────────────────────────────────────────

const DB_NAME = 'stellar-offline-tx';
const DB_VERSION = 1;
const STORE_NAME = 'queued-transactions';

function openIndexedDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available in this environment'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('status', 'status', { unique: false });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** IndexedDB-backed backend for browser use. */
export class IndexedDBTransactionBackend implements TransactionQueueBackend {
  async enqueue(tx: QueuedTransaction): Promise<void> {
    const db = await openIndexedDB();
    return new Promise((resolve, reject) => {
      const txn = db.transaction(STORE_NAME, 'readwrite');
      txn.objectStore(STORE_NAME).put(tx);
      txn.oncomplete = () => resolve();
      txn.onerror = () => reject(txn.error);
    });
  }

  async get(id: string): Promise<QueuedTransaction | undefined> {
    const db = await openIndexedDB();
    return new Promise((resolve, reject) => {
      const txn = db.transaction(STORE_NAME, 'readonly');
      const req = txn.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result as QueuedTransaction | undefined);
      req.onerror = () => reject(req.error);
    });
  }

  async list(): Promise<QueuedTransaction[]> {
    const db = await openIndexedDB();
    return new Promise((resolve, reject) => {
      const txn = db.transaction(STORE_NAME, 'readonly');
      const req = txn.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const all = (req.result as QueuedTransaction[]).sort((a, b) => a.createdAt - b.createdAt);
        resolve(all);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async update(
    id: string,
    patch: Partial<QueuedTransaction>
  ): Promise<QueuedTransaction | undefined> {
    const db = await openIndexedDB();
    return new Promise((resolve, reject) => {
      const txn = db.transaction(STORE_NAME, 'readwrite');
      const store = txn.objectStore(STORE_NAME);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const existing = getReq.result as QueuedTransaction | undefined;
        if (!existing) {
          resolve(undefined);
          return;
        }
        const updated: QueuedTransaction = {
          ...existing,
          ...patch,
          id,
          updatedAt: Date.now(),
        };
        store.put(updated);
        resolve(updated);
      };
      getReq.onerror = () => reject(getReq.error);
    });
  }

  async remove(id: string): Promise<boolean> {
    const db = await openIndexedDB();
    return new Promise((resolve, reject) => {
      const txn = db.transaction(STORE_NAME, 'readwrite');
      const req = txn.objectStore(STORE_NAME).delete(id);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  async clear(): Promise<void> {
    const db = await openIndexedDB();
    return new Promise((resolve, reject) => {
      const txn = db.transaction(STORE_NAME, 'readwrite');
      txn.objectStore(STORE_NAME).clear();
      txn.oncomplete = () => resolve();
      txn.onerror = () => reject(txn.error);
    });
  }
}

// ─── Error classification ───────────────────────────────────────────────────

/**
 * Horizon returns result codes for failed transactions. A `tx_bad_seq` code
 * means the transaction's source sequence number is stale — the XDR must be
 * re-signed against a fresh sequence number before it can be broadcast.
 */
export function isBadSequenceError(error: unknown): boolean {
  if (error instanceof Error) {
    return /tx_bad_seq/i.test(error.message);
  }
  if (typeof error === 'string') {
    return /tx_bad_seq/i.test(error);
  }
  return false;
}

interface HorizonErrorResponse {
  extras?: {
    result_codes?: {
      transaction?: string;
      operations?: string[];
    };
  };
  detail?: string;
  type?: string;
}

/** Extracts a human-readable message from a Horizon error response. */
export function parseHorizonError(data: HorizonErrorResponse): string {
  if (data.extras?.result_codes?.transaction) {
    const txCode = data.extras.result_codes.transaction;
    const ops = data.extras.result_codes.operations ?? [];
    const opErrors = ops.filter((op) => op !== 'op_success');
    return opErrors.length > 0
      ? `Transaction failed: ${txCode} (Operations: ${opErrors.join(', ')})`
      : `Transaction failed: ${txCode}`;
  }
  if (data.detail) return data.detail;
  if (data.type) return data.type;
  return 'Transaction submission failed';
}

// ─── Queue service ──────────────────────────────────────────────────────────

export interface EnqueueOptions {
  signedXdr: string;
  networkPassphrase: string;
  network?: NetworkType;
  sourcePublicKey: string;
  description?: string;
  /** Optional id (mainly for tests); otherwise a uuid-ish id is generated. */
  id?: string;
}

/**
 * Submits a signed XDR to Horizon. Returns the transaction hash on success.
 * Throws an Error whose message includes the Horizon result code (so that
 * {@link isBadSequenceError} can detect `tx_bad_seq`).
 */
export async function broadcastXdrToHorizon(
  signedXdr: string,
  horizonUrl?: string
): Promise<string> {
  const url = horizonUrl ?? networkConfig.horizonUrl;
  const response = await fetch(`${url}/transactions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `tx=${encodeURIComponent(signedXdr)}`,
  });

  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as HorizonErrorResponse;
    throw new Error(parseHorizonError(data));
  }

  const result = (await response.json()) as { hash: string };
  return result.hash;
}

/**
 * Orchestrates the offline transaction queue over a pluggable backend.
 *
 * The queue:
 *  - persists signed XDRs until they are broadcast;
 *  - marks broadcast failures as `failed` (retryable) unless the sequence
 *    number is stale, in which case it marks them `needs_resign` so the UI
 *    can prompt a one-tap re-sign;
 *  - supports manual retry and cancel controls.
 */
export class OfflineTransactionQueue {
  constructor(private readonly backend: TransactionQueueBackend) {}

  /** Adds a signed XDR to the queue with `pending` status. */
  async enqueue(options: EnqueueOptions): Promise<QueuedTransaction> {
    const now = Date.now();
    const tx: QueuedTransaction = {
      id: options.id ?? generateId(),
      signedXdr: options.signedXdr,
      networkPassphrase: options.networkPassphrase,
      network: options.network,
      sourcePublicKey: options.sourcePublicKey,
      description: options.description,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
      retryCount: 0,
    };
    await this.backend.enqueue(tx);
    return tx;
  }

  /** Returns all queued transactions (oldest first). */
  async list(): Promise<QueuedTransaction[]> {
    return this.backend.list();
  }

  /** Returns a single queued transaction by id. */
  async get(id: string): Promise<QueuedTransaction | undefined> {
    return this.backend.get(id);
  }

  /** Removes a transaction from the queue (cancel). */
  async cancel(id: string): Promise<boolean> {
    return this.backend.remove(id);
  }

  /**
   * Broadcasts a single queued transaction to Horizon.
   *
   * - On success the status becomes `broadcast` and the hash is stored.
   * - On `tx_bad_seq` the status becomes `needs_resign` (requires re-sign).
   * - On any other error the status becomes `failed` and retryCount increments.
   */
  async broadcast(id: string): Promise<QueuedTransaction> {
    const tx = await this.backend.get(id);
    if (!tx) throw new Error('Transaction not found in queue');
    if (tx.status === 'broadcast') return tx;
    if (tx.status === 'needs_resign') {
      throw new Error('Transaction requires re-sign before it can be broadcast');
    }

    await this.backend.update(id, { status: 'broadcasting' });

    try {
      const hash = await broadcastXdrToHorizon(tx.signedXdr);
      const updated = await this.backend.update(id, {
        status: 'broadcast',
        lastBroadcastHash: hash,
        error: undefined,
      });
      return updated ?? { ...tx, status: 'broadcast', lastBroadcastHash: hash };
    } catch (error) {
      if (isBadSequenceError(error)) {
        const updated = await this.backend.update(id, {
          status: 'needs_resign',
          error: error instanceof Error ? error.message : String(error),
        });
        return updated ?? { ...tx, status: 'needs_resign' as const };
      }
      const updated = await this.backend.update(id, {
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
        retryCount: tx.retryCount + 1,
      });
      return updated ?? { ...tx, status: 'failed' as const, retryCount: tx.retryCount + 1 };
    }
  }

  /** Re-queues a `failed` transaction for broadcast. */
  async retry(id: string): Promise<QueuedTransaction> {
    const tx = await this.backend.get(id);
    if (!tx) throw new Error('Transaction not found in queue');
    if (tx.status !== 'failed') {
      throw new Error('Only failed transactions can be retried');
    }
    return this.broadcast(id);
  }

  /**
   * Replaces a `needs_resign` transaction with a freshly signed XDR and
   * broadcasts it. Returns the broadcast result.
   */
  async resignAndBroadcast(id: string, signedXdr: string): Promise<QueuedTransaction> {
    const tx = await this.backend.get(id);
    if (!tx) throw new Error('Transaction not found in queue');
    if (tx.status !== 'needs_resign') {
      throw new Error('Only transactions needing re-sign can be re-signed');
    }
    await this.backend.update(id, {
      signedXdr,
      status: 'pending',
      error: undefined,
      retryCount: 0,
    });
    return this.broadcast(id);
  }

  /**
   * Broadcasts every `pending` and `failed` transaction in the queue.
   * Intended to be called when connectivity resumes. Returns the final list.
   */
  async flushPending(): Promise<QueuedTransaction[]> {
    const all = await this.backend.list();
    const targets = all.filter((t) => t.status === 'pending' || t.status === 'failed');
    for (const tx of targets) {
      try {
        await this.broadcast(tx.id);
      } catch {
        // broadcast() already records the failure on the record; keep flushing.
      }
    }
    return this.backend.list();
  }

  /** Clears the queue (primarily for tests). */
  async clear(): Promise<void> {
    await this.backend.clear();
  }
}

function generateId(): string {
  // Use crypto.randomUUID when available; fall back to a timestamp-based id.
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// ─── Default singleton (browser) ────────────────────────────────────────────

let defaultQueue: OfflineTransactionQueue | null = null;

/** Returns the default browser queue backed by IndexedDB. */
export function getOfflineTransactionQueue(): OfflineTransactionQueue {
  if (!defaultQueue) {
    defaultQueue = new OfflineTransactionQueue(new IndexedDBTransactionBackend());
  }
  return defaultQueue;
}

/** Replaces the default queue (for tests). */
export function setOfflineTransactionQueue(queue: OfflineTransactionQueue | null): void {
  defaultQueue = queue;
}
