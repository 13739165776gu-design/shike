import { useCallback, useEffect, useState } from 'react';
import { BottomNav, type TabKey } from './components/BottomNav';
import { CelebrationBurst, type BurstEvent } from './components/CelebrationBurst';
import { RestTimerBar, type RestTimerState } from './components/RestTimerBar';
import { clearStepsActivity, upsertStepsActivity } from './db/foodStore';
import { openDb, ymdLocal } from './db/index';
import { applyThemeToDom, loadProfile, loadSettings } from './db/settingsStore';
import { ChatSheet } from './pages/ChatSheet';
import { SettingsPage } from './pages/SettingsPage';
import { TodayPage } from './pages/TodayPage';
import { TrendsPage } from './pages/TrendsPage';
import { WorkoutPage } from './pages/WorkoutPage';
import { triggerHaptic } from './services/haptics';
import { isNativeApp, NativeNotify, NativeSteps, NativeWidget } from './services/nativeBridge';

export function App() {
  const [tab, setTab] = useState<TabKey>('today');
  const [date, setDate] = useState<string>(() => ymdLocal(new Date()));
  const [chatOpen, setChatOpen] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [restTimer, setRestTimer] = useState<RestTimerState | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [burst, setBurst] = useState<BurstEvent | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  const celebrate = useCallback((label: string, tone: 'accent' | 'gold' = 'accent') => {
    triggerHaptic(tone === 'gold' ? 'pr' : 'success');
    setBurst({ id: Date.now(), label, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(t);
  }, [toast]);

  const bumpRefresh = useCallback(() => {
    setRefreshTick((n) => n + 1);
  }, []);

  // 启动初始化：打开 DB v7、应用主题与深色模式、消费小组件/通知打开标记
  useEffect(() => {
    openDb().catch(() => {});
    const s = loadSettings();
    applyThemeToDom(s.theme, s.colorMode);

    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onScheme = () => {
      const cur = loadSettings();
      if (cur.colorMode === 'system') applyThemeToDom(cur.theme, 'system');
    };
    mq?.addEventListener?.('change', onScheme);

    NativeWidget.takeOpen().then((shouldOpen) => {
      if (shouldOpen) setChatOpen(true);
    });

    return () => mq?.removeEventListener?.('change', onScheme);
  }, []);

  // 自动计步轮询（原生环境，每 30 秒，遵守 stepsMutedDate 与跨天规则）
  useEffect(() => {
    if (!isNativeApp()) return;
    let lastDay = ymdLocal(new Date());

    const syncSteps = async () => {
      const today = ymdLocal(new Date());
      if (today !== lastDay) {
        lastDay = today;
        setDate(today);
      }
      const s = loadSettings();
      if (!s.stepSync) return;
      if (s.stepsMutedDate === today) {
        await clearStepsActivity(today).catch(() => {});
        return;
      }
      const res = await NativeSteps.getToday().catch(() => ({ steps: 0 }));
      if (res.steps > 0) {
        const w = loadProfile().weight || 60;
        const kcal = Math.round(res.steps * 0.0005 * w);
        await upsertStepsActivity(today, res.steps, kcal);
        bumpRefresh();
      }
    };

    syncSteps();
    const id = window.setInterval(syncSteps, 30000);
    return () => window.clearInterval(id);
  }, [bumpRefresh]);

  const handleStartRest = useCallback((seconds: number, label: string) => {
    const ms = Math.max(5, seconds) * 1000;
    setRestTimer({ endAt: Date.now() + ms, label });
    NativeNotify.scheduleRestTimer(ms, '组间休息结束', `${label} · 准备开始下一组`);
  }, []);

  const handleAdjustRest = useCallback((deltaSec: number) => {
    setRestTimer((prev) => {
      if (!prev) return null;
      const nextEnd = Math.max(Date.now() + 3000, prev.endAt + deltaSec * 1000);
      NativeNotify.scheduleRestTimer(nextEnd - Date.now(), '组间休息结束', `${prev.label} · 准备开始下一组`);
      return { ...prev, endAt: nextEnd };
    });
  }, []);

  const handleStopRest = useCallback(() => {
    setRestTimer(null);
    NativeNotify.cancelRestTimer();
  }, []);

  return (
    <div className="app-shell">
      {tab === 'today' && (
        <TodayPage
          date={date}
          refreshTick={refreshTick}
          onChangeDate={setDate}
          onGoWorkout={() => setTab('workout')}
          onOpenAI={() => setChatOpen(true)}
          onCelebrate={celebrate}
          onToast={showToast}
        />
      )}

      {tab === 'workout' && (
        <WorkoutPage
          date={date}
          onStartRest={handleStartRest}
          onDataChanged={bumpRefresh}
          onCelebrate={celebrate}
          onToast={showToast}
        />
      )}

      {tab === 'trends' && (
        <TrendsPage
          refreshTick={refreshTick}
          onSelectDate={(ymd) => {
            setDate(ymd);
            setTab('today');
          }}
          onToast={showToast}
        />
      )}

      {tab === 'settings' && <SettingsPage onDataChanged={bumpRefresh} onToast={showToast} />}

      <RestTimerBar timer={restTimer} onAdjust={handleAdjustRest} onStop={handleStopRest} />

      <BottomNav
        active={tab}
        onSelect={(next) => {
          triggerHaptic('tap');
          setTab(next);
        }}
        onOpenAI={() => {
          triggerHaptic('tap');
          setChatOpen(true);
        }}
      />

      <ChatSheet
        open={chatOpen}
        date={date}
        onClose={() => setChatOpen(false)}
        onDataChanged={bumpRefresh}
        onToast={showToast}
      />

      <CelebrationBurst event={burst} onDone={() => setBurst(null)} />
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
