import { InjectionToken } from '@angular/core';

/**
 * A tiny key-value store on IndexedDB. Everything the phone needs to keep
 * working without signal lives here: the device token, the last copy of the
 * books, the outbox of unsent entries, and the screen-lock settings.
 */
const DB_NAME = 'copra';
const STORE = 'kv';

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const kv = {
  get<T>(key: string): Promise<T | undefined> {
    return tx('readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
  },
  async set(key: string, value: unknown): Promise<void> {
    await tx('readwrite', (s) => s.put(value, key));
  },
  async del(key: string): Promise<void> {
    await tx('readwrite', (s) => s.delete(key));
  },
  /** Everything this phone keeps: used when it signs out. */
  async clear(): Promise<void> {
    await tx('readwrite', (s) => s.clear());
  },
};

/** The same store, for screens that take it by injection (tests give an in-memory one). */
export const DEVICE_KV = new InjectionToken<typeof kv>('device key-value store', { providedIn: 'root', factory: () => kv });
