export interface FieldPhoto {
  id: string;
  wallet: string;
  tree: string;
  tag: string;
  photo: File;
  latitude: number | null;
  longitude: number | null;
}

function openQueue(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('field-photo-queue', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('photos', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function queueTransaction<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openQueue();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction('photos', mode);
      const request = operation(transaction.objectStore('photos'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export async function listQueuedPhotos(wallet: string): Promise<FieldPhoto[]> {
  const rows = await queueTransaction<FieldPhoto[]>('readonly', (store) => store.getAll());
  return rows.filter((row) => row.wallet === wallet);
}

export async function enqueuePhoto(photo: FieldPhoto) {
  await queueTransaction('readwrite', (store) => store.add(photo));
}

export async function removeQueuedPhoto(id: string) {
  await queueTransaction('readwrite', (store) => store.delete(id));
}
