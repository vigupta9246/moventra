/**
 * Moventra IndexedDB Repository (100% Local, Offline-First, Zero Cloud Cost)
 * Stores: settings, locations, parties, items, movements, audit_logs
 * Note: Stock balances are always derived deterministically from the immutable movements ledger.
 */

const DB_NAME = 'moventra_os_db';
const DB_VERSION = 1;

export const STORES = [
  'settings',
  'locations',
  'parties',
  'items',
  'movements',
  'audit_logs'
];

let dbPromise = null;

export function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = ev.target.result;
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('locations')) {
        db.createObjectStore('locations', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('parties')) {
        db.createObjectStore('parties', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('items')) {
        const s = db.createObjectStore('items', { keyPath: 'id' });
        s.createIndex('sku', 'sku', { unique: false });
      }
      if (!db.objectStoreNames.contains('movements')) {
        const m = db.createObjectStore('movements', { keyPath: 'id' });
        m.createIndex('seq', 'seq', { unique: true });
        m.createIndex('itemId', 'itemId', { unique: false });
        m.createIndex('type', 'type', { unique: false });
      }
      if (!db.objectStoreNames.contains('audit_logs')) {
        db.createObjectStore('audit_logs', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open local IndexedDB.'));
  });
  return dbPromise;
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
  });
}

export async function getAll(storeName) {
  const db = await openDb();
  const tx = db.transaction(storeName, 'readonly');
  const store = tx.objectStore(storeName);
  return reqToPromise(store.getAll());
}

export async function getById(storeName, key) {
  const db = await openDb();
  const tx = db.transaction(storeName, 'readonly');
  return reqToPromise(tx.objectStore(storeName).get(key));
}

export async function putRecord(storeName, record) {
  const db = await openDb();
  const tx = db.transaction(storeName, 'readwrite');
  tx.objectStore(storeName).put(record);
  await txDone(tx);
  return record;
}

export async function putMany(storeName, records) {
  const db = await openDb();
  const tx = db.transaction(storeName, 'readwrite');
  const store = tx.objectStore(storeName);
  for (const r of records) store.put(r);
  await txDone(tx);
}

export async function deleteRecord(storeName, key) {
  const db = await openDb();
  const tx = db.transaction(storeName, 'readwrite');
  tx.objectStore(storeName).delete(key);
  await txDone(tx);
}

export async function clearAllStores() {
  const db = await openDb();
  const tx = db.transaction(STORES, 'readwrite');
  for (const name of STORES) {
    tx.objectStore(name).clear();
  }
  await txDone(tx);
}

export async function exportSnapshot() {
  const [settings, locations, parties, items, movements, audit_logs] = await Promise.all(
    STORES.map((s) => getAll(s))
  );
  return {
    app: 'Moventra',
    schemaVersion: DB_VERSION,
    exportedAt: new Date().toISOString(),
    data: { settings, locations, parties, items, movements, audit_logs }
  };
}

export async function replaceSnapshot(snapshot) {
  if (!snapshot || !snapshot.data) {
    throw new Error('Backup snapshot is missing data.');
  }
  const db = await openDb();
  const tx = db.transaction(STORES, 'readwrite');
  for (const name of STORES) {
    const store = tx.objectStore(name);
    store.clear();
    const list = Array.isArray(snapshot.data[name]) ? snapshot.data[name] : [];
    for (const row of list) {
      store.put(row);
    }
  }
  await txDone(tx);
}

export async function getSetting(key, fallback = null) {
  const rec = await getById('settings', key);
  return rec ? rec.value : fallback;
}

export async function setSetting(key, value) {
  return putRecord('settings', { key, value, updatedAt: new Date().toISOString() });
}

export async function appendAudit(action, detail, actor = 'System', role = 'owner') {
  const entry = {
    id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    action,
    detail: String(detail).slice(0, 400),
    actor: String(actor).slice(0, 80),
    role,
    createdAt: new Date().toISOString()
  };
  await putRecord('audit_logs', entry);
  return entry;
}

export async function loadFullState() {
  const [settingsRows, locations, parties, items, movements, auditLogs] = await Promise.all([
    getAll('settings'),
    getAll('locations'),
    getAll('parties'),
    getAll('items'),
    getAll('movements'),
    getAll('audit_logs')
  ]);
  const settings = {};
  for (const row of settingsRows) settings[row.key] = row.value;
  movements.sort((a, b) => a.seq - b.seq);
  auditLogs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { settings, locations, parties, items, movements, auditLogs };
}
