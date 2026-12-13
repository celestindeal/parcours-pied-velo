/** Petit magasin clé/valeur au-dessus d'IndexedDB (repli en mémoire si indisponible). */

const DB_NAME = 'boucles';
const DB_VERSION = 1;
export type StoreName = 'favorites' | 'history' | 'routeCache';
const STORES: StoreName[] = ['favorites', 'history', 'routeCache'];

let dbPromise: Promise<IDBDatabase | null> | null = null;
const memory = new Map<string, Map<string, unknown>>();

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return dbPromise;
}

function mem(store: StoreName): Map<string, unknown> {
  let m = memory.get(store);
  if (!m) memory.set(store, (m = new Map()));
  return m;
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function idbGet<T>(store: StoreName, key: string): Promise<T | undefined> {
  const db = await openDb();
  if (!db) return mem(store).get(key) as T | undefined;
  return wrap(db.transaction(store).objectStore(store).get(key)) as Promise<T | undefined>;
}

export async function idbSet<T>(store: StoreName, key: string, value: T): Promise<void> {
  const db = await openDb();
  if (!db) {
    mem(store).set(key, value);
    return;
  }
  await wrap(db.transaction(store, 'readwrite').objectStore(store).put(value, key));
}

export async function idbDelete(store: StoreName, key: string): Promise<void> {
  const db = await openDb();
  if (!db) {
    mem(store).delete(key);
    return;
  }
  await wrap(db.transaction(store, 'readwrite').objectStore(store).delete(key));
}

export async function idbAll<T>(store: StoreName): Promise<Array<{ key: string; value: T }>> {
  const db = await openDb();
  if (!db) return [...mem(store).entries()].map(([key, value]) => ({ key, value: value as T }));
  const os = db.transaction(store).objectStore(store);
  const [keys, values] = await Promise.all([wrap(os.getAllKeys()), wrap(os.getAll())]);
  return keys.map((k, i) => ({ key: String(k), value: values[i] as T }));
}

export async function idbClear(store: StoreName): Promise<void> {
  const db = await openDb();
  if (!db) {
    mem(store).clear();
    return;
  }
  await wrap(db.transaction(store, 'readwrite').objectStore(store).clear());
}
