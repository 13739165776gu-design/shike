import type { MacroTotals } from '../types';

export const APP_VERSION = '2.0.1';
export const DB_NAME = 'shike-db';
export const DB_VERSION = 7;

export const LS_PROFILE = 'shike.profile';
export const LS_SETTINGS = 'shike.settings';
export const LS_DIAG = 'shike.diag';

let dbp: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('entries')) {
        const store = db.createObjectStore('entries', { keyPath: 'id' });
        store.createIndex('date', 'date');
        store.createIndex('photo', 'photo');
      }
      if (!db.objectStoreNames.contains('photos')) {
        db.createObjectStore('photos', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('weights')) {
        db.createObjectStore('weights', { keyPath: 'date' });
      }
      if (!db.objectStoreNames.contains('foods')) {
        db.createObjectStore('foods', { keyPath: 'name' });
      }
      if (!db.objectStoreNames.contains('messages')) {
        const m = db.createObjectStore('messages', { keyPath: 'id', autoIncrement: true });
        m.createIndex('ts', 'ts');
      }
      if (!db.objectStoreNames.contains('activities')) {
        const a = db.createObjectStore('activities', { keyPath: 'id' });
        a.createIndex('date', 'date');
      }
      if (!db.objectStoreNames.contains('workouts')) {
        const w = db.createObjectStore('workouts', { keyPath: 'date' });
        w.createIndex('date', 'date');
      }
      // v7 新增表：力量训练课、训练模板、常吃套餐、自定义动作
      if (!db.objectStoreNames.contains('workout_sessions')) {
        const ws = db.createObjectStore('workout_sessions', { keyPath: 'id' });
        ws.createIndex('date', 'date');
      }
      if (!db.objectStoreNames.contains('workout_templates')) {
        db.createObjectStore('workout_templates', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('meal_templates')) {
        db.createObjectStore('meal_templates', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('custom_exercises')) {
        db.createObjectStore('custom_exercises', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('本地数据库打开失败'));
  });
  return dbp;
}

export function resetDb(): void {
  const p = dbp;
  dbp = null;
  if (p) {
    p.then((db) => {
      try {
        db.close();
      } catch {
        // ignore
      }
    }).catch(() => {});
  }
}

export function rwTx(db: IDBDatabase, names: string | string[]): IDBTransaction {
  try {
    return db.transaction(names, 'readwrite', { durability: 'strict' });
  } catch {
    return db.transaction(names, 'readwrite');
  }
}

export function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('写入被中断'));
  });
}

export function reqDone<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function uid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function hhmm(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function ymdLocal(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addDays(ymd: string, delta: number): string {
  const d = new Date(`${ymd}T00:00:00`);
  d.setDate(d.getDate() + delta);
  return ymdLocal(d);
}

export function weekdayCn(day: string): string {
  const d = new Date(`${day}T00:00:00`);
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()] || '';
}

export function safeRead<T extends object>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { ...fallback };
    return { ...fallback, ...JSON.parse(raw) };
  } catch {
    return { ...fallback };
  }
}

export function safeWrite(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

export function diag(tag: string, detail: unknown): void {
  try {
    const raw = localStorage.getItem(LS_DIAG);
    const list = raw ? JSON.parse(raw) : [];
    list.push({
      at: new Date().toLocaleString('zh-CN', { hour12: false }),
      tag,
      detail: String(detail || ''),
    });
    safeWrite(LS_DIAG, list.slice(-30));
  } catch {
    // ignore
  }
}

export function getDiagnostics(): Array<{ at: string; tag: string; detail: string }> {
  try {
    const list = JSON.parse(localStorage.getItem(LS_DIAG) || '[]');
    return Array.isArray(list) ? list.slice(-8).reverse() : [];
  } catch {
    return [];
  }
}

export function sumMacros(list: Array<Partial<MacroTotals>>): MacroTotals {
  return (list || []).reduce<MacroTotals>(
    (a, r) => ({
      kcal: a.kcal + (Number(r.kcal) || 0),
      protein: a.protein + (Number(r.protein) || 0),
      carbs: a.carbs + (Number(r.carbs) || 0),
      fat: a.fat + (Number(r.fat) || 0),
    }),
    { kcal: 0, protein: 0, carbs: 0, fat: 0 }
  );
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [head, body] = String(dataUrl).split(',');
  const mime = /data:([^;]+)/.exec(head || '')?.[1] || 'image/jpeg';
  const bin = atob(body || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
