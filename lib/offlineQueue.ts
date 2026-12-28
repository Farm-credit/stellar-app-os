/**
 * IndexedDB-based offline transaction queue for signed Stellar XDRs.
 *
 * Usage:
 *   import { enqueueXdr, dequeueXdr, getQueue, clearQueue } from '@/lib/offlineQueue';
 *
 * The queue stores XDR strings in IndexedDB. Operations are asynchronous.
 */

const DB_NAME = 'stellar-tx-queue';
const STORE_NAME = 'txQueue';

/**
 * Open (or create) the database and return a promise that resolves to the IDBDatabase.
 */
function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = (event) => {
      resolve((event.target as IDBOpenDBRequest).result);
    };
    request.onerror = (event) => {
      reject((event.target as IDBOpenDBRequest).error);
    };
  });
}

/** In‑memory counter for generating unique keys. */
let counter = 1;

/** Enqueue a signed Stellar XDR string into IndexedDB. */
export async function enqueueXdr(xdr: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, 'readwrite');
  const store = tx.objectStore(STORE_NAME);
  const putReq = store.put(xdr, String(counter++));
  return new Promise((resolve, reject) => {
    putReq.onsuccess = () => resolve();
    putReq.onerror = () => reject(putReq.error);
  });
}

/** Dequeue the oldest XDR from the queue. Returns null if empty. */
export async function dequeueXdr(): Promise<string | null> {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, 'readonly');
  const store = tx.objectStore(STORE_NAME);
  const getAllReq = store.getAllKeys();
  return new Promise((resolve, reject) => {
    getAllReq.onsuccess = async () => {
      const keys = getAllReq.result as string[];
      if (keys.length === 0) {
        resolve(null);
        return;
      }
      const firstKey = keys[0] as string;
      const getReq = store.get(firstKey);
      getReq.onsuccess = () => {
        const xdr = getReq.result as string | undefined;
        const delReq = store.delete(firstKey);
        delReq.onsuccess = () => {
          resolve(xdr ?? null);
        };
        delReq.onerror = () => reject(delReq.error);
      };
      getReq.onerror = () => reject(getReq.error);
    };
    getAllReq.onerror = () => reject(getAllReq.error);
  });
}

/** Return all XDRs currently in the queue, oldest first. */
export async function getQueue(): Promise<string[]> {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, 'readonly');
  const store = tx.objectStore(STORE_NAME);
  const getAllReq = store.getAll();
  return new Promise((resolve, reject) => {
    getAllReq.onsuccess = () => {
      const xdrs = getAllReq.result as string[];
      resolve(xdrs);
    };
    getAllReq.onerror = () => reject(getAllReq.error);
  });
}

/** Remove all entries from the queue. */
export async function clearQueue(): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, 'readwrite');
  const store = tx.objectStore(STORE_NAME);
  const clearReq = store.clear();
  return new Promise((resolve, reject) => {
    clearReq.onsuccess = () => resolve();
    clearReq.onerror = () => reject(clearReq.error);
  });
}
