// IndexedDB 持久化：训练记录、考核榜单、操作日志、键值设置。
import type { ExamAttempt, KVRow, OpLogEntry, TrainingRecord } from './types';
import { uid } from './rng';

const DB_NAME = 'latent-fp-sim-db';
const DB_VERSION = 1;

export const STORE = {
  records: 'records',
  exam: 'exam',
  oplog: 'oplog',
  kv: 'kv',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE.records)) {
        const s = db.createObjectStore(STORE.records, { keyPath: 'id' });
        s.createIndex('createdAt', 'createdAt');
      }
      if (!db.objectStoreNames.contains(STORE.exam)) {
        const s = db.createObjectStore(STORE.exam, { keyPath: 'id' });
        s.createIndex('total', 'total');
        s.createIndex('createdAt', 'createdAt');
      }
      if (!db.objectStoreNames.contains(STORE.oplog)) {
        const s = db.createObjectStore(STORE.oplog, { keyPath: 'id' });
        s.createIndex('ts', 'ts');
      }
      if (!db.objectStoreNames.contains(STORE.kv)) {
        db.createObjectStore(STORE.kv, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const s = t.objectStore(store);
        const req = fn(s);
        t.oncomplete = () => resolve(req ? (req.result as T) : (undefined as T));
        t.onerror = () => reject(t.error);
        if (req) {
          req.onsuccess = () => resolve(req.result as T);
          req.onerror = () => reject(req.error);
        }
      }),
  );
}

function txAll<T>(store: string, fn: (s: IDBObjectStore) => IDBRequest<T[]>): Promise<T[]> {
  return openDB().then(
    (db) =>
      new Promise<T[]>((resolve, reject) => {
        const t = db.transaction(store, 'readonly');
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result as T[]);
        req.onerror = () => reject(req.error);
      }),
  );
}

// --------------------------------------------------------------- 训练记录
export async function addTrainingRecord(rec: Omit<TrainingRecord, 'id' | 'createdAt'> & { id?: string }): Promise<TrainingRecord> {
  const full: TrainingRecord = {
    ...rec,
    id: rec.id ?? uid('rec'),
    createdAt: Date.now(),
  };
  await tx(STORE.records, 'readwrite', (s) => s.put(full));
  await addLog('训练', '保存训练记录', `${full.caseId} 清晰度 ${full.score.clarity} 分（${full.trainee || '未署名'}）`);
  return full;
}

export function getAllRecords(): Promise<TrainingRecord[]> {
  return txAll<TrainingRecord>(STORE.records, (s) => s.getAll() as IDBRequest<TrainingRecord[]>).then((r) =>
    r.sort((a, b) => b.createdAt - a.createdAt),
  );
}

export async function deleteRecord(id: string): Promise<void> {
  await tx(STORE.records, 'readwrite', (s) => s.delete(id));
  await addLog('训练', '删除训练记录', id);
}

export async function clearRecords(): Promise<void> {
  await tx(STORE.records, 'readwrite', (s) => s.clear());
  await addLog('训练', '清空训练记录');
}

// --------------------------------------------------------------- 考核
export async function addExamAttempt(att: Omit<ExamAttempt, 'id' | 'createdAt'> & { id?: string; createdAt?: number }): Promise<ExamAttempt> {
  const full: ExamAttempt = {
    ...att,
    id: att.id ?? uid('exam'),
    createdAt: att.createdAt ?? Date.now(),
  };
  await tx(STORE.exam, 'readwrite', (s) => s.put(full));
  await addLog('考核', '提交考核', `${full.trainee} 总分 ${full.total}（${full.answers.length} 题）`);
  return full;
}

export function getAllExamAttempts(): Promise<ExamAttempt[]> {
  return txAll<ExamAttempt>(STORE.exam, (s) => s.getAll() as IDBRequest<ExamAttempt[]>).then((r) =>
    r.sort((a, b) => b.total - a.total || b.createdAt - a.createdAt),
  );
}

export async function deleteExamAttempt(id: string): Promise<void> {
  await tx(STORE.exam, 'readwrite', (s) => s.delete(id));
}

export async function clearExamAttempts(): Promise<void> {
  await tx(STORE.exam, 'readwrite', (s) => s.clear());
}

// --------------------------------------------------------------- 操作日志
export async function addLog(category: string, action: string, detail?: string): Promise<OpLogEntry> {
  const entry: OpLogEntry = { id: uid('log'), ts: Date.now(), category, action, detail };
  try {
    await tx(STORE.oplog, 'readwrite', (s) => s.put(entry));
  } catch {
    // 日志失败不阻断主流程
  }
  return entry;
}

export function getAllLogs(): Promise<OpLogEntry[]> {
  return txAll<OpLogEntry>(STORE.oplog, (s) => s.getAll() as IDBRequest<OpLogEntry[]>).then((r) =>
    r.sort((a, b) => b.ts - a.ts),
  );
}

export async function clearLogs(): Promise<void> {
  await tx(STORE.oplog, 'readwrite', (s) => s.clear());
}

// --------------------------------------------------------------- KV
export async function kvGet<T>(key: string, fallback: T): Promise<T> {
  try {
    const row = await tx<KVRow | undefined>(STORE.kv, 'readonly', (s) => s.get(key));
    return (row?.value as T) ?? fallback;
  } catch {
    return fallback;
  }
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  await tx(STORE.kv, 'readwrite', (s) => s.put({ key, value } as KVRow));
}

/** 导出全部库数据（操作记录导出） */
export async function exportAllData(): Promise<{
  exportedAt: string;
  version: number;
  records: TrainingRecord[];
  exams: ExamAttempt[];
  logs: OpLogEntry[];
}> {
  const [records, exams, logs] = await Promise.all([getAllRecords(), getAllExamAttempts(), getAllLogs()]);
  return {
    exportedAt: new Date().toISOString(),
    version: 1,
    records,
    exams,
    logs,
  };
}
