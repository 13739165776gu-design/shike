import {
  Activity,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Dumbbell,
  Flame,
  Plus,
  Scale,
  Search,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { activitiesBetween, addWeight, entriesBetween, weightSeries } from '../db/foodStore';
import { addDays, ymdLocal } from '../db/index';
import {
  calcTargets,
  estimateRealTdee,
  GOAL_OPTIONS,
  loadProfile,
  saveProfile,
  type AdaptiveTdeeResult,
} from '../db/settingsStore';
import { allSessions, getExerciseHistory, legacyWorkoutsBetween, listExercises } from '../db/workoutStore';
import type { Exercise, GoalType, LegacyWorkout, WeightRecord, WorkoutSession } from '../types';

interface TrendsPageProps {
  refreshTick: number;
  onSelectDate: (ymd: string) => void;
  onToast: (msg: string) => void;
}

const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'];

export function TrendsPage({ refreshTick, onSelectDate, onToast }: TrendsPageProps) {
  const today = ymdLocal(new Date());
  const todayYear = Number(today.slice(0, 4));
  const todayMonth = Number(today.slice(5, 7));

  const [weights, setWeights] = useState<WeightRecord[]>([]);
  const [sessions, setSessions] = useState<WorkoutSession[]>([]);
  const [legacies, setLegacies] = useState<LegacyWorkout[]>([]);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [selectedExId, setSelectedExId] = useState('ex-bench-bb');
  const [exQuery, setExQuery] = useState('');
  const [exPoints, setExPoints] = useState<Array<{ date: string; best1RM: number; volume: number; maxWeight: number }>>([]);
  const [dietDaysCount, setDietDaysCount] = useState(0);
  const [adaptiveTdee, setAdaptiveTdee] = useState<AdaptiveTdeeResult | null>(null);

  // 月历热力图当前查看的年月
  const [calYear, setCalYear] = useState(todayYear);
  const [calMonth, setCalMonth] = useState(todayMonth);

  const [profile, setProfile] = useState(loadProfile());
  const [weightInput, setWeightInput] = useState(String(profile.weight));

  async function reload() {
    const start28 = addDays(today, -27);
    const [w, s, leg, exs, monthEntries, monthActs] = await Promise.all([
      weightSeries(90),
      allSessions(),
      legacyWorkoutsBetween('2020-01-01', '2100-12-31'),
      listExercises(),
      entriesBetween(start28, today),
      activitiesBetween(start28, today),
    ]);
    setWeights(w);
    setSessions(s);
    setLegacies(leg);
    setExercises(exs);
    setDietDaysCount(new Set(monthEntries.map((e) => e.date)).size);

    const kcalByDay = new Map<string, number>();
    for (const e of monthEntries) kcalByDay.set(e.date, (kcalByDay.get(e.date) || 0) + (e.kcal || 0));
    for (const a of monthActs) kcalByDay.set(a.date, (kcalByDay.get(a.date) || 0) - (a.kcal || 0));
    const dailyNetKcal = [...kcalByDay.entries()].map(([date, netKcal]) => ({ date, netKcal }));
    const recentWeights = w.filter((x) => x.date >= start28);
    const formulaTdee = calcTargets(loadProfile()).tdee;
    setAdaptiveTdee(estimateRealTdee({ weights: recentWeights, dailyNetKcal, formulaTdee }));

    const usedIds = new Set(s.flatMap((x) => x.exercises.map((e) => e.exerciseId)));
    const firstUsed = [...usedIds][0];
    if (firstUsed && !usedIds.has(selectedExId)) {
      setSelectedExId(firstUsed);
    }
  }

  useEffect(() => {
    reload();
  }, [refreshTick]);

  useEffect(() => {
    getExerciseHistory(selectedExId).then((h) => setExPoints(h.points));
  }, [selectedExId, sessions.length]);

  async function handleAddWeight() {
    const kg = parseFloat(weightInput);
    if (!kg || kg < 25 || kg > 250) {
      onToast('请输入合理体重（kg）');
      return;
    }
    await addWeight(today, kg);
    const next = saveProfile({ weight: kg });
    setProfile(next);
    await reload();
    onToast(`已记录今日体重 ${kg} kg，目标热量已自动同步`);
  }

  function handleChangeGoal(goal: GoalType) {
    const next = saveProfile({ goal });
    setProfile(next);
    onToast('目标档位已更新');
  }

  function shiftCalMonth(delta: number) {
    const d = new Date(calYear, calMonth - 1 + delta, 1);
    setCalYear(d.getFullYear());
    setCalMonth(d.getMonth() + 1);
  }

  /* ---------------------- 真实日期轴体重折线 + 7日移动平均线 */
  const weightSvg = useMemo(() => {
    if (weights.length < 2) return null;
    const W = 320;
    const H = 130;
    const padX = 16;
    const padY = 16;
    const times = weights.map((w) => new Date(`${w.date}T00:00:00`).getTime());
    const minT = Math.min(...times);
    const maxT = Math.max(...times);
    const spanT = Math.max(86400000, maxT - minT);

    const kgs = weights.map((w) => w.kg);
    const minK = Math.min(...kgs) - 0.5;
    const maxK = Math.max(...kgs) + 0.5;
    const spanK = Math.max(1, maxK - minK);

    const toX = (t: number) => padX + ((t - minT) / spanT) * (W - padX * 2);
    const toY = (k: number) => H - padY - ((k - minK) / spanK) * (H - padY * 2);

    const rawPts = weights.map((w, i) => `${toX(times[i]).toFixed(1)},${toY(w.kg).toFixed(1)}`).join(' ');
    const maPts = weights
      .map((_, i) => {
        const t = times[i];
        const win = weights.filter((__, j) => times[j] <= t && times[j] >= t - 6 * 86400000);
        const avg = win.reduce((a, b) => a + b.kg, 0) / win.length;
        return `${toX(t).toFixed(1)},${toY(avg).toFixed(1)}`;
      })
      .join(' ');

    return {
      W,
      H,
      rawPts,
      maPts,
      minK: (minK + 0.5).toFixed(1),
      maxK: (maxK - 0.5).toFixed(1),
      dots: weights.map((w, i) => ({ x: toX(times[i]), y: toY(w.kg), ...w })),
    };
  }, [weights]);

  /* ----------------------------- 自然月历训练热力图 */
  const monthCalendar = useMemo(() => {
    const volByDate = new Map<string, number>();
    const partsByDate = new Map<string, string[]>();
    for (const s of sessions) {
      volByDate.set(s.date, (volByDate.get(s.date) || 0) + (s.totalVolume || 100));
      const prev = partsByDate.get(s.date) || [];
      partsByDate.set(s.date, [...new Set([...prev, ...s.parts])]);
    }
    const legMap = new Map(legacies.map((l) => [l.date, l]));

    const firstDay = new Date(calYear, calMonth - 1, 1);
    const daysInMonth = new Date(calYear, calMonth, 0).getDate();
    // 周一为第一列（0..6）
    const startOffset = (firstDay.getDay() + 6) % 7;

    const cells: Array<{
      empty?: boolean;
      day?: number;
      date?: string;
      cls?: string;
      tip?: string;
      sub?: string;
      isToday?: boolean;
    }> = [];

    for (let i = 0; i < startOffset; i++) cells.push({ empty: true });

    let trainedDays = 0;
    let restDays = 0;
    const mm = String(calMonth).padStart(2, '0');

    for (let day = 1; day <= daysInMonth; day++) {
      const dd = String(day).padStart(2, '0');
      const d = `${calYear}-${mm}-${dd}`;
      const vol = volByDate.get(d) || 0;
      const parts = partsByDate.get(d) || [];
      const leg = legMap.get(d);

      let cls = '';
      let tip = `${d}：无记录`;
      let sub = '';

      if (vol > 0) {
        trainedDays += 1;
        cls = vol >= 5000 ? 'hm-l3' : vol >= 2000 ? 'hm-l2' : 'hm-l1';
        tip = `${d}：训练容量 ${vol} kg`;
        sub = parts.length ? parts[0] : '练';
      } else if (leg?.kind === 'train') {
        trainedDays += 1;
        cls = 'hm-l1';
        tip = `${d}：练 ${leg.parts.join('·')}`;
        sub = leg.parts[0] || '练';
      } else if (leg?.kind === 'rest') {
        restDays += 1;
        cls = 'hm-rest';
        tip = `${d}：休息日`;
        sub = '休';
      }

      cells.push({ day, date: d, cls, tip, sub, isToday: d === today });
    }

    return { cells, trainedDays, restDays };
  }, [sessions, legacies, calYear, calMonth, today]);

  /* ----------------------------- 动作力量进步曲线搜索与排序 */
  const usedExIds = useMemo(
    () => new Set(sessions.flatMap((s) => s.exercises.map((e) => e.exerciseId))),
    [sessions]
  );

  const filteredExercises = useMemo(() => {
    const q = exQuery.trim().toLowerCase();
    const list = exercises.filter((ex) => {
      if (!q) return true;
      return (
        ex.name.toLowerCase().includes(q) ||
        ex.muscle.toLowerCase().includes(q) ||
        (ex.aliases || []).some((a) => a.toLowerCase().includes(q))
      );
    });
    // 有训练记录的动作排在前面，方便快速选择
    return [...list].sort((a, b) => Number(usedExIds.has(b.id)) - Number(usedExIds.has(a.id)));
  }, [exercises, exQuery, usedExIds]);

  // 搜索后若当前选中项不在筛选结果中，自动切到第一个匹配项方便直接看数据
  useEffect(() => {
    if (!exQuery.trim() || !filteredExercises.length) return;
    if (!filteredExercises.some((e) => e.id === selectedExId)) {
      setSelectedExId(filteredExercises[0].id);
    }
  }, [exQuery, filteredExercises, selectedExId]);

  const bmi = (profile.weight / Math.pow(profile.height / 100, 2)).toFixed(1);
  const isCurrentMonth = calYear === todayYear && calMonth === todayMonth;

  return (
    <div className="page">
      {/* 顶栏汇总指标 */}
      <div className="card" style={{ marginTop: 6 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, textAlign: 'center' }}>
          <div className="macro-box">
            <em>当前体重 / BMI</em>
            <b>
              {profile.weight}kg <i>· {bmi}</i>
            </b>
          </div>
          <div className="macro-box">
            <em>累计力量课</em>
            <b>
              {sessions.length} <i>节</i>
            </b>
          </div>
          <div className="macro-box">
            <em>近30天记饮食</em>
            <b>
              {dietDaysCount} <i>天</i>
            </b>
          </div>
        </div>
      </div>

      {/* 目标五档切换 + 体重记录与均线图 */}
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
          <Scale size={16} style={{ color: 'var(--accent)' }} />
          <b style={{ fontSize: 14 }}>体重趋势（真实日期轴 + 7日均线）</b>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
          {GOAL_OPTIONS.map((g) => (
            <button
              key={g.id}
              type="button"
              className={`pill ${profile.goal === g.id ? 'active' : ''}`}
              onClick={() => handleChangeGoal(g.id)}
            >
              {g.label}
            </button>
          ))}
        </div>

        {weightSvg ? (
          <div>
            <svg viewBox={`0 0 ${weightSvg.W} ${weightSvg.H}`} style={{ width: '100%', height: 135 }}>
              <polyline fill="none" stroke="var(--ink-3)" strokeWidth="1.5" strokeDasharray="3 3" points={weightSvg.rawPts} />
              <polyline fill="none" stroke="var(--accent)" strokeWidth="2.6" strokeLinecap="round" points={weightSvg.maPts} />
              {weightSvg.dots.slice(-20).map((d) => (
                <circle key={d.date} cx={d.x} cy={d.y} r="3" fill="var(--accent)" />
              ))}
            </svg>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--ink-3)' }}>
              <span>实线：7日移动均线 · 虚线：单日称重</span>
              <span>区间 {weightSvg.minK}–{weightSvg.maxK} kg</span>
            </div>
          </div>
        ) : (
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)', padding: '12px 0' }}>
            记录 2 天以上体重后自动绘制真实日期趋势线与 7 日均线
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <input
            className="input"
            type="number"
            step="0.1"
            value={weightInput}
            onChange={(e) => setWeightInput(e.target.value)}
            placeholder="今日体重 kg"
          />
          <button type="button" className="btn btn-primary" style={{ whiteSpace: 'nowrap' }} onClick={handleAddWeight}>
            <Plus size={15} /> 记今日体重
          </button>
        </div>
      </div>

      {/* 动态代谢校准卡（MacroFactor 式真实 TDEE 反推） */}
      {adaptiveTdee && (
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
            <Activity size={16} style={{ color: 'var(--accent)' }} />
            <b style={{ fontSize: 14 }}>真实代谢 TDEE 校准</b>
            <span className="sp" />
            <span className={`pill ${adaptiveTdee.ready ? 'active' : ''}`}>
              {adaptiveTdee.ready ? (adaptiveTdee.confidence === 'high' ? '高置信' : '中置信') : '数据积累中'}
            </span>
          </div>
          {adaptiveTdee.ready ? (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div className="macro-box">
                  <em>公式估算 TDEE</em>
                  <b>{adaptiveTdee.formulaTdee} <i>kcal/天</i></b>
                </div>
                <div className="macro-box" style={{ background: 'var(--accent-soft)' }}>
                  <em style={{ color: 'var(--accent-ink)' }}>近 {adaptiveTdee.spanDays} 天真实推算</em>
                  <b style={{ color: 'var(--accent-ink)' }}>{adaptiveTdee.estimatedTdee} <i>kcal/天</i></b>
                </div>
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-2)', marginTop: 8 }}>
                {adaptiveTdee.reason}（近 {adaptiveTdee.loggedDays} 天日均净摄入 {adaptiveTdee.avgIntake} kcal，体重变化{' '}
                {adaptiveTdee.weightChangeKg > 0 ? `+${adaptiveTdee.weightChangeKg}` : adaptiveTdee.weightChangeKg} kg）
              </div>
            </>
          ) : (
            <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>
              {adaptiveTdee.reason}。持续记录体重与饮食满 7 天后，将自动结合 1kg≈7700kcal 能量守恒反推你的个人真实代谢消耗。
            </div>
          )}
        </div>
      )}

      {/* 自然月历训练热力图 */}
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
          <Flame size={16} style={{ color: 'var(--wk-orange)', flexShrink: 0 }} />
          <b style={{ fontSize: 14, whiteSpace: 'nowrap' }}>训练月历</b>
          <span className="sp" />
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ padding: '4px 6px' }}
              onClick={() => shiftCalMonth(-1)}
              aria-label="上个月"
            >
              <ChevronLeft size={14} />
            </button>
            <span style={{ fontSize: 12.5, fontWeight: 600, fontVariantNumeric: 'tabular-nums', minWidth: 74, textAlign: 'center', whiteSpace: 'nowrap' }}>
              {calYear}年{calMonth}月
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ padding: '4px 6px', opacity: isCurrentMonth ? 0.35 : 1 }}
              disabled={isCurrentMonth}
              onClick={() => shiftCalMonth(1)}
              aria-label="下个月"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginBottom: 10 }}>
          本月已练 {monthCalendar.trainedDays} 天 · 休息 {monthCalendar.restDays} 天（色阶：&lt;2k / 2k–5k / ≥5k kg）
        </div>

        <div className="cal-weekdays">
          {WEEK_LABELS.map((w) => (
            <span key={w}>{w}</span>
          ))}
        </div>

        <div className="cal-grid">
          {monthCalendar.cells.map((c, idx) =>
            c.empty ? (
              <div key={`empty-${idx}`} className="cal-day empty" />
            ) : (
              <button
                key={c.date}
                type="button"
                className={`cal-day ${c.cls || ''} ${c.isToday ? 'today' : ''}`}
                title={c.tip}
                onClick={() => c.date && onSelectDate(c.date)}
              >
                <span className="cal-num">{c.day}</span>
                {c.sub && <span className="cal-sub">{c.sub}</span>}
              </button>
            )
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 10, fontSize: 11, color: 'var(--ink-3)' }}>
          <span>浅</span>
          <span className="hm-cell" />
          <span className="hm-cell hm-l1" />
          <span className="hm-cell hm-l2" />
          <span className="hm-cell hm-l3" />
          <span>高容量</span>
          <span className="sp" />
          <span className="hm-cell hm-rest" />
          <span>休息日</span>
        </div>
      </div>

      {/* 动作力量进步曲线（带搜索筛选） */}
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <Dumbbell size={16} style={{ color: 'var(--accent)' }} />
          <b style={{ fontSize: 14 }}>动作力量进步曲线</b>
          <span className="sp" />
          <span style={{ fontSize: 11, color: 'var(--ink-3)' }}>共 {filteredExercises.length} 项</span>
        </div>

        {/* 搜索框 */}
        <div style={{ position: 'relative', marginBottom: 8 }}>
          <Search
            size={15}
            style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--ink-3)', pointerEvents: 'none' }}
          />
          <input
            className="input"
            style={{ paddingLeft: 32, paddingRight: 30 }}
            placeholder="搜索动作名称或部位，如 卧推、胸、深蹲..."
            value={exQuery}
            onChange={(e) => setExQuery(e.target.value)}
          />
          {exQuery && (
            <button
              type="button"
              onClick={() => setExQuery('')}
              aria-label="清空搜索"
              style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', color: 'var(--ink-3)', padding: 4 }}
            >
              <X size={14} />
            </button>
          )}
        </div>

        {/* 快捷匹配标签（搜索时展示，点一下即选中） */}
        {exQuery.trim() && filteredExercises.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
            {filteredExercises.slice(0, 8).map((ex) => (
              <button
                key={ex.id}
                type="button"
                className={`pill ${selectedExId === ex.id ? 'active' : ''}`}
                onClick={() => setSelectedExId(ex.id)}
              >
                [{ex.muscle}] {ex.name}
                {usedExIds.has(ex.id) ? ' · 已练' : ''}
              </button>
            ))}
          </div>
        )}

        <select
          className="input"
          value={selectedExId}
          onChange={(e) => setSelectedExId(e.target.value)}
          style={{ marginBottom: 10 }}
        >
          {filteredExercises.length === 0 ? (
            <option value="">未找到匹配动作，换个关键词试试</option>
          ) : (
            filteredExercises.map((ex) => (
              <option key={ex.id} value={ex.id}>
                [{ex.muscle}] {ex.name}{usedExIds.has(ex.id) ? ' ★' : ''}
              </option>
            ))
          )}
        </select>

        {exPoints.length >= 1 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {exPoints.slice(-8).reverse().map((p, idx) => (
              <div
                key={`${p.date}-${idx}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  fontSize: 12.5,
                  padding: '7px 10px',
                  borderRadius: 10,
                  background: 'var(--line-soft)',
                }}
              >
                <Calendar size={12} style={{ color: 'var(--ink-3)', marginRight: 6 }} />
                <span>{p.date}</span>
                <span className="sp" />
                <span>
                  1RM <b style={{ color: 'var(--accent-ink)' }}>{p.best1RM}kg</b> · 容量 {p.volume}kg
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)', padding: '10px 0' }}>
            该动作暂无完成记录，去「训练」页练一次就会自动追踪 1RM 与总容量进步
          </div>
        )}
      </div>
    </div>
  );
}
