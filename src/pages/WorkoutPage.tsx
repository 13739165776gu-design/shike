import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Flame,
  Plus,
  Search,
  Sparkles,
  Trash2,
  TrendingDown,
  Trophy,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { MUSCLE_GROUPS } from '../data/exercises';
import { getWarmupsForParts } from '../data/warmups';
import { hhmm, uid } from '../db';
import { loadProfile, loadSettings } from '../db/settingsStore';
import { triggerHaptic } from '../services/haptics';
import {
  addCustomExercise,
  calcDropWeight,
  calcSessionMetrics,
  clearWorkoutDraft,
  createSessionFromHistory,
  createSessionFromTemplate,
  deleteSession,
  estimate1RM,
  getExerciseHistory,
  legacyWorkoutOf,
  listExercises,
  listTemplates,
  loadWorkoutDraft,
  recentReusableSessions,
  saveLegacyWorkout,
  saveSession,
  saveWorkoutDraft,
  sessionsBetween,
  type WorkoutDraftRecord,
} from '../db/workoutStore';
import type {
  Exercise,
  LegacyWorkout,
  MuscleGroup,
  SessionExercise,
  WorkoutSession,
  WorkoutTemplate,
} from '../types';

interface WorkoutPageProps {
  date: string;
  onStartRest: (seconds: number, label: string) => void;
  onDataChanged: () => void;
  onCelebrate: (label: string, tone?: 'accent' | 'gold') => void;
  onToast: (msg: string) => void;
}

