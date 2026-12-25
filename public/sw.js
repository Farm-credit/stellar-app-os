// Service Worker for FarmCredit PWA
const CACHE_NAME = 'farmcredit-v2';
const RUNTIME_CACHE = 'farmcredit-runtime-v2';
const SYNC_TAG = 'sync-data';
const STELLAR_TX_SYNC_TAG = 'sync-stellar-transactions';
const DB = 'farmcredit-offline';
const STORE = 'pending-records';
const STELLAR_TX_DB = 'stellar-offline-tx';
const STELLAR_TX_STORE = 'queued-transactions';
const SYNC_ENDPOINT = '/api/field-reports';

// Assets to cache on install
const PRECACHE_ASSETS = [
  '/',
  '/offline',
  '/manifest.json',
  '/icons/icon-192x192.png',
  '/icons/icon-512x512.png',
];

// Install event - cache essential assets
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => {
        return cache.addAll(PRECACHE_ASSETS);
      })
      .then(() => {
        return self.skipWaiting();
      })
  );
});

// Activate event - clean up old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) => {
        return Promise.all(
          cacheNames
            .filter((name) => name !== CACHE_NAME && name !== RUNTIME_CACHE)
            .map((name) => caches.delete(name))
        );
      })
      .then(() => {
        return self.clients.claim();
      })
  );
});

// Fetch event - network first, fallback to cache
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip cross-origin requests
  if (url.origin !== self.location.origin) {
    return;
  }

  // Skip non-GET requests
  if (request.method !== 'GET') {
    return;
  }

  // Authenticated API responses must never enter the shared offline cache.
  if (request.headers.has('Authorization')) {
    return;
  }

  // Network first strategy for API calls
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Clone and cache successful responses
          if (response.ok) {
            const responseClone = response.clone();
            caches.open(RUNTIME_CACHE).then((cache) => {
              cache.put(request, responseClone);
            });
          }
          return response;
        })
        .catch(() => {
          // Return cached version if available
          return caches.match(request);
        })
    );
    return;
  }

  // Cache first strategy for static assets
  if (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.match(/\.(js|css|png|jpg|jpeg|svg|gif|webp|woff|woff2)$/)
  ) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        if (cachedResponse) {
          return cachedResponse;
        }
        return fetch(request).then((response) => {
          if (response.ok) {
            const responseClone = response.clone();
            caches.open(RUNTIME_CACHE).then((cache) => {
              cache.put(request, responseClone);
            });
          }
          return response;
        });
      })
    );
    return;
  }

  // Network first with offline fallback for pages
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const responseClone = response.clone();
          caches.open(RUNTIME_CACHE).then((cache) => {
            cache.put(request, responseClone);
          });
        }
        return response;
      })
      .catch(() => {
        return caches.match(request).then((cachedResponse) => {
          if (cachedResponse) {
            return cachedResponse;
          }
          // Return offline page for navigation requests
          if (request.mode === 'navigate') {
            return caches.match('/offline');
          }
          return new Response('Network error', {
            status: 408,
            headers: { 'Content-Type': 'text/plain' },
          });
        });
      })
  );
});

// Background sync for offline actions
self.addEventListener('sync', (event) => {
  if (event.tag === SYNC_TAG) {
    event.waitUntil(syncData());
  } else if (event.tag === STELLAR_TX_SYNC_TAG) {
    event.waitUntil(syncStellarTransactions());
  }
});

// Open (or create) the IndexedDBused by the app for offline storage
function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
        store.createIndex('status', 'status', { unique: false });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Read all pending records from IndexedDB
function getPendingRecords() {
  return openDb().then((db) => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const store = tx.objectStore(STORE);
      const request = store.getAll();
      request.onsuccess = () => {
        const records = (request.result || []).filter(
          (r) => r.status !== 'synced' && r.status !== 'quarantined'
        );
        resolve(records);
      };
      request.onerror = () => reject(request.error);
    });
  });
}

// Update the status of a syngle record in IndexedDB
function updateRecordStatus(id, status, extra) {
  return openDb().then((db) => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const record = getReq.result;
        if (!record) {
          resolve(null);
          return;
        }
        record.status = status;
        record.updatedAt = Date.now();
        if (extra) {
          Object.assign(record, extra);
        }
        const putReq = store.put(record);
        putReq.onsuccess = () => resolve(record);
        putReq.onerror = () => reject(putReq.error);
      };
      getReq.onerror = () => reject(getReq.error);
    });
  });
}

