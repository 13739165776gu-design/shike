import { Activity, Calendar, Dumbbell, Flame, Plus, Scale } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { activitiesBetween, addWeight, entriesBetween, weightSeries } from '../db/foodStore';
import { addDays, ymdLocal } from '../db/index';
import { calcTargets, estimateRealTdee, GOAL_OPTIONS, loadProfile, saveProfile, type AdaptiveTdeeResult } from '../db/settingsStore';
import { allSessions, getExerciseHistory, legacyWorkoutsBetween, listExercises } from '../db/workoutStore';
import type { Exercise, GoalType, LegacyWorkout, WeightRecord, WorkoutSession } from '../types';

interface TrendsPageProps {
  refreshTick: number;
  onSelectDate: (ymd: string) => void;
  onToast: (msg: string) => void;
}

export function TrendsPage({ refreshTick, onSelectDate, onToast }: TrendsPageProps) {
  const [weights, setWeights] = useState<WeightRecord[]>([]);
  const [sessions, setSessions] = useState<WorkoutSession[]>([]);
  const [legacies, setLegacies] = useState<LegacyWorkout[]>([]);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [selectedExId, setSelectedExId] = useState('ex-bench-bb');
  const [exPoints, setExPoints] = useState<Array<{ date: string; best1RM: number; volume: number; maxWeight: number }>>([]);
  const [dietDaysCount, setDietDaysCount] = useState(0);
  const [adaptiveTdee, setAdaptiveTdee] = useState<AdaptiveTdeeResult | null>(null);

  const [profile, setProfile] = useState(loadProfile());
  const [weightInput, setWeightInput] = useState(String(profile.weight));

  const today = ymdLocal(new Date());

  async function reload() {
    const start112 = addDays(today, -111);
    const start28 = addDays(today, -27);
    const [w, s, leg, exs, monthEntries, monthActs] = await Promise.all([
      weightSeries(90),
      allSessions(),
      legacyWorkoutsBetween(start112, today),
      listExercises(),
      entriesBetween(start28, today),
      activitiesBetween(start28, today),
    ]);
    setWeights(w);
    setSessions(s);
    setLegacies(leg);
    setExercises(exs);
    setDietDaysCount(new Set(monthEntries.map((e) => e.date)).size);

    // 计算近 28 天每日净摄入，用于动态反推个人真实 TDEE
    const kcalByDay = new Map<string, number>();
    for (const e of monthEntries) kcalByDay.set(e.date, (kcalByDay.get(e.date) || 0) + (e.kcal || 0));
    for (const a of monthActs) kcalByDay.set(a.date, (kcalByDay.get(a.date) || 0) - (a.kcal || 0));
    const dailyNetKcal = [...kcalByDay.entries()].map(([date, netKcal]) => ({ date, netKcal }));
    const recentWeights = w.filter((x) => x.date >= start28);
    const formulaTdee = calcTargets(loadProfile()).tdee;
    setAdaptiveTdee(estimateRealTdee({ weights: recentWeights, dailyNetKcal, formulaTdee }));

    // 默认选中一个有历史记录的动作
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

    // 7 日窗口移动平均线
    const maPts = weights
      .map((w, i) => {
        const t = times[i];
        const win = weights.filter((_, j) => times[j] <= t && times[j] >= t - 6 * 86400000);
        const avg = win.reduce((a, b) => a + b.kg, 0) / win.length;
        return `${toX(t).toFixed(1)},${toY(avg).toFixed(1)}`;
      })
      .join(' ');

    return { W, H, rawPts, maPts, minK: (minK + 0.5).toFixed(1), maxK: (maxK - 0.5).toFixed(1), dots: weights.map((w, i) => ({ x: toX(times[i]), y: toY(w.kg), ...w })) };
  }, [weights]);

  /* ----------------------------- GitHub 风格 16 周训练热力图 */
  const heatmap = useMemo(() => {
    const volByDate = new Map<string, number>();
    for (const s of sessions) {
      volByDate.set(s.date, (volByDate.get(s.date) || 0) + (s.totalVolume || 100));
    }
    const legMap = new Map(legacies.map((l) => [l.date, l]));
    const cells: Array<{ date: string; cls: string; tip: string }> = [];
    for (let i = 111; i >= 0; i--) {
      const d = addDays(today, -i);
      const vol = volByDate.get(d) || 0;
      const leg = legMap.get(d);
      let cls = '';
      let tip = `${d}：无记录`;
      if (vol > 0) {
        cls = vol >= 6000 ? 'hm-l3' : vol >= 2500 ? 'hm-l2' : 'hm-l1';
        tip = `${d}：训练容量 ${vol} kg`;
      } else if (leg?.kind === 'train') {
        cls = 'hm-l1';
        tip = `${d}：练 ${leg.parts.join('·')}`;
      } else if (leg?.kind === 'rest') {
        cls = 'hm-rest';
        tip = `${d}：休息日`;
      }
      cells.push({ date: d, cls, tip });
    }
    return cells;
  }, [sessions, legacies, today]);

  const bmi = (profile.weight / Math.pow(profile.height / 100, 2)).toFixed(1);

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

      {/* GitHub 风格 16 周训练热力图 */}
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
          <Flame size={16} style={{ color: 'var(--wk-orange)' }} />
          <b style={{ fontSize: 14 }}>训练热力图（近 16 周）</b>
          <span className="sp" />
          <span style={{ fontSize: 11, color: 'var(--ink-3)' }}>点方块跳到当天</span>
        </div>
        <div className="heatmap-grid">
          {heatmap.map((c) => (
            <button
              key={c.date}
              type="button"
              className={`hm-cell ${c.cls}`}
              title={c.tip}
              onClick={() => onSelectDate(c.date)}
            />
          ))}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, fontSize: 11, color: 'var(--ink-3)' }}>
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

      {/* 动作力量进步曲线（1RM / 容量） */}
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <Dumbbell size={16} style={{ color: 'var(--accent)' }} />
          <b style={{ fontSize: 14 }}>动作力量进步曲线</b>
        </div>
        <select
          className="input"
          value={selectedExId}
          onChange={(e) => setSelectedExId(e.target.value)}
          style={{ marginBottom: 10 }}
        >
          {exercises.map((ex) => (
            <option key={ex.id} value={ex.id}>
              [{ex.muscle}] {ex.name}
            </option>
          ))}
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
                  padding: '6px 10px',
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
