import {
  BookmarkPlus,
  ChevronLeft,
  ChevronRight,
  Dumbbell,
  Footprints,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Utensils,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { AnimatedNumber } from '../components/AnimatedNumber';
import {
  activitiesBetween,
  applyMealTemplate,
  deleteActivity,
  deleteBatch,
  deleteEntry,
  deleteMealTemplate,
  entriesBetween,
  listMealTemplates,
  saveMealTemplate,
  updateEntry,
} from '../db/foodStore';
import { addDays, hhmm, sumMacros, weekdayCn, ymdLocal } from '../db/index';
import { calcTargets, loadProfile, loadSettings, saveSettings } from '../db/settingsStore';
import { isTrainingDay, sessionsBetween } from '../db/workoutStore';
import { dailyRecommendation, type DailyRecipeAdvice } from '../services/aiClient';
import { NativeWidget } from '../services/nativeBridge';
import type { ActivityEntry, FoodEntry, MealTemplate, WorkoutSession } from '../types';

interface TodayPageProps {
  date: string;
  refreshTick: number;
  onChangeDate: (next: string) => void;
  onGoWorkout: () => void;
  onOpenAI: () => void;
  onCelebrate: (label: string, tone?: 'accent' | 'gold') => void;
  onToast: (msg: string) => void;
}

export function TodayPage({
  date,
  refreshTick,
  onChangeDate,
  onGoWorkout,
  onOpenAI,
  onCelebrate,
  onToast,
}: TodayPageProps) {
  const [entries, setEntries] = useState<FoodEntry[]>([]);
  const [acts, setActs] = useState<ActivityEntry[]>([]);
  const [sessions, setSessions] = useState<WorkoutSession[]>([]);
  const [trainState, setTrainState] = useState<{ isTrain: boolean; parts: string[]; totalVolume: number }>({
    isTrain: false,
    parts: [],
    totalVolume: 0,
  });
  const [mealTemplates, setMealTemplates] = useState<MealTemplate[]>([]);
  const [aiAdvice, setAiAdvice] = useState<DailyRecipeAdvice | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const todayStr = ymdLocal(new Date());
  const isToday = date === todayStr;
  const profile = loadProfile();
  const settings = loadSettings();

  async function loadAll() {
    const [e, a, s, t, tpls] = await Promise.all([
      entriesBetween(date, date),
      activitiesBetween(date, date),
      sessionsBetween(date, date),
      isTrainingDay(date),
      listMealTemplates(),
    ]);
    setEntries(e);
    setActs(a);
    setSessions(s);
    setTrainState(t);
    setMealTemplates(tpls);

    // 如果是今天，同步推送数据给 Android 桌面小组件
    if (date === ymdLocal(new Date())) {
      const eaten = sumMacros(e);
      const burned = a.reduce((acc, x) => acc + (x.kcal || 0), 0);
      const steps = a.find((x) => x.auto === 'steps')?.steps || 0;
      const target = calcTargets(profile, {
        isTrainingDay: t.isTrain,
        trainDayBonusKcal: settings.trainDayBonusKcal,
      });
      NativeWidget.update({
        date,
        kcal: eaten.kcal,
        target: target.kcal,
        steps,
        burned,
        workout: t.isTrain && t.parts.length ? `已练 ${t.parts.slice(0, 2).join('·')}` : '',
      });
    }
  }

  useEffect(() => {
    loadAll();
  }, [date, refreshTick]);

  const target = useMemo(
    () =>
      calcTargets(profile, {
        isTrainingDay: trainState.isTrain,
        trainDayBonusKcal: settings.trainDayBonusKcal,
      }),
    [profile.weight, profile.height, profile.age, profile.sex, profile.activity, profile.goal, trainState.isTrain, settings.trainDayBonusKcal]
  );

  const eaten = useMemo(() => sumMacros(entries), [entries]);
  const burned = useMemo(() => acts.reduce((a, b) => a + (b.kcal || 0), 0), [acts]);
  const netKcal = eaten.kcal - burned;
  const leftKcal = target.kcal - netKcal;
  const ringPct = Math.min(1, Math.max(0, netKcal / Math.max(1, target.kcal)));
  const C = 2 * Math.PI * 46;

  // 按 batch 分顿
  const batches = useMemo(() => {
    const map = new Map<string, FoodEntry[]>();
    for (const e of entries) {
      const k = e.batch || e.id;
      const list = map.get(k) || [];
      list.push(e);
      map.set(k, list);
    }
    return [...map.entries()].map(([batchId, list]) => ({
      batchId,
      time: list[0]?.time || '--:--',
      items: list,
      totals: sumMacros(list),
    }));
  }, [entries]);

  async function handleEditGrams(entry: FoodEntry) {
    const input = window.prompt(`修改「${entry.name}」的克数（当前 ${entry.grams}g）：`, String(entry.grams));
    if (!input) return;
    const g = parseInt(input, 10);
    if (!g || g <= 0) return;
    await updateEntry(entry.id, { grams: g });
    await loadAll();
    onToast(`已更新 ${entry.name} → ${g}g`);
  }

  async function handleDeleteEntry(id: string) {
    await deleteEntry(id);
    await loadAll();
  }

  async function handleSaveAsTemplate(items: FoodEntry[]) {
    const name = window.prompt('给这个常吃套餐起个名字（如：固定减脂早餐）：', `${items[0]?.name || '套餐'}等${items.length}样`);
    if (!name || !name.trim()) return;
    await saveMealTemplate({
      name: name.trim(),
      items: items.map((e) => ({
        name: e.name,
        grams: e.grams,
        kcal: e.kcal,
        protein: e.protein,
        carbs: e.carbs,
        fat: e.fat,
        per100: e.per100,
      })),
    });
    await loadAll();
    onToast(`已存为常吃套餐「${name.trim()}」`);
  }

  async function handleApplyTemplate(tpl: MealTemplate) {
    await applyMealTemplate(tpl, date, 1);
    await loadAll();
    onCelebrate(`已记「${tpl.name}」`);
  }

  async function handleDeleteActivity(act: ActivityEntry) {
    await deleteActivity(act.id);
    if (act.auto === 'steps') {
      saveSettings({ stepsMutedDate: act.date });
      onToast('已清除今日自动步数（今日暂停同步）');
    }
    await loadAll();
  }

  async function fetchAiAdvice(avoid: string[] = []) {
    if (!settings.apiKey) {
      onToast('请先在「设置」里填写 API Key');
      return;
    }
    setAiLoading(true);
    try {
      const from = addDays(date, -7);
      const weekRows = await entriesBetween(from, date);
      const byDay = new Map<string, FoodEntry[]>();
      for (const r of weekRows) {
        const l = byDay.get(r.date) || [];
        l.push(r);
        byDay.set(r.date, l);
      }
      const makeSummary = (d: string) => {
        const list = byDay.get(d) || [];
        const m = sumMacros(list);
        return { date: d, ...m, count: list.length, meals: new Set(list.map((x) => x.batch || x.id)).size };
      };
      const days = Array.from({ length: 7 }, (_, i) => makeSummary(addDays(date, -(6 - i))));
      const basis = [...days].reverse().find((d) => d.date < date && d.count > 0) || null;
      const todaySum = makeSummary(date);
      const workoutText = trainState.isTrain
        ? `练了 ${trainState.parts.join('·') || '力量训练'}${trainState.totalVolume ? `（总容量 ${trainState.totalVolume}kg）` : ''}`
        : '休息日/未记录训练';

      const res = await dailyRecommendation({
        days,
        basis,
        today: todaySum,
        todayWorkoutText: workoutText,
        target,
        profile,
        now: hhmm(new Date()),
        avoid,
      });
      setAiAdvice(res);
    } catch (e) {
      onToast((e as Error).message || 'AI 分析失败');
    } finally {
      setAiLoading(false);
    }
  }

  return (
    <div className="page">
      {/* 顶部饮食+训练双联动总览卡 */}
      <section className="hero">
        <div className="hero-top">
          <button type="button" className="btn btn-ghost btn-sm" style={{ padding: '4px 6px' }} onClick={() => onChangeDate(addDays(date, -1))}>
            <ChevronLeft size={15} />
          </button>
          <span className="hero-date">
            {date.slice(5)} {weekdayCn(date)} {isToday ? '· 今天' : ''}
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ padding: '4px 6px' }}
            disabled={isToday}
            onClick={() => onChangeDate(addDays(date, 1))}
          >
            <ChevronRight size={15} />
          </button>
          <span className="sp" />
          <button
            type="button"
            className={`pill ${trainState.isTrain ? 'active' : ''}`}
            onClick={onGoWorkout}
          >
            <Dumbbell size={12} />
            {trainState.isTrain
              ? `训练日 · ${trainState.parts.slice(0, 2).join('·') || '已练'}`
              : '去记训练'}
          </button>
        </div>

        <div className="hero-main">
          <div className="hero-ring">
            <svg width="112" height="112" viewBox="0 0 112 112">
              <circle cx="56" cy="56" r="46" fill="none" stroke="var(--bar-bg)" strokeWidth="9" />
              <circle
                cx="56"
                cy="56"
                r="46"
                fill="none"
                stroke={leftKcal < 0 ? 'var(--danger)' : 'var(--accent)'}
                strokeWidth="9"
                strokeLinecap="round"
                strokeDasharray={C}
                strokeDashoffset={C * (1 - ringPct)}
              />
            </svg>
            <div className="hero-ring-text">
              <b><AnimatedNumber value={netKcal} /></b>
              <em>净摄入 kcal</em>
            </div>
          </div>

          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>
              {leftKcal >= 0 ? '还可摄入' : '已超出'}
              <b style={{ fontSize: 22, color: leftKcal < 0 ? 'var(--danger)' : 'var(--ink)', marginLeft: 5 }}>
                <AnimatedNumber value={Math.abs(leftKcal)} />
              </b>{' '}
              kcal
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 3 }}>
              目标 {target.kcal} · 吃 {eaten.kcal} · 动 −{burned}
            </div>
            {target.isTrainingDay && target.bonusKcal > 0 && (
              <div style={{ fontSize: 11.5, color: 'var(--accent-ink)', marginTop: 6 }}>
                已联动训练日目标（+{target.bonusKcal} kcal 碳蛋）
              </div>
            )}
          </div>
        </div>

        <div className="macros-grid">
          {[
            { label: '蛋白质', val: eaten.protein, max: target.protein },
            { label: '碳水', val: eaten.carbs, max: target.carbs },
            { label: '脂肪', val: eaten.fat, max: target.fat },
          ].map((m) => (
            <div key={m.label} className="macro-box">
              <em>{m.label}</em>
              <b>
                {Math.round(m.val)}
                <i> / {m.max}g</i>
              </b>
              <div className="mbar">
                <i style={{ width: `${Math.min(100, Math.round((m.val / Math.max(1, m.max)) * 100))}%` }} />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 当日力量训练快览（如有） */}
      {sessions.length > 0 && (
        <div className="card" style={{ padding: '12px 16px' }} onClick={onGoWorkout}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Dumbbell size={16} style={{ color: 'var(--accent)' }} />
            <b style={{ fontSize: 13.5 }}>
              今日力量训练：{sessions.map((s) => s.parts.join('·')).join(' / ')}
            </b>
            <span className="sp" />
            <span style={{ fontSize: 12, color: 'var(--accent-ink)' }}>
              总容量 {sessions.reduce((a, s) => a + s.totalVolume, 0)} kg →
            </span>
          </div>
        </div>
      )}

      {/* 常吃套餐一键入账 */}
      {mealTemplates.length > 0 && (
        <>
          <div className="section-head">
            <h2>常吃套餐</h2>
            <span>点一下整套入账</span>
          </div>
          <div style={{ display: 'flex', gap: 8, padding: '0 14px', overflowX: 'auto' }}>
            {mealTemplates.map((tpl) => {
              const t = sumMacros(tpl.items);
              return (
                <div
                  key={tpl.id}
                  style={{
                    flex: '0 0 auto',
                    minWidth: 146,
                    padding: '10px 12px',
                    borderRadius: 15,
                    background: 'var(--card)',
                    border: '1px solid var(--line)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <b style={{ fontSize: 13, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {tpl.name}
                    </b>
                    <button
                      type="button"
                      style={{ color: 'var(--ink-3)' }}
                      onClick={() => deleteMealTemplate(tpl.id).then(loadAll)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 2 }}>
                    {t.kcal} kcal · 蛋白 {Math.round(t.protein)}g
                  </div>
                  <button
                    type="button"
                    className="btn btn-soft btn-sm btn-block"
                    style={{ marginTop: 8 }}
                    onClick={() => handleApplyTemplate(tpl)}
                  >
                    <Plus size={13} /> 一键记这顿
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* AI 今日食谱与练后营养建议 */}
      <section className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Sparkles size={15} style={{ color: 'var(--accent)' }} />
          <h2 style={{ fontSize: 14, fontWeight: 600 }}>AI 今日食谱建议</h2>
          <span className="sp" />
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={aiLoading}
            onClick={() => fetchAiAdvice(aiAdvice?.recipes.map((r) => r.name) || [])}
          >
            <RefreshCw size={13} /> {aiAdvice ? '换一批' : '生成建议'}
          </button>
        </div>
        {aiLoading && <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 8 }}>正在结合昨日饮食与今日训练生成...</div>}
        {!aiLoading && !aiAdvice && (
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 6 }}>
            点右上角「生成建议」，AI 会结合昨日记录与今日训练日状态推荐接下来的菜谱。
          </div>
        )}
        {!aiLoading && aiAdvice && (
          <div style={{ marginTop: 10 }}>
            <div style={{ fontSize: 13 }}>
              <span className="pill active" style={{ marginRight: 6 }}>
                昨日 {aiAdvice.score} 分
              </span>
              {aiAdvice.summary}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
              {aiAdvice.recipes.map((r, i) => (
                <div key={i} style={{ background: 'var(--line-soft)', borderRadius: 12, padding: '8px 10px' }}>
                  <div style={{ display: 'flex', fontSize: 13 }}>
                    <b>{r.name}</b>
                    <span style={{ marginLeft: 'auto', color: 'var(--ink-3)', fontSize: 11.5 }}>{r.kcal} kcal</span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 2 }}>{r.why}</div>
                </div>
              ))}
            </div>
            {aiAdvice.advice && (
              <div style={{ marginTop: 8, padding: '8px 10px', borderRadius: 11, background: 'var(--accent-soft)', color: 'var(--accent-ink)', fontSize: 12 }}>
                {aiAdvice.advice}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 今日饮食记录 */}
      <div className="section-head">
        <h2>饮食记录</h2>
        <span>{batches.length} 次 · 点击条目可改克数</span>
        <span className="sp" />
        <button type="button" className="btn btn-soft btn-sm" onClick={onOpenAI}>
          <Utensils size={13} /> 记一笔
        </button>
      </div>

      {batches.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', color: 'var(--ink-3)', padding: '24px 16px' }}>
          今天还没有饮食记录，点底部 <b>+</b> 拍照或直接说吃了什么
        </div>
      ) : (
        batches.map((b) => (
          <div key={b.batchId} className="card" style={{ padding: '12px 14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <b style={{ fontSize: 13 }}>{b.time}</b>
              <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{b.totals.kcal} kcal</span>
              <span style={{ fontSize: 11, color: 'var(--ink-3)' }}>
                蛋{Math.round(b.totals.protein)} · 碳{Math.round(b.totals.carbs)} · 脂{Math.round(b.totals.fat)}
              </span>
              <span className="sp" />
              <button
                type="button"
                className="pill"
                title="存为常吃套餐"
                onClick={() => handleSaveAsTemplate(b.items)}
              >
                <BookmarkPlus size={12} /> 存套餐
              </button>
              <button
                type="button"
                style={{ color: 'var(--ink-3)', padding: 2 }}
                onClick={() => deleteBatch(b.batchId).then(loadAll)}
              >
                <Trash2 size={13} />
              </button>
            </div>

            {b.items.map((item) => (
              <div
                key={item.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '6px 0',
                  borderTop: '1px solid var(--line-soft)',
                }}
              >
                <button
                  type="button"
                  style={{ flex: 1, textAlign: 'left', fontSize: 13 }}
                  onClick={() => handleEditGrams(item)}
                >
                  {item.name}{' '}
                  <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{item.grams}g</span>
                </button>
                <span style={{ fontSize: 12.5, color: 'var(--ink-2)', fontVariantNumeric: 'tabular-nums' }}>
                  {item.kcal} kcal
                </span>
                <button
                  type="button"
                  style={{ color: 'var(--ink-3)', padding: 2 }}
                  onClick={() => handleDeleteEntry(item.id)}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        ))
      )}

      {/* 运动与步数消耗 */}
      {acts.length > 0 && (
        <>
          <div className="section-head">
            <h2>运动消耗</h2>
            <span>共 −{burned} kcal</span>
          </div>
          <div className="card" style={{ padding: '10px 14px' }}>
            {acts.map((a) => (
              <div
                key={a.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '6px 0',
                  borderBottom: '1px solid var(--line-soft)',
                }}
              >
                <Footprints size={14} style={{ color: 'var(--wk-blue)' }} />
                <span style={{ flex: 1, fontSize: 13 }}>
                  {a.name}
                  {a.steps > 0 ? ` (${a.steps}步)` : a.minutes > 0 ? ` (${a.minutes}分)` : ''}
                </span>
                <span style={{ fontSize: 12.5, color: 'var(--wk-blue)' }}>−{a.kcal} kcal</span>
                <button type="button" style={{ color: 'var(--ink-3)' }} onClick={() => handleDeleteActivity(a)}>
                  ×
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
