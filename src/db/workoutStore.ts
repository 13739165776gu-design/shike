import { BUILTIN_EXERCISES } from '../data/exercises';
import { BUILTIN_TEMPLATES } from '../data/templates';
import type {
  Exercise,
  LegacyWorkout,
  MuscleGroup,
  SessionExercise,
  WorkoutSession,
  WorkoutSet,
  WorkoutTemplate,
} from '../types';
import { hhmm, openDb, reqDone, rwTx, txDone, uid } from './index';

/* ----------------------------------------------------- 训练草稿自动暂存 */

const LS_WORKOUT_DRAFT = 'shike.workout.draft';

export interface WorkoutDraftRecord {
  session: WorkoutSession;
  paused: boolean;
  savedAt: number;
}

export function loadWorkoutDraft(date: string): WorkoutDraftRecord | null {
  try {
    const raw = localStorage.getItem(LS_WORKOUT_DRAFT);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, WorkoutDraftRecord>;
    const rec = map?.[date];
    return rec && rec.session ? rec : null;
  } catch {
    return null;
  }
}

export function saveWorkoutDraft(session: WorkoutSession, paused = false): void {
  try {
    const raw = localStorage.getItem(LS_WORKOUT_DRAFT);
    const map: Record<string, WorkoutDraftRecord> = raw ? JSON.parse(raw) : {};
    map[session.date] = { session, paused, savedAt: Date.now() };
    // 只保留最近 7 条不同日期的草稿，避免占用过多空间
    const keys = Object.keys(map).sort().slice(-7);
    const pruned: Record<string, WorkoutDraftRecord> = {};
    for (const k of keys) pruned[k] = map[k];
    localStorage.setItem(LS_WORKOUT_DRAFT, JSON.stringify(pruned));
  } catch {
    // ignore quota errors
  }
}

export function clearWorkoutDraft(date: string): void {
  try {
    const raw = localStorage.getItem(LS_WORKOUT_DRAFT);
    if (!raw) return;
    const map = JSON.parse(raw) as Record<string, WorkoutDraftRecord>;
    if (map && date in map) {
      delete map[date];
      localStorage.setItem(LS_WORKOUT_DRAFT, JSON.stringify(map));
    }
  } catch {
    // ignore
  }
}

/* ------------------------------------------------------------ 力量指标计算 */

/** Epley 预估 1RM 公式（kg） */
export function estimate1RM(weight: number, reps: number): number {
  const w = Number(weight) || 0;
  const r = Math.max(0, Math.round(Number(reps) || 0));
  if (w <= 0 || r <= 0) return 0;
  if (r === 1) return Math.round(w * 10) / 10;
  return Math.round(w * (1 + r / 30) * 10) / 10;
}

/** 计算单次训练总容量（kg）与估算热量消耗 */
export function calcSessionMetrics(exercises: SessionExercise[], bodyWeightKg = 65): {
  totalVolume: number;
  doneSets: number;
  estKcal: number;
  parts: MuscleGroup[];
} {
  let totalVolume = 0;
  let doneSets = 0;
  const partSet = new Set<MuscleGroup>();

  for (const ex of exercises) {
    partSet.add(ex.muscle);
    for (const s of ex.sets) {
      if (!s.done) continue;
      doneSets += 1;
      if (ex.muscle !== '有氧') {
        totalVolume += Math.max(0, Number(s.weight) || 0) * Math.max(0, Number(s.reps) || 0);
      }
    }
  }
  // 每组力量训练（含组间恢复）约消耗 0.14 * 体重 kcal，有氧按分钟/组粗估
  const estKcal = Math.round(doneSets * Math.max(50, bodyWeightKg) * 0.14);
  return {
    totalVolume: Math.round(totalVolume),
    doneSets,
    estKcal,
    parts: [...partSet],
  };
}

/* ------------------------------------------------------------ 动作库 */

export async function listExercises(): Promise<Exercise[]> {
  const db = await openDb();
  let custom: Exercise[] = [];
  if (db.objectStoreNames.contains('custom_exercises')) {
    const tx = db.transaction('custom_exercises', 'readonly');
    custom = await reqDone<Exercise[]>(tx.objectStore('custom_exercises').getAll());
  }
  return [...custom, ...BUILTIN_EXERCISES];
}

