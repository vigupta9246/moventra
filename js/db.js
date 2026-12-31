/**
 * Moventra ERP IndexedDB Repository v2 (100% Local, Offline-First, Zero Cloud Cost)
 * Safely upgrades v1 databases without losing existing inventory or ledger data.
 */

const DB_NAME = 'moventra_os_db';
const DB_VERSION = 2;

export const STORES = [
  'settings',
  'locations',
  'parties',
  'items',
  'movements',
  'audit_logs',
  // ERP v3 stores
  'orders',
  'invoices',
  'payments',
  'expenses',
  'boms',
  'work_orders'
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
      // New ERP v3 stores (safe additive upgrade — zero data loss!)
      for (const erpStore of ['orders', 'invoices', 'payments', 'expenses', 'boms', 'work_orders']) {
        if (!db.objectStoreNames.contains(erpStore)) {
          db.createObjectStore(erpStore, { keyPath: 'id' });
        }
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
  return reqToPromise(tx.objectStore(storeName).getAll());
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
  const results = await Promise.all(STORES.map((s) => getAll(s)));
  const data = {};
  STORES.forEach((name, i) => { data[name] = results[i]; });
  return {
    app: 'Moventra ERP',
    schemaVersion: DB_VERSION,
    exportedAt: new Date().toISOString(),
    data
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
    // Gracefully handles older v1 backups missing new ERP stores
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
  const [
    settingsRows, locations, parties, items, movements, auditLogs,
    orders, invoices, payments, expenses, boms, workOrders
  ] = await Promise.all(STORES.map((s) => getAll(s)));

  const settings = {};
  for (const row of settingsRows) settings[row.key] = row.value;
  movements.sort((a, b) => a.seq - b.seq);
  auditLogs.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  orders.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  invoices.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  payments.sort((a, b) => String(b.date || b.createdAt).localeCompare(String(a.date || a.createdAt)));
  expenses.sort((a, b) => String(b.date || b.createdAt).localeCompare(String(a.date || a.createdAt)));
  workOrders.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

  return {
    settings,
    locations,
    parties,
    items,
    movements,
    auditLogs,
    orders,
    invoices,
    payments,
    expenses,
    boms,
    workOrders
  };
}