export function WorkoutPage({ date, onStartRest, onDataChanged, onCelebrate, onToast }: WorkoutPageProps) {
  const [templates, setTemplates] = useState<WorkoutTemplate[]>([]);
  const [catalog, setCatalog] = useState<Exercise[]>([]);
  const [sessions, setSessions] = useState<WorkoutSession[]>([]);
  const [pastSessions, setPastSessions] = useState<WorkoutSession[]>([]);
  const [legacy, setLegacy] = useState<LegacyWorkout | null>(null);
  const [active, setActive] = useState<WorkoutSession | null>(null);
  const [pausedDraft, setPausedDraft] = useState<WorkoutDraftRecord | null>(null);
  const [best1RMMap, setBest1RMMap] = useState<Record<string, number>>({});
  const [warmupOpen, setWarmupOpen] = useState(true);

  // 动作库选择弹层
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMuscle, setPickerMuscle] = useState<MuscleGroup | '全部'>('全部');
  const [pickerEquip, setPickerEquip] = useState<'全部' | '自重' | '器械' | '绳索' | '哑铃' | '杠铃' | '递减推荐'>('全部');
  const [pickerQuery, setPickerQuery] = useState('');
  const [newExName, setNewExName] = useState('');
  const [newExMuscle, setNewExMuscle] = useState<MuscleGroup>('胸');

  const profile = loadProfile();
  const settings = loadSettings();

  const catalogMap = useMemo(() => new Map(catalog.map((e) => [e.id, e])), [catalog]);

  async function reload() {
    const [tpls, exs, daySessions, leg, reusable] = await Promise.all([
      listTemplates(),
      listExercises(),
      sessionsBetween(date, date),
      legacyWorkoutOf(date),
      recentReusableSessions(8),
    ]);
    setTemplates(tpls);
    setCatalog(exs);
    setSessions(daySessions);
    setLegacy(leg);
    setPastSessions(reusable);
  }

  useEffect(() => {
    reload();
    const draft = loadWorkoutDraft(date);
    if (draft && !draft.paused) {
      setActive(draft.session);
      setPausedDraft(null);
    } else if (draft && draft.paused) {
      setActive(null);
      setPausedDraft(draft);
    } else {
      setActive(null);
      setPausedDraft(null);
    }
  }, [date]);

  // 只要处于编辑中的训练课有任何变动，立即同步暂存到 localStorage，防止切 Tab / 误退出 / 杀后台丢数据
  useEffect(() => {
    if (!active) return;
    saveWorkoutDraft(active, false);
  }, [active]);

  // 加载当前训练课中每个动作的历史最佳 1RM 用于 PR 徽章
  useEffect(() => {
    if (!active) return;
    let alive = true;
    (async () => {
      const map: Record<string, number> = {};
      for (const ex of active.exercises) {
        const h = await getExerciseHistory(ex.exerciseId, active.id);
        map[ex.exerciseId] = h.best1RM;
      }
      if (alive) setBest1RMMap(map);
    })();
    return () => {
      alive = false;
    };
  }, [active?.id, active?.exercises.length]);

  const activeParts = useMemo(() => {
    if (!active) return [];
    const set = new Set<string>(active.parts);
    active.exercises.forEach((e) => set.add(e.muscle));
    return [...set];
  }, [active]);

  const warmups = useMemo(() => getWarmupsForParts(activeParts), [activeParts]);

  const activeMetrics = useMemo(
    () => (active ? calcSessionMetrics(active.exercises, profile.weight) : null),
    [active, profile.weight]
  );

  async function startFromTemplate(tpl: WorkoutTemplate) {
    const s = await createSessionFromTemplate(tpl, date);
    setActive(s);
    setPausedDraft(null);
    setWarmupOpen(true);
    onToast(`已加载「${tpl.name}」并回填历史重量（默认 4 组）`);
  }

  async function startFromHistory(past: WorkoutSession) {
    const s = await createSessionFromHistory(past, date);
    setActive(s);
    setPausedDraft(null);
    setWarmupOpen(true);
    onToast(`已复用 ${past.date} 训练计划，保留上次重量与次数`);
  }

  function startBlank(parts: MuscleGroup[] = []) {
    const s: WorkoutSession = {
      id: uid(),
      date,
      startTime: hhmm(new Date()),
      templateName: parts.length ? `自由训练 · ${parts.join('·')}` : '自由力量训练',
      parts,
      warmupsDone: [],
      exercises: [],
      totalVolume: 0,
      estKcal: 0,
      note: '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    setActive(s);
    setWarmupOpen(true);
    if (!parts.length) setPickerOpen(true);
  }

  async function markRestDay() {
    await saveLegacyWorkout({ date, kind: 'rest', parts: [], note: '主动恢复休息' });
    await reload();
    onDataChanged();
    onToast('已标记今日为休息日，饮食目标自动切回休息日');
  }

  async function addExerciseToActive(ex: Exercise) {
    if (!active) return;
    const hist = await getExerciseHistory(ex.id, active.id);
    const defaultCount = ex.isCardio ? 1 : Math.max(4, hist.lastSets.length);
    const sets = Array.from({ length: defaultCount }, (_, idx) => {
      const prev = hist.lastSets[idx] || hist.lastSets[hist.lastSets.length - 1];
      return {
        id: uid(),
        weight: prev ? prev.weight : 0,
        reps: prev ? prev.reps : ex.isCardio ? 30 : 10,
        isDrop: idx < hist.lastSets.length ? Boolean(hist.lastSets[idx].isDrop) : false,
        done: false,
      };
    });
    const nextEx: SessionExercise = {
      exerciseId: ex.id,
      name: ex.name,
      muscle: ex.muscle,
      restSec: settings.defaultRestSec || 90,
      sets,
    };
    const nextParts = active.parts.includes(ex.muscle) ? active.parts : [...active.parts, ex.muscle];
    setActive({ ...active, parts: nextParts, exercises: [...active.exercises, nextEx] });
    setBest1RMMap((m) => ({ ...m, [ex.id]: hist.best1RM }));
    setPickerOpen(false);
    onToast(`已添加 ${ex.name}（默认 ${defaultCount} 组${hist.lastSets.length ? ' · 已回填上次数据' : ''}）`);
  }

  function updateSet(exIdx: number, setIdx: number, patch: Partial<{ weight: number; reps: number; done: boolean; isDrop: boolean }>) {
    if (!active) return;
    const exList = active.exercises.map((ex, i) => {
      if (i !== exIdx) return ex;
      const sets = ex.sets.map((s, j) => {
        if (j !== setIdx) return s;
        const next = { ...s, ...patch };
        if (patch.done && !s.done) {
          next.ts = Date.now();
          const cur1RM = estimate1RM(next.weight, next.reps);
          const prevBest = best1RMMap[ex.exerciseId] || 0;
          next.isPR = prevBest > 0 && cur1RM > prevBest;
          if (next.isPR) {
            onCelebrate(`新 PR！${ex.name} 1RM ${cur1RM}kg`, 'gold');
          } else {
            triggerHaptic('check');
          }
          // 如果紧接着下一组是递减组，不启动组间休息（递减组要求无间歇降重续做）
          const nextSet = ex.sets[setIdx + 1];
          if (nextSet && nextSet.isDrop && !nextSet.done) {
            onToast('马上降重，无间歇接下一递减组！');
          } else {
            onStartRest(ex.restSec || settings.defaultRestSec || 90, ex.name);
          }
        }
        return next;
      });
      return { ...ex, sets };
    });
    setActive({ ...active, exercises: exList });
  }

  function addSet(exIdx: number, asDrop = false) {
    if (!active) return;
    const exList = active.exercises.map((ex, i) => {
      if (i !== exIdx) return ex;
      const last = ex.sets[ex.sets.length - 1];
      const baseW = last?.weight || 0;
      const nextWeight = asDrop ? calcDropWeight(baseW) : baseW;
      return {
        ...ex,
        sets: [
          ...ex.sets,
          { id: uid(), weight: nextWeight, reps: last?.reps || 10, isDrop: asDrop, done: false },
        ],
      };
    });
    setActive({ ...active, exercises: exList });
    if (asDrop) onToast('已加递减组（自动降重约 25%，力竭后无间歇续做）');
  }

  function removeSet(exIdx: number, setIdx: number) {
    if (!active) return;
    const exList = active.exercises.map((ex, i) =>
      i !== exIdx ? ex : { ...ex, sets: ex.sets.filter((_, j) => j !== setIdx) }
    );
    setActive({ ...active, exercises: exList });
  }

  function removeExercise(exIdx: number) {
    if (!active) return;
    setActive({ ...active, exercises: active.exercises.filter((_, i) => i !== exIdx) });
  }

  function toggleWarmup(id: string) {
    if (!active) return;
    const has = active.warmupsDone.includes(id);
    setActive({
      ...active,
      warmupsDone: has ? active.warmupsDone.filter((x) => x !== id) : [...active.warmupsDone, id],
    });
  }

  function handlePauseWorkout() {
    if (!active) return;
    saveWorkoutDraft(active, true);
    setPausedDraft({ session: active, paused: true, savedAt: Date.now() });
    setActive(null);
    onToast('已自动暂存草稿，随时可继续训练');
  }

  function handleResumeDraft() {
    if (!pausedDraft) return;
    setActive(pausedDraft.session);
    setPausedDraft(null);
    saveWorkoutDraft(pausedDraft.session, false);
  }

  function handleDiscardDraft() {
    clearWorkoutDraft(date);
    setPausedDraft(null);
    onToast('已放弃未保存草稿');
  }

  async function finishAndSave() {
    if (!active) return;
    if (!active.exercises.length) {
      onToast('请至少添加一个训练动作');
      return;
    }
    const saved = await saveSession({ ...active, endTime: hhmm(new Date()) }, profile.weight);
    clearWorkoutDraft(date);
    setPausedDraft(null);
    setActive(null);
    await reload();
    onDataChanged();
    onCelebrate(`训练完成 · 容量 ${saved.totalVolume} kg`);
  }

  async function handleDeleteSession(id: string) {
    await deleteSession(id);
    await reload();
    onDataChanged();
    onToast('已删除该条训练记录');
  }

  async function handleCreateCustomExercise() {
    if (!newExName.trim()) return;
    const created = await addCustomExercise({ name: newExName.trim(), muscle: newExMuscle });
    setCatalog((c) => [created, ...c]);
    setNewExName('');
    await addExerciseToActive(created);
  }

  const filteredCatalog = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    return catalog.filter((ex) => {
      if (pickerMuscle !== '全部' && ex.muscle !== pickerMuscle) return false;
      if (pickerEquip === '递减推荐' && !ex.dropSetFriendly) return false;
      if (pickerEquip !== '全部' && pickerEquip !== '递减推荐' && ex.equipment !== pickerEquip) return false;
      if (!q) return true;
      return (
        ex.name.toLowerCase().includes(q) ||
        ex.muscle.includes(q) ||
        ex.equipment.includes(q) ||
        (ex.aliases || []).some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [catalog, pickerMuscle, pickerEquip, pickerQuery]);

  /* ------------------------------------------------ 正在进行中的训练视图 */
  if (active) {
    return (
      <div className="page">
        <div className="card" style={{ marginTop: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 16, fontWeight: 700 }}>{active.templateName || '力量训练'}</div>
              <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 2 }}>
                {date} · 已完成 {activeMetrics?.doneSets || 0} 组 · 总容量 {activeMetrics?.totalVolume || 0} kg · 约消耗{' '}
                {activeMetrics?.estKcal || 0} kcal
              </div>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handlePauseWorkout}>
              暂退
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={finishAndSave}>
              完成保存
            </button>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
            {MUSCLE_GROUPS.map((m) => {
              const on = activeParts.includes(m);
              return (
                <button
                  key={m}
                  type="button"
                  className={`pill ${on ? 'active' : ''}`}
                  onClick={() => {
                    const next = active.parts.includes(m)
                      ? active.parts.filter((x) => x !== m)
                      : [...active.parts, m];
                    setActive({ ...active, parts: next });
                  }}
                >
                  {m}
                </button>
              );
            })}
          </div>
        </div>

        {/* 热身动作推荐卡片 */}
        {warmups.length > 0 && (
          <div className="card">
            <button
              type="button"
              style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%' }}
              onClick={() => setWarmupOpen((o) => !o)}
            >
              <Flame size={16} style={{ color: 'var(--wk-orange)' }} />
              <span style={{ fontWeight: 600, fontSize: 13.5 }}>
                今日热身推荐（针对 {activeParts.join('·')}）
              </span>
              <span className="pill orange" style={{ marginLeft: 4 }}>
                {active.warmupsDone.length}/{warmups.length}
              </span>
              <span className="sp" />
              {warmupOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
            {warmupOpen && (
              <div style={{ marginTop: 8 }}>
                {warmups.map((w) => {
                  const done = active.warmupsDone.includes(w.id);
                  return (
                    <div key={w.id} className="warmup-item" onClick={() => toggleWarmup(w.id)}>
                      <button type="button" className={`set-check ${done ? 'done' : ''}`} style={{ width: 24, height: 24, flexShrink: 0, marginTop: 2 }}>
                        {done && <Check size={14} />}
                      </button>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 13, fontWeight: 500, textDecoration: done ? 'line-through' : 'none', opacity: done ? 0.6 : 1 }}>
                          {w.name} <span style={{ color: 'var(--accent-ink)', fontSize: 11.5 }}>· {w.setsReps}</span>
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 2 }}>{w.tip}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 动作与组数列表 */}
        {active.exercises.map((ex, exIdx) => {
          const prevBest = best1RMMap[ex.exerciseId] || 0;
          const exMeta = catalogMap.get(ex.exerciseId);
          const dropFriendly = Boolean(exMeta?.dropSetFriendly);
          const curMax1RM = Math.max(
            0,
            ...ex.sets.filter((s) => s.done).map((s) => estimate1RM(s.weight, s.reps))
          );
          let normalIdx = 0;
          return (
            <div key={`${ex.exerciseId}-${exIdx}`} className="ex-card">
              <div className="ex-head">
                <span className="pill active">{ex.muscle}</span>
                <h3 style={{ flex: 1, minWidth: 0 }}>{ex.name}</h3>
                {dropFriendly && (
                  <span className="pill orange" style={{ fontSize: 10.5 }}>
                    适合递减
                  </span>
                )}
                {curMax1RM > 0 && (
                  <span className="pill" style={{ fontSize: 11 }}>
                    1RM {curMax1RM}kg
                  </span>
                )}
                <button
                  type="button"
                  style={{ color: 'var(--ink-3)', padding: 4 }}
                  onClick={() => removeExercise(exIdx)}
                  aria-label="删除动作"
                >
                  <Trash2 size={15} />
                </button>
              </div>
              {(prevBest > 0 || dropFriendly) && (
                <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginBottom: 8 }}>
                  {prevBest > 0 ? `历史最佳 1RM：${prevBest} kg` : '新动作'}
                  {dropFriendly ? ' · 最后一组力竭后可点「+ 递减组」降重 25% 无间歇续做' : ''}
                </div>
              )}

              <div className="set-grid-head">
                <span>组</span>
                <span>{ex.muscle === '有氧' ? '速度/阻' : '重量 (kg)'}</span>
                <span>{ex.muscle === '有氧' ? '时长 (分)' : '次数'}</span>
                <span>完成</span>
                <span />
              </div>

              {ex.sets.map((s, setIdx) => {
                if (!s.isDrop) normalIdx += 1;
                return (
                  <div key={s.id} className={`set-row ${s.done ? 'done' : ''} ${s.isDrop ? 'drop' : ''}`}>
                    <button
                      type="button"
                      className="set-num"
                      title="点击切换正式组 / 递减组"
                      onClick={() => updateSet(exIdx, setIdx, { isDrop: !s.isDrop })}
                    >
                      {s.isDrop ? (
                        <span className="pill orange" style={{ padding: '1px 5px', fontSize: 10.5 }}>
                          降
                        </span>
                      ) : (
                        normalIdx
                      )}
                      {s.isPR && (
                        <span className="pr-trophy" style={{ marginLeft: 2 }}>
                          <Trophy size={12} />
                        </span>
                      )}
                    </button>
                    <input
                      className="set-input"
                      type="number"
                      inputMode="decimal"
                      step="0.5"
                      value={s.weight || ''}
                      placeholder="0"
                      onChange={(e) => updateSet(exIdx, setIdx, { weight: parseFloat(e.target.value) || 0 })}
                    />
                    <input
                      className="set-input"
                      type="number"
                      inputMode="numeric"
                      value={s.reps || ''}
                      placeholder="10"
                      onChange={(e) => updateSet(exIdx, setIdx, { reps: parseInt(e.target.value, 10) || 0 })}
                    />
                    <button
                      type="button"
                      className={`set-check ${s.done ? 'done' : ''}`}
                      onClick={() => updateSet(exIdx, setIdx, { done: !s.done })}
                    >
                      <Check size={16} />
                    </button>
                    <button
                      type="button"
                      style={{ color: 'var(--ink-3)', textAlign: 'center' }}
                      onClick={() => removeSet(exIdx, setIdx)}
                    >
                      <X size={14} />
                    </button>
                  </div>
                );
              })}

              <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-soft btn-sm" style={{ flex: 1 }} onClick={() => addSet(exIdx, false)}>
                  <Plus size={14} /> 加一组
                </button>
                {dropFriendly && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ background: 'var(--wk-orange-soft)', color: 'var(--wk-orange)' }}
                    onClick={() => addSet(exIdx, true)}
                  >
                    <TrendingDown size={14} /> + 递减组
                  </button>
                )}
              </div>
            </div>
          );
        })}

        <div style={{ margin: '14px 14px 0', display: 'flex', gap: 10 }}>
          <button type="button" className="btn btn-soft btn-block" onClick={() => setPickerOpen(true)}>
            <Plus size={16} /> 从动作库添加动作
          </button>
        </div>

        {/* 动作库选择弹层 */}
        {pickerOpen && (
          <>
            <div className="scrim" onClick={() => setPickerOpen(false)} />
            <div className="sheet">
              <div className="sheet-head">
                <Search size={17} style={{ color: 'var(--ink-3)' }} />
                <input
                  className="input"
                  style={{ border: 0, background: 'transparent', padding: 4 }}
                  placeholder="搜索动作名，如 卧推、深蹲、划船..."
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  autoFocus
                />
                <button type="button" onClick={() => setPickerOpen(false)}>
                  <X size={20} />
                </button>
              </div>
              <div style={{ display: 'flex', gap: 6, padding: '8px 14px 4px', overflowX: 'auto', background: 'var(--card)' }}>
                {(['全部', ...MUSCLE_GROUPS] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`pill ${pickerMuscle === m ? 'active' : ''}`}
                    onClick={() => setPickerMuscle(m)}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 6, padding: '4px 14px 9px', overflowX: 'auto', background: 'var(--card)', borderBottom: '1px solid var(--line)' }}>
                {(['全部', '器械', '自重', '绳索', '哑铃', '杠铃', '递减推荐'] as const).map((eq) => (
                  <button
                    key={eq}
                    type="button"
                    className={`pill ${pickerEquip === eq ? (eq === '递减推荐' ? 'orange' : 'active') : ''}`}
                    style={{ fontSize: 11 }}
                    onClick={() => setPickerEquip(eq)}
                  >
                    {eq === '器械' ? '固定器械' : eq === '自重' ? '徒手自重' : eq}
                  </button>
                ))}
              </div>
              <div className="sheet-body">
                {filteredCatalog.map((ex) => (
                  <button
                    key={ex.id}
                    type="button"
                    onClick={() => addExerciseToActive(ex)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      width: '100%',
                      padding: '11px 12px',
                      marginBottom: 6,
                      borderRadius: 13,
                      background: 'var(--card)',
                      border: '1px solid var(--line)',
                      textAlign: 'left',
                    }}
                  >
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 500, display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span>{ex.name}</span>
                        {ex.dropSetFriendly && (
                          <span className="pill orange" style={{ fontSize: 10, padding: '1px 6px' }}>
                            递减
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>
                        {ex.muscle} · {ex.equipment}
                      </div>
                    </div>
                    <Plus size={16} style={{ color: 'var(--accent)' }} />
                  </button>
                ))}
                {/* 自定义动作 */}
                <div className="card" style={{ margin: '12px 0 0' }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8 }}>没找到？新建自定义动作</div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      className="input"
                      placeholder="输入动作名称"
                      value={newExName}
                      onChange={(e) => setNewExName(e.target.value)}
                    />
                    <select
                      className="input"
                      style={{ width: 92 }}
                      value={newExMuscle}
                      onChange={(e) => setNewExMuscle(e.target.value as MuscleGroup)}
                    >
                      {MUSCLE_GROUPS.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm btn-block"
                    style={{ marginTop: 8 }}
                    onClick={handleCreateCustomExercise}
                  >
                    添加并加入本次训练
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    );
  }

  /* --------------------------------------------------- 训练首页（模板与记录） */
  return (
    <div className="page">
      <div className="card" style={{ marginTop: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div>
            <h1 style={{ fontSize: 18, fontWeight: 700 }}>力量训练 · {date}</h1>
            <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 2 }}>
              选模板自动带出上次重量与热身方案，或直接点底部 + 用 AI 语音/文字说出来
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={() => startBlank()}>
            <Plus size={16} /> 开始自由训练
          </button>
          <button type="button" className="btn btn-ghost" onClick={markRestDay}>
            {legacy?.kind === 'rest' ? '已标休息日' : '标记休息日'}
          </button>
        </div>
      </div>

      {/* 未保存训练草稿恢复提示条 */}
      {pausedDraft && (() => {
        const m = calcSessionMetrics(pausedDraft.session.exercises, profile.weight);
        return (
          <div className="card" style={{ borderColor: 'var(--accent)', background: 'var(--accent-soft)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--accent-ink)' }}>
                  有未保存的训练草稿：{pausedDraft.session.templateName || '自由力量训练'}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-2)', marginTop: 2 }}>
                  已暂存 {pausedDraft.session.exercises.length} 个动作 · 已完成 {m.doneSets} 组 · 容量 {m.totalVolume} kg
                </div>
              </div>
              <button type="button" className="btn btn-primary btn-sm" onClick={handleResumeDraft}>
                继续训练
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleDiscardDraft}>
                放弃
              </button>
            </div>
          </div>
        );
      })()}

      {/* 今日已完成训练 */}
      {sessions.length > 0 && (
        <>
          <div className="section-head">
            <h2>当日训练记录</h2>
            <span>{sessions.length} 节</span>
          </div>
          {sessions.map((s) => (
            <div key={s.id} className="card">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="pill active">{s.parts.join('·') || '训练'}</span>
                <b style={{ fontSize: 14 }}>{s.templateName || '力量训练'}</b>
                <span className="sp" />
                <button type="button" className="btn btn-soft btn-sm" onClick={() => setActive(s)}>
                  编辑
                </button>
                <button
                  type="button"
                  style={{ color: 'var(--ink-3)', padding: 4 }}
                  onClick={() => handleDeleteSession(s.id)}
                >
                  <Trash2 size={15} />
                </button>
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 6 }}>
                总容量 <b style={{ color: 'var(--ink)' }}>{s.totalVolume} kg</b> · 估算消耗 {s.estKcal} kcal ·{' '}
                {s.exercises.length} 个动作
              </div>
              <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
                {s.exercises.map((ex, i) => {
                  const done = ex.sets.filter((x) => x.done);
                  return (
                    <div key={i} style={{ fontSize: 12.5, color: 'var(--ink-2)', display: 'flex', gap: 6 }}>
                      <span>· {ex.name}</span>
                      <span style={{ color: 'var(--ink-3)', marginLeft: 'auto' }}>
                        {done.length ? done.map((x) => `${x.weight}×${x.reps}`).join(' / ') : `${ex.sets.length}组`}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </>
      )}

      {/* 历史训练一键复用 */}
      {pastSessions.length > 0 && (
        <>
          <div className="section-head">
            <h2>历史训练一键复用</h2>
            <span>保留上次重量与次数</span>
          </div>
          {pastSessions.map((ps) => (
            <div key={`reuse-${ps.id}`} className="card" style={{ padding: '13px 16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className="pill active" style={{ fontSize: 10.5 }}>
                      {ps.parts.slice(0, 2).join('·') || '训练'}
                    </span>
                    <b style={{ fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {ps.templateName || '力量训练'}
                    </b>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 4 }}>
                    {ps.date} · {ps.exercises.map((e) => e.name).slice(0, 3).join(' / ')}
                    {ps.exercises.length > 3 ? ` 等 ${ps.exercises.length} 项` : ''} · 容量 {ps.totalVolume}kg
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ flexShrink: 0 }}
                  onClick={() => startFromHistory(ps)}
                >
                  <Copy size={13} /> 复用
                </button>
              </div>
            </div>
          ))}
        </>
      )}

      {/* 分化模板 */}
      <div className="section-head">
        <h2>分化训练模板</h2>
        <span>点击一键开练 + 热身推荐</span>
      </div>
      {templates.map((tpl) => (
        <div key={tpl.id} className="card" style={{ padding: '14px 16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600, fontSize: 14.5 }}>{tpl.name}</div>
              <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 3 }}>
                {tpl.exercises.map((e) => e.name).slice(0, 4).join(' · ')}
                {tpl.exercises.length > 4 ? ` 等 ${tpl.exercises.length} 项` : ''}
              </div>
            </div>
            <button type="button" className="btn btn-soft btn-sm" onClick={() => startFromTemplate(tpl)}>
              <Sparkles size={14} /> 开练
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