export async function addCustomExercise(params: {
  name: string;
  muscle: MuscleGroup;
  equipment?: Exercise['equipment'];
}): Promise<Exercise> {
  const ex: Exercise = {
    id: 'ex-custom-' + uid().slice(0, 8),
    name: params.name.trim().slice(0, 30),
    muscle: params.muscle,
    equipment: params.equipment || '器械',
    custom: true,
  };
  const db = await openDb();
  const tx = rwTx(db, 'custom_exercises');
  tx.objectStore('custom_exercises').put(ex);
  await txDone(tx);
  return ex;
}

export function matchExerciseByName(name: string, all: Exercise[]): Exercise | null {
  const q = String(name || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!q) return null;
  for (const ex of all) {
    if (ex.name.toLowerCase() === q) return ex;
    if ((ex.aliases || []).some((a) => a.toLowerCase() === q)) return ex;
  }
  for (const ex of all) {
    if (ex.name.toLowerCase().includes(q) || q.includes(ex.name.toLowerCase())) return ex;
    if ((ex.aliases || []).some((a) => q.includes(a.toLowerCase()) || a.toLowerCase().includes(q))) return ex;
  }
  return null;
}

/* ------------------------------------------------------------ 训练模板 */

export async function listTemplates(): Promise<WorkoutTemplate[]> {
  const db = await openDb();
  let custom: WorkoutTemplate[] = [];
  if (db.objectStoreNames.contains('workout_templates')) {
    const tx = db.transaction('workout_templates', 'readonly');
    custom = await reqDone<WorkoutTemplate[]>(tx.objectStore('workout_templates').getAll());
  }
  const customMap = new Map(custom.map((t) => [t.id, t]));
  const merged = BUILTIN_TEMPLATES.map((b) => customMap.get(b.id) || b);
  const extras = custom.filter((c) => !BUILTIN_TEMPLATES.some((b) => b.id === c.id));
  return [...extras, ...merged];
}

export async function saveTemplate(tpl: WorkoutTemplate): Promise<WorkoutTemplate> {
  const db = await openDb();
  const next = { ...tpl, id: tpl.id || 'tpl-' + uid().slice(0, 8), updatedAt: Date.now() };
  const tx = rwTx(db, 'workout_templates');
  tx.objectStore('workout_templates').put(next);
  await txDone(tx);
  return next;
}

export async function deleteTemplate(id: string): Promise<void> {
  const db = await openDb();
  const tx = rwTx(db, 'workout_templates');
  tx.objectStore('workout_templates').delete(id);
  await txDone(tx);
}

/* ------------------------------------------------------ 力量训练课 CRUD */

export async function sessionsBetween(from: string, to: string): Promise<WorkoutSession[]> {
  const db = await openDb();
  if (!db.objectStoreNames.contains('workout_sessions')) return [];
  const tx = db.transaction('workout_sessions', 'readonly');
  const idx = tx.objectStore('workout_sessions').index('date');
  const rows = await reqDone<WorkoutSession[]>(idx.getAll(IDBKeyRange.bound(from, to)));
  return rows.sort((a, b) => (a.date === b.date ? (a.createdAt || 0) - (b.createdAt || 0) : a.date.localeCompare(b.date)));
}

export async function allSessions(): Promise<WorkoutSession[]> {
  const db = await openDb();
  if (!db.objectStoreNames.contains('workout_sessions')) return [];
  const tx = db.transaction('workout_sessions', 'readonly');
  const rows = await reqDone<WorkoutSession[]>(tx.objectStore('workout_sessions').getAll());
  return rows.sort((a, b) => (a.date === b.date ? (a.createdAt || 0) - (b.createdAt || 0) : a.date.localeCompare(b.date)));
}

export async function saveSession(session: WorkoutSession, bodyWeightKg = 65): Promise<WorkoutSession> {
  const metrics = calcSessionMetrics(session.exercises, bodyWeightKg);
  const parts = session.parts.length ? session.parts : metrics.parts;
  const now = Date.now();
  const next: WorkoutSession = {
    ...session,
    id: session.id || uid(),
    parts,
    totalVolume: metrics.totalVolume,
    estKcal: metrics.estKcal,
    createdAt: session.createdAt || now,
    updatedAt: now,
  };

  const db = await openDb();
  const tx = rwTx(db, ['workout_sessions', 'workouts']);
  tx.objectStore('workout_sessions').put(next);
  // 同步写入旧 workouts 汇总表，保持月历与旧数据视角完全一致
  if (parts.length) {
    const legacy: LegacyWorkout = {
      date: next.date,
      kind: 'train',
      parts: parts.slice(0, 8),
      note: next.templateName || next.note || '',
      updatedAt: now,
    };
    tx.objectStore('workouts').put(legacy);
  }
  await txDone(tx);
  return next;
}