// Send a single record to the server
function uploadRecord(record) {
  const payload = {
    clientId: record.clientId,
    treeId: record.treeId,
    healthStatus: record.healthStatus,
    score: typeof record.score === 'number' ? record.score : record.healthScore,
    notes: record.notes,
    latitude: record.latitude,
    longitude: record.longitude,
    photos: record.photos || [],
    capturedAt: record.createdAt,
  };

  const headers = { 'Content-Type': 'application/json' };
  if (record.authToken) headers.Authorization = `Bearer ${record.authToken}`;

  return fetch(SYNC_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  }).then(async (response) => {
    if (!response.ok) {
      const error = new Error(`Upload failed with status ${response.status}`);
      error.status = response.status;
      error.retryable = response.status >= 500;
      throw error;
    }
    return response.json().catch(() => ({}));
  });
}

// Notify connected clients about sync progress
function notifyClients(message) {
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
    clients.forEach((client) => {
      client.postMessage(message);
    });
  });
}

// Background sync implementation: upload pending records one by one
async function syncData() {
  const records = await getPendingRecords();
  if (!records.length) {
    await notifyClients({ type: 'SYNC_COMPLETE', count: 0 });
    return;
  }

  await notifyClients({ type: 'SYNC_STARTED', count: records.length });

  let synced = 0;
  let hasRetryableFailure = false;
  for (const record of records) {
    try {
      await updateRecordStatus(record.id, 'syncing');
      const result = await uploadRecord(record);
      await updateRecordStatus(record.id, 'synced', {
        serverId: result && result.id ? result.id : null,
      });
      synced += 1;
    } catch (error) {
      // 4xx payloads are quarantined for review. Network and 5xx failures
      // remain retryable when the browser reconnects.
      const retryable = error && (error.retryable === true || !error.status);
      hasRetryableFailure = hasRetryableFailure || retryable;
      await updateRecordStatus(record.id, retryable ? 'retryable' : 'quarantined', {
        error: error && error.message ? error.message : 'Unknown error',
        ...(error && error.status ? { responseStatus: error.status } : {}),
      });
      if (retryable) throw error;
    }
  }

  await notifyClients({ type: 'SYNC_COMPLETE', count: synced });

  // Only transient failures should cause Background Sync to retry.
  if (hasRetryableFailure) throw new Error(`Synced ${synced} of ${records.length} records`);
}

// Message handler - allow the app to trigger a manual sync
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SYNC_NOW') {
    event.waitUntil(
      syncData().catch(() => {
        // Failures are recorded per-record and retried on the next sync
      })
    );
  } else if (event.data && event.data.type === 'SYNC_STELLAR_TX') {
    event.waitUntil(
      syncStellarTransactions().catch(() => {
        // Failures are recorded per-record and retried on the next sync
      })
    );
  }
});

// ─── Stellar offline transaction broadcast (Issue #2020) ───────────────────
//
// Signed XDRs queued in IndexedDB (stellar-offline-tx) are broadcast to
// Horizon once connectivity resumes. This runs in the service worker so it
// works even when the main page is closed.

function openStellarTxDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(STELLAR_TX_DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STELLAR_TX_STORE)) {
        const store = db.createObjectStore(STELLAR_TX_STORE, { keyPath: 'id' });
        store.createIndex('status', 'status', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function getPendingStellarTransactions() {
  return openStellarTxDb().then((db) => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STELLAR_TX_STORE, 'readonly');
      const request = tx.objectStore(STELLAR_TX_STORE).getAll();
      request.onsuccess = () => {
        const records = (request.result || []).filter(
          (r) => r.status === 'pending' || r.status === 'failed'
        );
        resolve(records);
      };
      request.onerror = () => reject(request.error);
    });
  });
}

function updateStellarTxStatus(id, status, extra) {
  return openStellarTxDb().then((db) => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STELLAR_TX_STORE, 'readwrite');
      const store = tx.objectStore(STELLAR_TX_STORE);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const record = getReq.result;
        if (!record) {
          resolve(null);
          return;
        }
        record.status = status;
        record.updatedAt = Date.now();
        if (extra) Object.assign(record, extra);
        const putReq = store.put(record);
        putReq.onsuccess = () => resolve(record);
        putReq.onerror = () => reject(putReq.error);
      };
      getReq.onerror = () => reject(getReq.error);
    });
  });
}

