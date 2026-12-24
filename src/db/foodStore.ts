import { FOODS, POPULAR_FOODS } from '../data/foods';
import { cookedPer100, invalidateFoodIndex, matchFoodSync } from '../services/foodMatcher';
import type {
  ActivityEntry,
  ChatMessage,
  EnrichedItem,
  FoodEntry,
  FoodItem,
  MealTemplate,
  MealTemplateItem,
  WeightRecord,
} from '../types';
import { dataUrlToBlob, hhmm, openDb, reqDone, rwTx, txDone, uid, ymdLocal } from './index';

let cachedCustomFoods: FoodItem[] | null = null;

/* ---------------------------------------------------------------- 饮食记录 */

export async function entriesBetween(from: string, to: string): Promise<FoodEntry[]> {
  const db = await openDb();
  const tx = db.transaction('entries', 'readonly');
  const idx = tx.objectStore('entries').index('date');
  const rows = await reqDone<FoodEntry[]>(idx.getAll(IDBKeyRange.bound(from, to)));
  return rows.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

export async function addEntries(params: {
  date: string;
  time?: string;
  items: Array<Partial<EnrichedItem>>;
  thumb?: string | null;
  note?: string;
  meal?: string;
}): Promise<FoodEntry[]> {
  const { date, time, items, thumb, note, meal = 'meal' } = params;
  const db = await openDb();
  let photoId: string | null = null;

  if (thumb) {
    photoId = uid();
    const txP = rwTx(db, 'photos');
    txP.objectStore('photos').put({ id: photoId, blob: dataUrlToBlob(thumb) });
    await txDone(txP);
  }

  const batch = uid();
  const now = Date.now();
  const stamp = time || hhmm(new Date());

  const rows: FoodEntry[] = items.map((it, i) => ({
    id: uid(),
    batch,
    date,
    time: stamp,
    meal,
    name: String(it.name || '未命名').slice(0, 60),
    grams: Math.round(Number(it.grams) || 0),
    kcal: Math.round(Number(it.kcal) || 0),
    protein: Math.round(Number(it.protein) || 0),
    carbs: Math.round(Number(it.carbs) || 0),
    fat: Math.round(Number(it.fat) || 0),
    per100: it.per100 || null,
    source: it.source || '',
    conf: it.conf || '',
    dbName: it.dbName,
    photo: photoId,
    note: String(note || '').slice(0, 200),
    createdAt: now + i,
  }));

  const tx = rwTx(db, 'entries');
  const store = tx.objectStore('entries');
  for (const row of rows) store.put(row);
  await txDone(tx);
  return rows;
}

export async function verifyEntries(date: string, ids: string[]): Promise<string[]> {
  const want = (ids || []).filter(Boolean);
  if (!want.length) return [];
  const db = await openDb();
  const tx = db.transaction('entries', 'readonly');
  const rows = await reqDone<FoodEntry[]>(
    tx.objectStore('entries').index('date').getAll(IDBKeyRange.bound(date, date))
  );
  const have = new Set(rows.map((r) => r.id));
  return want.filter((id) => !have.has(id));
}

export async function updateEntry(
  id: string,
  patch: { grams?: number; name?: string; date?: string; time?: string } = {}
): Promise<FoodEntry | null> {
  const db = await openDb();
  const tx = rwTx(db, 'entries');
  const store = tx.objectStore('entries');
  const row = await reqDone<FoodEntry | undefined>(store.get(id));
  if (!row) {
    await txDone(tx);
    return null;
  }

  const g = Math.max(1, Math.round(Number(patch.grams) || row.grams || 1));
  const ratio = row.grams > 0 ? g / row.grams : 1;
  const p = row.per100;
  const one = (v: number) => Math.round((Number(v) || 0) * 10) / 10;

  if (p && Number(p.kcal) > 0) {
    row.kcal = Math.round((p.kcal * g) / 100);
    row.protein = one((p.protein * g) / 100);
    row.carbs = one((p.carbs * g) / 100);
    row.fat = one((p.fat * g) / 100);
  } else {
    row.kcal = Math.round((Number(row.kcal) || 0) * ratio);
    row.protein = one((Number(row.protein) || 0) * ratio);
    row.carbs = one((Number(row.carbs) || 0) * ratio);
    row.fat = one((Number(row.fat) || 0) * ratio);
  }

  row.grams = g;
  if (patch.name) row.name = String(patch.name).slice(0, 60);
  if (patch.date && /^\d{4}-\d{2}-\d{2}$/.test(patch.date)) row.date = patch.date;
  if (patch.time && /^\d{1,2}:\d{2}$/.test(patch.time)) row.time = String(patch.time).padStart(5, '0');
  row.editedAt = Date.now();
  store.put(row);
  await txDone(tx);
  return row;
}

export async function rematchEntry(id: string): Promise<FoodEntry | null> {
  const db = await openDb();
  const readTx = db.transaction('entries', 'readonly');
  const row = await reqDone<FoodEntry | undefined>(readTx.objectStore('entries').get(id));
  if (!row) return null;

  const custom = await customFoods().catch(() => []);
  const m = matchFoodSync(row.name, custom);
  if (!m || m.score < 0.7) return row;

  const p = cookedPer100(m.food, row.name);
  const g = Math.max(1, Math.round(Number(row.grams) || 100));
  const one = (v: number) => Math.round((Number(v) || 0) * 10) / 10;
  row.per100 = p;
  row.source = 'db';
  row.dbName = m.food.name;
  row.kcal = Math.round((p.kcal * g) / 100);
  row.protein = one((p.protein * g) / 100);
  row.carbs = one((p.carbs * g) / 100);
  row.fat = one((p.fat * g) / 100);
  row.rematchedAt = Date.now();

  const tx = rwTx(db, 'entries');
  tx.objectStore('entries').put(row);
  await txDone(tx);
  return row;
}

export async function deleteEntry(id: string): Promise<void> {
  const db = await openDb();
  const tx = rwTx(db, ['entries', 'photos']);
  const entries = tx.objectStore('entries');
  const photos = tx.objectStore('photos');
  const entry = await reqDone<FoodEntry | undefined>(entries.get(id));
  const shared = entry?.photo ? await reqDone<number>(entries.index('photo').count(entry.photo)) : 0;
  entries.delete(id);
  if (entry?.photo && shared <= 1) photos.delete(entry.photo);
  await txDone(tx);
}

export async function deleteBatch(batch: string): Promise<number> {
  const db = await openDb();
  const tx = rwTx(db, 'entries');
  const store = tx.objectStore('entries');
  const all = await reqDone<FoodEntry[]>(store.getAll());
  const kill = all.filter((e) => (e.batch || e.id) === batch);
  kill.forEach((e) => store.delete(e.id));
  await txDone(tx);
  return kill.length;
}

export async function getEntryById(id: string): Promise<FoodEntry | null> {
  const db = await openDb();
  const tx = db.transaction('entries', 'readonly');
  const row = await reqDone<FoodEntry | undefined>(tx.objectStore('entries').get(id));
  return row || null;
}

/* ------------------------------------------------------------ 食物库与检索 */

export async function customFoods(): Promise<FoodItem[]> {
  if (cachedCustomFoods) return cachedCustomFoods;
  const db = await openDb();
  const tx = db.transaction('foods', 'readonly');
  const list = await reqDone<FoodItem[]>(tx.objectStore('foods').getAll());
  cachedCustomFoods = list;
  return list;
}

export async function saveFood(food: FoodItem): Promise<void> {
  const db = await openDb();
  const tx = rwTx(db, 'foods');
  tx.objectStore('foods').put(food);
  await txDone(tx);
  cachedCustomFoods = null;
  invalidateFoodIndex();
}

export async function searchFoods(query: string, limit = 40): Promise<FoodItem[]> {
  const q = String(query || '').trim();
  const custom = await customFoods().catch(() => []);
  const all = [...FOODS, ...custom];
  if (!q) {
    return POPULAR_FOODS.map((name) => all.find((f) => f.name === name)).filter((x): x is FoodItem => Boolean(x));
  }
  const hit = all.filter(
    (f) =>
      f.name.includes(q) ||
      (f.brand && f.brand.includes(q)) ||
      (f.short && f.short.includes(q)) ||
      f.cat === q ||
      (f.alias || []).some((a) => a.includes(q))
  );
  const score = (f: FoodItem) => {
    const short = f.short || f.name;
    if (short === q) return 0;
    if (short.startsWith(q)) return 1;
    if (f.brand && f.brand === q) return 2;
    if (short.includes(q)) return 3;
    if (f.cat === q) return 5;
    return 4;
  };
  hit.sort((a, b) => score(a) - score(b) || (a.short || a.name).length - (b.short || b.name).length);
  return hit.slice(0, limit);
}

export async function recentFoods(limit = 10, days = 90): Promise<Array<FoodEntry & { count: number }>> {
  const to = ymdLocal(new Date());
  const from = ymdLocal(new Date(Date.now() - days * 86400000));
  const rows = await entriesBetween(from, to);
  const map = new Map<string, FoodEntry & { count: number }>();
  for (const e of rows) {
    const name = String(e.name || '').trim();
    if (!name) continue;
    const cur = map.get(name);
    if (!cur) {
      map.set(name, { ...e, count: 1 });
    } else {
      cur.count += 1;
      if ((e.createdAt || 0) >= (cur.createdAt || 0)) {
        cur.grams = e.grams;
        cur.kcal = e.kcal;
        cur.protein = e.protein;
        cur.carbs = e.carbs;
        cur.fat = e.fat;
        cur.createdAt = e.createdAt;
      }
    }
  }
  return [...map.values()]
    .sort((a, b) => b.count - a.count || (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, limit);
}

/* ------------------------------------------------------- 常吃套餐 / 食谱模板 */

export async function listMealTemplates(): Promise<MealTemplate[]> {
  const db = await openDb();
  const tx = db.transaction('meal_templates', 'readonly');
  const rows = await reqDone<MealTemplate[]>(tx.objectStore('meal_templates').getAll());
  return rows.sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0) || (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function saveMealTemplate(params: {
  id?: string;
  name: string;
  items: MealTemplateItem[];
}): Promise<MealTemplate> {
  const db = await openDb();
  const now = Date.now();
  const tpl: MealTemplate = {
    id: params.id || uid(),
    name: String(params.name || '常吃套餐').trim().slice(0, 30),
    items: params.items.filter((x) => x.name),
    usageCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  if (params.id) {
    const rtx = db.transaction('meal_templates', 'readonly');
    const old = await reqDone<MealTemplate | undefined>(rtx.objectStore('meal_templates').get(params.id));
    if (old) {
      tpl.usageCount = old.usageCount || 0;
      tpl.createdAt = old.createdAt || now;
    }
  }
  const tx = rwTx(db, 'meal_templates');
  tx.objectStore('meal_templates').put(tpl);
  await txDone(tx);
  return tpl;
}

export async function deleteMealTemplate(id: string): Promise<void> {
  const db = await openDb();
  const tx = rwTx(db, 'meal_templates');
  tx.objectStore('meal_templates').delete(id);
  await txDone(tx);
}

export async function applyMealTemplate(
  template: MealTemplate,
  date: string,
  scale = 1,
  time?: string
): Promise<FoodEntry[]> {
  const items = template.items.map((it) => ({
    name: it.name,
    grams: Math.max(1, Math.round(it.grams * scale)),
    kcal: Math.round(it.kcal * scale),
    protein: Math.round(it.protein * scale * 10) / 10,
    carbs: Math.round(it.carbs * scale * 10) / 10,
    fat: Math.round(it.fat * scale * 10) / 10,
    per100: it.per100 || undefined,
    source: 'template',
    conf: 'high',
  }));
  const rows = await addEntries({ date, time, items, note: `套餐：${template.name}` });
  const db = await openDb();
  const tx = rwTx(db, 'meal_templates');
  tx.objectStore('meal_templates').put({
    ...template,
    usageCount: (template.usageCount || 0) + 1,
    updatedAt: Date.now(),
  });
  await txDone(tx);
  return rows;
}

/* ---------------------------------------------------------------- 运动消耗 */

export async function addActivity(params: {
  date?: string;
  time?: string;
  name?: string;
  kcal: number;
  minutes?: number;
  steps?: number;
  auto?: 'steps' | 'workout';
  sessionId?: string;
}): Promise<ActivityEntry> {
  const db = await openDb();
  const row: ActivityEntry = {
    id: uid(),
    date: params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : ymdLocal(new Date()),
    time: params.time && /^\d{1,2}:\d{2}$/.test(params.time) ? String(params.time).padStart(5, '0') : hhmm(new Date()),
    name: String(params.name || '运动').slice(0, 30),
    kcal: Math.max(0, Math.round(Number(params.kcal) || 0)),
    minutes: Math.max(0, Math.round(Number(params.minutes) || 0)),
    steps: Math.max(0, Math.round(Number(params.steps) || 0)),
    auto: params.auto,
    sessionId: params.sessionId,
    createdAt: Date.now(),
  };
  const tx = rwTx(db, 'activities');
  tx.objectStore('activities').put(row);
  await txDone(tx);
  return row;
}

export async function upsertStepsActivity(date: string, steps: number, kcal: number): Promise<ActivityEntry> {
  const db = await openDb();
  const tx = rwTx(db, 'activities');
  const store = tx.objectStore('activities');
  const all = await reqDone<ActivityEntry[]>(store.getAll());
  const hit = all.find((a) => a.date === date && a.auto === 'steps');
  const row: ActivityEntry = {
    id: hit ? hit.id : uid(),
    date,
    time: hit ? hit.time : hhmm(new Date()),
    name: '步行·自动计步',
    kcal: Math.max(0, Math.round(Number(kcal) || 0)),
    minutes: 0,
    steps: Math.max(0, Math.round(Number(steps) || 0)),
    auto: 'steps',
    createdAt: hit ? hit.createdAt : Date.now(),
  };
  store.put(row);
  await txDone(tx);
  return row;
}

export async function clearStepsActivity(date: string): Promise<void> {
  const db = await openDb();
  const tx = rwTx(db, 'activities');
  const store = tx.objectStore('activities');
  const all = await reqDone<ActivityEntry[]>(store.getAll());
  all.filter((a) => a.date === date && a.auto === 'steps').forEach((a) => store.delete(a.id));
  await txDone(tx);
}

export async function activitiesBetween(from: string, to: string): Promise<ActivityEntry[]> {
  const db = await openDb();
  const tx = db.transaction('activities', 'readonly');
  const idx = tx.objectStore('activities').index('date');
  const rows = await reqDone<ActivityEntry[]>(idx.getAll(IDBKeyRange.bound(from, to)));
  return rows.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

export async function deleteActivity(id: string): Promise<void> {
  const db = await openDb();
  const tx = rwTx(db, 'activities');
  tx.objectStore('activities').delete(id);
  await txDone(tx);
}

/* -------------------------------------------------------------------- 体重 */

export async function addWeight(date: string, kg: number): Promise<void> {
  const db = await openDb();
  const tx = rwTx(db, 'weights');
  tx.objectStore('weights').put({ date, kg: Math.round(kg * 10) / 10, createdAt: Date.now() });
  await txDone(tx);
}

export async function deleteWeight(date: string): Promise<void> {
  const db = await openDb();
  const tx = rwTx(db, 'weights');
  tx.objectStore('weights').delete(date);
  await txDone(tx);
}

export async function weightSeries(limit = 90): Promise<WeightRecord[]> {
  const db = await openDb();
  const tx = db.transaction('weights', 'readonly');
  const rows = await reqDone<WeightRecord[]>(tx.objectStore('weights').getAll());
  return rows.sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-limit);
}

/* ---------------------------------------------------------------- 聊天记录 */

export async function addMessage(msg: Omit<ChatMessage, 'id'>): Promise<ChatMessage> {
  const db = await openDb();
  const tx = rwTx(db, 'messages');
  const row: Omit<ChatMessage, 'id'> = {
    role: msg.role,
    content: msg.content,
    ts: msg.ts || Date.now(),
    meta: msg.meta || null,
    ask: msg.ask ? 1 : 0,
  };
  const key = await reqDone<IDBValidKey>(tx.objectStore('messages').add(row));
  await txDone(tx);
  return { ...row, id: Number(key) };
}

export async function clearAsk(id: number): Promise<void> {
  const db = await openDb();
  const tx = rwTx(db, 'messages');
  const store = tx.objectStore('messages');
  const row = await reqDone<ChatMessage | undefined>(store.get(id));
  if (row) {
    row.ask = 0;
    store.put(row);
  }
  await txDone(tx);
}

export async function messagesSince(sinceTs: number, limit = 200): Promise<ChatMessage[]> {
  const db = await openDb();
  const tx = db.transaction('messages', 'readonly');
  const idx = tx.objectStore('messages').index('ts');
  const rows = await reqDone<ChatMessage[]>(idx.getAll(IDBKeyRange.lowerBound(sinceTs)));
  return rows.slice(-limit);
}

export async function messagesBefore(beforeTs: number, limit = 30): Promise<ChatMessage[]> {
  const db = await openDb();
  const tx = db.transaction('messages', 'readonly');
  const idx = tx.objectStore('messages').index('ts');
  const rows = await reqDone<ChatMessage[]>(idx.getAll(IDBKeyRange.upperBound(beforeTs, true)));
  return rows.slice(-limit);
}

export async function clearMessages(): Promise<void> {
  const db = await openDb();
  const tx = rwTx(db, 'messages');
  tx.objectStore('messages').clear();
  await txDone(tx);
}

/* ------------------------------------------------------------ 备份与清空 */

export async function exportAllData(): Promise<Record<string, unknown>> {
  const db = await openDb();
  const names = [
    'entries',
    'weights',
    'foods',
    'activities',
    'workouts',
    'workout_sessions',
    'workout_templates',
    'meal_templates',
    'custom_exercises',
  ];
  const out: Record<string, unknown> = {
    version: '2.0.0',
    exportedAt: new Date().toISOString(),
    profile: JSON.parse(localStorage.getItem('shike.profile') || 'null'),
  };
  for (const name of names) {
    if (!db.objectStoreNames.contains(name)) continue;
    const tx = db.transaction(name, 'readonly');
    out[name] = await reqDone(tx.objectStore(name).getAll());
  }
  return out;
}

export async function importAllData(payload: Record<string, unknown>): Promise<number> {
  const db = await openDb();
  const names = [
    'entries',
    'weights',
    'foods',
    'activities',
    'workouts',
    'workout_sessions',
    'workout_templates',
    'meal_templates',
    'custom_exercises',
  ];
  let count = 0;
  for (const name of names) {
    const rows = payload[name];
    if (!Array.isArray(rows) || !db.objectStoreNames.contains(name)) continue;
    const tx = rwTx(db, name);
    const store = tx.objectStore(name);
    for (const r of rows) {
      store.put(r);
      count++;
    }
    await txDone(tx);
  }
  if (payload.profile && typeof payload.profile === 'object') {
    localStorage.setItem('shike.profile', JSON.stringify(payload.profile));
  }
  cachedCustomFoods = null;
  invalidateFoodIndex();
  return count;
}

export async function clearAllData(): Promise<void> {
  const db = await openDb();
  const names = Array.from(db.objectStoreNames);
  const tx = rwTx(db, names);
  for (const n of names) tx.objectStore(n).clear();
  await txDone(tx);
  cachedCustomFoods = null;
  invalidateFoodIndex();
}
