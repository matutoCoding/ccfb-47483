// IndexedDB 持久层：训练记录、考核会话、排行榜、键值设置（指纹年龄覆盖、学员姓名）。

const DB_NAME = 'fp-latent-lab';
const DB_VERSION = 1;

export const STORE = {
  records: 'records',
  exams: 'exams',
  ranks: 'ranks',
  meta: 'meta',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE.records)) {
        const s = db.createObjectStore(STORE.records, { keyPath: 'id' });
        s.createIndex('createdAt', 'createdAt');
        s.createIndex('examId', 'examId');
        s.createIndex('material', 'material');
      }
      if (!db.objectStoreNames.contains(STORE.exams)) {
        db.createObjectStore(STORE.exams, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE.ranks)) {
        db.createObjectStore(STORE.ranks, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE.meta)) {
        db.createObjectStore(STORE.meta, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then((db) => new Promise<T>((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

export async function idbPut<T>(store: string, value: T): Promise<void> {
  await tx(store, 'readwrite', (s) => s.put(value as never));
}

export async function idbGet<T>(store: string, key: string): Promise<T | undefined> {
  return tx<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
}

export async function idbGetAll<T>(store: string): Promise<T[]> {
  return tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
}

export async function idbDelete(store: string, key: string): Promise<void> {
  await tx(store, 'readwrite', (s) => s.delete(key));
}

export async function idbClear(store: string): Promise<void> {
  await tx(store, 'readwrite', (s) => s.clear());
}

export async function metaGet<T>(key: string): Promise<T | undefined> {
  const row = await idbGet<{ key: string; value: T }>(STORE.meta, key);
  return row?.value;
}

export async function metaSet<T>(key: string, value: T): Promise<void> {
  await idbPut(STORE.meta, { key, value });
}