function broadcastStellarTx(record) {
  // The Horizon URL is resolved at runtime via the main thread's network
  // config; the service worker falls back to the public Stellar testnet.
  const url = record.horizonUrl || 'https://horizon-testnet.stellar.org';
  return fetch(`${url}/transactions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `tx=${encodeURIComponent(record.signedXdr)}`,
  }).then(async (response) => {
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      const txCode = data.extras && data.extras.result_codes && data.extras.result_codes.transaction;
      const error = new Error(txCode ? `Transaction failed: ${txCode}` : 'Broadcast failed');
      error.badSeq = txCode === 'tx_bad_seq';
      throw error;
    }
    return response.json();
  });
}

async function syncStellarTransactions() {
  const records = await getPendingStellarTransactions();
  if (!records.length) {
    await notifyClients({ type: 'STELLAR_TX_SYNC_COMPLETE', count: 0 });
    return;
  }

  await notifyClients({ type: 'STELLAR_TX_SYNC_STARTED', count: records.length });

  let broadcast = 0;
  let hasRetryableFailure = false;
  for (const record of records) {
    try {
      await updateStellarTxStatus(record.id, 'broadcasting');
      const result = await broadcastStellarTx(record);
      await updateStellarTxStatus(record.id, 'broadcast', {
        lastBroadcastHash: result && result.hash ? result.hash : null,
        error: undefined,
      });
      broadcast += 1;
    } catch (error) {
      const badSeq = error && error.badSeq;
      const retryable = !badSeq;
      hasRetryableFailure = hasRetryableFailure || retryable;
      await updateStellarTxStatus(
        record.id,
        badSeq ? 'needs_resign' : 'failed',
        {
          error: error && error.message ? error.message : 'Unknown error',
          retryCount: (record.retryCount || 0) + 1,
        }
      );
      if (retryable) throw error;
    }
  }

  await notifyClients({ type: 'STELLAR_TX_SYNC_COMPLETE', count: broadcast });
  if (hasRetryableFailure) {
    throw new Error(`Broadcast ${broadcast} of ${records.length} transactions`);
  }
}

// Push notification handler
// Payloads are JSON: { type, title, body, url, tag, treeId, achievementId,
// actions: [{ action, title, url }] }.
// Plain-text payloads from older senders still display as a basic notification.
const MILESTONE_TYPES = {
  tree_planted: {
    title: 'Tree planted',
    url: (p) => (p.treeId ? `/trees/${p.treeId}` : '/trees'),
  },
  tree_survival_1y: {
    title: '1-year survival milestone',
    url: (p) => (p.treeId ? `/trees/${p.treeId}?milestone=1y` : '/trees'),
  },
  tree_milestone_5y: {
    title: '5-year milestone reached',
    url: (p) => (p.treeId ? `/trees/${p.treeId}?milestone=5y` : '/trees'),
  },
  achievement_unlocked: {
    title: 'Achievement unlocked',
    url: (p) => (p.achievementId ? `/achievements/${p.achievementId}` : '/achievements'),
  },
};

// Resolve the in-app URL for a push payload based on its type
function resolvePushUrl(payload) {
  const milestone = MILESTONE_TYPES[payload.type];
  if (milestone) {
    return milestone.url(payload);
  }
  return payload.url || '/';
}

self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      payload = { body: event.data.text() };
    }
  }

  const milestone = MILESTONE_TYPES[payload.type];
  const actions = Array.isArray(payload.actions) ? payload.actions.slice(0, 2) : [];
  const options = {
    body: payload.body || 'New update available',
    icon: '/icons/icon-192x192.png',
    badge: '/icons/icon-72x72.png',
    vibrate: [200, 100, 200],
    tag: payload.tag || payload.type,
    data: {
      dateOfArrival: Date.now(),
      type: payload.type || null,
      treeId: payload.treeId || null,
      achievementId: payload.achievementId || null,
      url: resolvePushUrl(payload),
      actionUrls: Object.fromEntries(actions.map((a) => [a.action, a.url])),
    },
    actions: actions.length
      ? actions.map((a) => ({ action: a.action, title: a.title }))
      : [
          { action: 'explore', title: 'View' },
          { action: 'close', title: 'Close' },
        ],
  };

  const title = payload.title || (milestone && milestone.title) || 'FarmCredit';
  event.waitUntil(self.registration.showNotification(title, options));
});

// Notification click handler
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'close') return;

  const data = event.notification.data || {};
  const target =
    (event.action && data.actionUrls && data.actionUrls[event.action]) ||
    resolvePushUrl(data) ||
    '/';
  event.waitUntil(clients.openWindow(target));
});