export async function deleteSession(id: string): Promise<void> {
  const db = await openDb();
  const tx = rwTx(db, 'workout_sessions');
  tx.objectStore('workout_sessions').delete(id);
  await txDone(tx);
}

/** 查某个动作最近一次历史完成记录（用于自动回填重量与次数 + PR 判断） */
export async function getExerciseHistory(
  exerciseId: string,
  excludeSessionId?: string
): Promise<{
  lastSets: WorkoutSet[];
  best1RM: number;
  points: Array<{ date: string; best1RM: number; volume: number; maxWeight: number }>;
}> {
  const sessions = await allSessions();
  let lastSets: WorkoutSet[] = [];
  let best1RM = 0;
  const points: Array<{ date: string; best1RM: number; volume: number; maxWeight: number }> = [];

  for (const s of sessions) {
    if (excludeSessionId && s.id === excludeSessionId) continue;
    for (const ex of s.exercises) {
      if (ex.exerciseId !== exerciseId) continue;
      const done = ex.sets.filter((st) => st.done && st.reps > 0);
      if (!done.length) continue;
      lastSets = done;
      let day1RM = 0;
      let dayVol = 0;
      let dayMaxW = 0;
      for (const st of done) {
        const rm = estimate1RM(st.weight, st.reps);
        if (rm > day1RM) day1RM = rm;
        if (st.weight > dayMaxW) dayMaxW = st.weight;
        dayVol += st.weight * st.reps;
      }
      if (day1RM > best1RM) best1RM = day1RM;
      points.push({ date: s.date, best1RM: day1RM, volume: Math.round(dayVol), maxWeight: dayMaxW });
    }
  }
  return { lastSets, best1RM, points };
}

/** 递减组自动降重推荐：降低 25% 并对齐到常见器械/哑铃重量刻度 */
export function calcDropWeight(weight: number): number {
  const w = Number(weight) || 0;
  if (w <= 0) return 0;
  const raw = w * 0.75;
  if (w >= 10) return Math.max(2.5, Math.round(raw / 2.5) * 2.5);
  return Math.max(1, Math.round(raw));
}

/** 从历史训练课一键复用：完整保留上次各动作的重量、次数与递减组结构 */
export async function createSessionFromHistory(
  past: WorkoutSession,
  date: string
): Promise<WorkoutSession> {
  const exercises: SessionExercise[] = [];
  for (const ex of past.exercises) {
    // 优先取该动作在全库最近一次的真实完成记录，若无则回落到 past 里记录的组数
    const hist = await getExerciseHistory(ex.exerciseId);
    const sourceSets = hist.lastSets.length ? hist.lastSets : ex.sets;
    const targetCount = Math.max(sourceSets.length, ex.muscle === '有氧' ? 1 : 4);
    const sets: WorkoutSet[] = Array.from({ length: targetCount }, (_, idx) => {
      const ref = sourceSets[idx] || sourceSets[sourceSets.length - 1];
      return {
        id: uid(),
        weight: ref ? ref.weight : 0,
        reps: ref ? ref.reps : ex.muscle === '有氧' ? 30 : 10,
        isDrop: idx < sourceSets.length ? Boolean(sourceSets[idx].isDrop) : false,
        done: false,
      };
    });
    exercises.push({
      exerciseId: ex.exerciseId,
      name: ex.name,
      muscle: ex.muscle,
      restSec: ex.restSec || 90,
      sets,
    });
  }
  return {
    id: uid(),
    date,
    startTime: hhmm(new Date()),
    templateId: past.templateId,
    templateName: past.templateName ? `${past.templateName.replace(/（复用）$/, '')}` : `复用 · ${past.parts.join('·')}`,
    parts: [...past.parts],
    warmupsDone: [],
    exercises,
    totalVolume: 0,
    estKcal: 0,
    note: '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

/** 获取最近可复用的历史训练课（按时间倒序，过滤空动作） */
export async function recentReusableSessions(limit = 8): Promise<WorkoutSession[]> {
  const list = await allSessions();
  return list
    .filter((s) => s.exercises && s.exercises.length > 0)
    .reverse()
    .slice(0, limit);
}

/** 从模板快速生成一节新训练，并自动回填每个动作的历史重量/次数 */
export async function createSessionFromTemplate(
  tpl: WorkoutTemplate,
  date: string
): Promise<WorkoutSession> {
  const exercises: SessionExercise[] = [];
  for (const item of tpl.exercises) {
    const hist = await getExerciseHistory(item.exerciseId);
    const setCount = item.muscle === '有氧' ? item.defaultSets : Math.max(4, item.defaultSets, hist.lastSets.length);
    const sets: WorkoutSet[] = Array.from({ length: setCount }, (_, idx) => {
      const prev = hist.lastSets[idx] || hist.lastSets[hist.lastSets.length - 1];
      return {
        id: uid(),
        weight: prev ? prev.weight : 0,
        reps: prev ? prev.reps : item.defaultReps,
        isDrop: idx < hist.lastSets.length ? Boolean(hist.lastSets[idx].isDrop) : false,
        done: false,
      };
    });
    exercises.push({
      exerciseId: item.exerciseId,
      name: item.name,
      muscle: item.muscle,
      restSec: item.restSec || 90,
      sets,
    });
  }
  return {
    id: uid(),
    date,
    startTime: hhmm(new Date()),
    templateId: tpl.id,
    templateName: tpl.name,
    parts: [...tpl.parts],
    warmupsDone: [],
    exercises,
    totalVolume: 0,
    estKcal: 0,
    note: '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

/* -------------------------------------------------- 兼容旧 workouts 标记表 */

export async function legacyWorkoutOf(date: string): Promise<LegacyWorkout | null> {
  const db = await openDb();
  const tx = db.transaction('workouts', 'readonly');
  const row = await reqDone<LegacyWorkout | undefined>(tx.objectStore('workouts').get(date));
  return row || null;
}

export async function legacyWorkoutsBetween(from: string, to: string): Promise<LegacyWorkout[]> {
  const db = await openDb();
  const tx = db.transaction('workouts', 'readonly');
  const idx = tx.objectStore('workouts').index('date');
  const rows = await reqDone<LegacyWorkout[]>(idx.getAll(IDBKeyRange.bound(from, to)));
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

export async function saveLegacyWorkout(params: {
  date: string;
  kind: 'train' | 'rest';
  parts?: string[];
  note?: string;
}): Promise<LegacyWorkout> {
  const row: LegacyWorkout = {
    date: params.date,
    kind: params.kind === 'rest' ? 'rest' : 'train',
    parts: params.kind === 'rest' ? [] : [...new Set((params.parts || []).filter(Boolean))].slice(0, 8),
    note: String(params.note || '').slice(0, 80),
    updatedAt: Date.now(),
  };
  const db = await openDb();
  const tx = rwTx(db, 'workouts');
  tx.objectStore('workouts').put(row);
  await txDone(tx);
  return row;
}

export async function deleteLegacyWorkout(date: string): Promise<void> {
  const db = await openDb();
  const tx = rwTx(db, 'workouts');
  tx.objectStore('workouts').delete(date);
  await txDone(tx);
}

/** 判定某一天是否为训练日（含力量训练课或旧版 train 标记） */
export async function isTrainingDay(date: string): Promise<{ isTrain: boolean; parts: string[]; totalVolume: number }> {
  const [sessions, legacy] = await Promise.all([sessionsBetween(date, date), legacyWorkoutOf(date)]);
  if (sessions.length > 0) {
    const parts = [...new Set(sessions.flatMap((s) => s.parts))];
    const totalVolume = sessions.reduce((a, s) => a + (s.totalVolume || 0), 0);
    return { isTrain: true, parts, totalVolume };
  }
  if (legacy && legacy.kind === 'train') {
    return { isTrain: true, parts: legacy.parts || [], totalVolume: 0 };
  }
  return { isTrain: false, parts: [], totalVolume: 0 };
}
