'use strict';

/* --------------------------------------------------------------- 基础工具 */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => ymd(new Date());
const nowHM = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const hmOf = (ts) => nowHM(new Date(ts));
const mdOf = (dateStr) => String(dateStr).slice(5).replace('-', '/');
const daysAgo = (n) => new Date(Date.now() - n * 86400000);
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const r0 = (n) => Math.round(Number(n) || 0);
const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const APP_VERSION = '1.9.11';

const THEMES = [
  { id: 'green', name: '浅绿', color: '#4f9d77' },
  { id: 'orange', name: '暖橙', color: '#c4653c' },
  { id: 'blue', name: '雾蓝', color: '#3f7ea8' },
  { id: 'pink', name: '藕粉', color: '#b85c7b' },
  { id: 'purple', name: '紫藤', color: '#7a6bb0' },
  { id: 'gray', name: '石墨', color: '#5c6570' },
];

const GOALS = [
  { id: 'cut', name: '减脂', delta: -0.18 },
  { id: 'mild', name: '轻度减脂', delta: -0.1 },
  { id: 'keep', name: '维持', delta: 0 },
  { id: 'recomp', name: '增肌减脂', delta: -0.05 },
  { id: 'gain', name: '增肌', delta: 0.12 },
];
const goalName = (id) => GOALS.find((g) => g.id === id)?.name || '维持';

const MEAL_DEFAULT = 'meal';

const BODY_PARTS = ['胸', '肩', '背', '腿', '有氧', '手臂', '休息'];
const ANAEROBIC_PARTS = ['胸', '肩', '背', '腿', '手臂'];

const S = {
  profile: null,
  settings: null,
  target: null,
  date: todayStr(),
  entries: [],
  acts: [],
  month: '',
  monthEntries: [],
  monthWorkouts: [],
  workout: null,
  workoutDraft: null,
  weights: [],
  week: null,
  sheet: null,
  chat: { msgs: [], loadedAll: false, sending: false, stage: '', image: null, pending: null, search: false, query: '' },
  settingsDraft: null,
  update: { state: 'idle', pct: 0, info: null, msg: '' },
  steps: null, // { supported, steps, date, kcal, source } 自动计步状态
  hc: null, // { available, granted } Health Connect（系统步数）状态
};

/* ---------------------------------------------------- 原生插件桥接 */

function nativePlugin(name) {
  const cap = window.Capacitor;
  return cap && cap.Plugins && cap.Plugins[name] ? cap.Plugins[name] : null;
}
function isNativeApp() {
  return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
}

/* --------------------------------------------------------------- 计算 */

function calcTarget(p) {
  const w = Number(p.weight) || 60;
  const h = Number(p.height) || 168;
  const a = Number(p.age) || 28;
  const bmr = 10 * w + 6.25 * h - 5 * a + (p.sex === 'male' ? 5 : -161);
  const tdee = bmr * (Number(p.activity) || 1.375);

  const delta = GOALS.find((g) => g.id === p.goal)?.delta ?? 0;
  let target = tdee * (1 + delta);
  if (delta < 0) target = Math.min(target, tdee - 120);
  target = Math.max(target, Math.max(1200, bmr * 0.95));

  const ppk = p.goal === 'gain' ? 1.8 : delta < 0 ? 1.6 : 1.4;
  const protein = Math.round(w * ppk);
  const fat = Math.round((target * 0.27) / 9);
  const carbs = Math.max(0, Math.round((target - protein * 4 - fat * 9) / 4));

  return {
    bmr: Math.round(bmr),
    tdee: Math.round(tdee),
    kcal: Math.round(target / 10) * 10,
    bmi: +(w / Math.pow(h / 100, 2)).toFixed(1),
    weekly: +(((target - tdee) * 7) / 7700).toFixed(2),
    protein,
    carbs,
    fat,
  };
}

function sums(list) {
  return list.reduce(
    (a, e) => ({
      kcal: a.kcal + (Number(e.kcal) || 0),
      protein: a.protein + (Number(e.protein) || 0),
      carbs: a.carbs + (Number(e.carbs) || 0),
      fat: a.fat + (Number(e.fat) || 0),
    }),
    { kcal: 0, protein: 0, carbs: 0, fat: 0 }
  );
}

function groupByBatch(list) {
  const map = new Map();
  for (const e of list) {
    const key = e.batch || e.id;
    if (!map.has(key)) {
      map.set(key, {
        key,
        time: e.time || nowHM(new Date(e.createdAt || Date.now())),
        items: [],
      });
    }
    map.get(key).items.push(e);
  }
  return [...map.values()].sort((a, b) => a.time.localeCompare(b.time));
}

function fmtDate(d) {
  const dt = new Date(`${d}T00:00:00`);
  const week = '日一二三四五六'[dt.getDay()];
  const isToday = d === todayStr();
  const isYear = d.slice(0, 4) === String(new Date().getFullYear());
  const base = isYear ? `${dt.getMonth() + 1} 月 ${dt.getDate()} 日` : `${dt.getFullYear()} 年 ${dt.getMonth() + 1} 月 ${dt.getDate()} 日`;
  return { text: base, sub: isToday ? '今天' : `周${week}` };
}

function fmtShort(d) {
  const [, m, day] = d.split('-').map(Number);
  return `${m}/${day}`;
}

/* --------------------------------------------------------------- 启动 */

async function boot() {
  await Store.init();
  applyTheme(Store.settings.theme || 'green');
  S.profile = Store.profile;
  S.settings = Store.settings;
  S.target = calcTarget(S.profile);
  S.month = S.date.slice(0, 7);

  await refreshDay();
  await loadWeek();
  S.weights = await Store.weightSeries(30);
  bindUpdaterEvents();
  bindNativeEvents();
  await syncStepsIfOn();
  startStepWatch();
  loadHealthStatus();
  await syncReminders();
  renderAll();
}

/* ---------------------------------------------------- 自动计步 */

/* 步数换消耗：约每公斤体重每步 0.0005 千卡（≈100 步/分钟、3.3 MET 的走路） */
function stepsKcal(steps) {
  const w = Number(S.profile?.weight) || 60;
  return Math.round((Number(steps) || 0) * 0.0005 * w);
}

/* 跨零点守护：App 一直开着时自动滚到新的一天并重新读步数 */
let stepWatchTimer = null;
let stepWatchLastDate = null;

async function syncStepsIfOn(opts = {}) {
  if (!isNativeApp()) return;
  const stepsPlugin = nativePlugin('Steps');
  if (!stepsPlugin) return;
  if (!S.settings.stepSync) {
    S.steps = null;
    return;
  }
  /* 用户把今天的步数清零了：当天不再自动写回，跨天后自动失效 */
  if (S.settings.stepsMutedDate === todayStr()) {
    S.steps = { supported: true, muted: true, steps: 0, kcal: 0, date: todayStr() };
    /* 残留的自动记录顺手清掉，只查内存判断，不重复开事务 */
    if (S.acts.some((a) => a.auto === 'steps')) {
      await Store.clearStepsActivity(todayStr());
    }
    S.acts = await Store.activitiesBetween(S.date, S.date);
    if (!opts.silent) {
      renderHero();
      renderDay();
    }
    return;
  }
  try {
    const r = await stepsPlugin.getToday();
    if (!r || !r.supported) {
      S.steps = { supported: false, reason: r?.reason || 'no-data' };
      return;
    }
    const steps = Math.max(0, r0(r.steps));
    const kcal = stepsKcal(steps);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(r.date || '') ? r.date : todayStr();
    let shownSteps = steps;
    let shownKcal = kcal;
    /* 只在有步数时覆盖当天的自动记录；偶发读到 0 不清掉已有数据，避免误删 */
    if (steps > 0 && date === todayStr()) {
      await Store.upsertStepsActivity(date, steps, kcal);
    } else if (steps === 0 && date === todayStr()) {
      const rows = await Store.activitiesBetween(date, date);
      const kept = rows.find((a) => a.auto === 'steps' && Number(a.steps) > 0);
      if (kept) {
        shownSteps = Number(kept.steps);
        shownKcal = Number(kept.kcal) || stepsKcal(shownSteps);
      }
    }
    S.steps = { supported: true, steps: shownSteps, kcal: shownKcal, date, source: r.source || 'sensor' };
    /* 静默同步也要刷新运动列表，否则首页消耗还停留在上一次的步数 */
    S.acts = await Store.activitiesBetween(S.date, S.date);
    if (!opts.silent) {
      renderHero();
      renderDay();
    }
  } catch (e) {
    S.steps = { supported: false, reason: 'error' };
  }
}

async function checkStepDate() {
  if (!isNativeApp() || !S.settings.stepSync) return;
  const now = todayStr();
  if (now !== stepWatchLastDate) {
    /* App 一直开着跨过零点：如果原本看的是今天，就跟着滚到新的一天 */
    const wasViewingToday = S.date === stepWatchLastDate;
    stepWatchLastDate = now;
    if (wasViewingToday) {
      S.date = now;
      S.month = now.slice(0, 7);
      await refreshDay();
      await loadWeek();
    }
    await syncStepsIfOn({ silent: true });
    renderAll();
    return;
  }
  /* 缓存里的步数日期对不上（例如后台被杀后重启），静默重读一次 */
  if (S.steps?.supported && S.steps.date !== now) {
    await syncStepsIfOn({ silent: true });
    renderHero();
    renderDay();
  }
}

function startStepWatch() {
  if (stepWatchTimer || !isNativeApp() || !S.settings.stepSync) return;
  stepWatchLastDate = todayStr();
  stepWatchTimer = setInterval(checkStepDate, 30000);
}

function stopStepWatch() {
  if (stepWatchTimer) clearInterval(stepWatchTimer);
  stepWatchTimer = null;
  stepWatchLastDate = null;
}

async function enableStepSync() {
  const stepsPlugin = nativePlugin('Steps');
  if (!stepsPlugin) return toast('当前环境不支持自动计步');
  const r = await stepsPlugin.requestPermission();
  if (r && r.pending) {
    toast('请在系统弹窗里允许「身体活动」权限');
    setTimeout(async () => {
      await Store.saveSettings({ stepSync: true });
      S.settings = Store.settings;
      await syncStepsIfOn();
      startStepWatch();
      await requestHealthPermission();
      renderSettings();
    }, 900);
    return;
  }
  if (r && r.granted === false) return toast('没有「身体活动」权限，无法读取步数');
  S.settings = Store.saveSettings({ stepSync: true });
  await syncStepsIfOn();
  startStepWatch();
  await requestHealthPermission();
  renderSettings();
  if (S.steps?.supported) toast(`已开启，今天 ${S.steps.steps} 步`);
}

/* ------------------------------------------------- 系统步数（Health Connect） */

/**
 * 读 Health Connect 的当日步数，用来补齐传感器读不到的时段（关机、App 被杀）。
 * 不可用或用户拒绝都不影响传感器那条路。
 */
async function requestHealthPermission(opts = {}) {
  const p = nativePlugin('Steps');
  if (!p || !p.healthStatus) return null;
  try {
    const st = await p.healthStatus();
    S.hc = { available: !!st?.available, granted: !!st?.granted };
    if (!S.hc.available) return S.hc;
    if (S.hc.granted && !opts.force) return S.hc;
    const r = await p.requestHealthPermission();
    S.hc = { available: !!r?.available, granted: !!r?.granted };
    if (S.hc.granted) {
      await syncStepsIfOn({ silent: true });
      renderHero();
      renderDay();
      renderSettings();
      toast('已接入系统步数，关机期间的步数也能补上');
    }
    return S.hc;
  } catch (e) {
    S.hc = S.hc || { available: false, granted: false };
    return S.hc;
  }
}

/** 恢复今天的自动计步：清掉静音标记，立刻重读一次 */
async function resumeSteps() {
  S.settings = Store.saveSettings({ stepsMutedDate: '' });
  await syncStepsIfOn();
  startStepWatch();
  renderHero();
  renderDay();
  if (S.sheet === 'settings') renderSettings();
  toast('已恢复自动计步');
}

/** 只查状态，不弹授权页（用来渲染设置项） */
async function loadHealthStatus() {
  if (!S.settings?.stepSync) return;
  const p = nativePlugin('Steps');
  if (!p || !p.healthStatus) {
    /* 老版本 APK 没有这个方法，按不可用处理，别一直显示「检测中」 */
    S.hc = { available: false, granted: false };
    return;
  }
  try {
    const st = await p.healthStatus();
    const next = { available: !!st?.available, granted: !!st?.granted };
    const changed = !S.hc || S.hc.available !== next.available || S.hc.granted !== next.granted;
    S.hc = next;
    if (changed && S.sheet === 'settings') renderSettings();
  } catch (e) {
    /* 老版本 APK 没有这个方法，忽略 */
  }
}

/* ---------------------------------------------------- 提醒 */

function reminderItems() {
  const cfg = S.settings.reminders || {};
  const items = [];
  (cfg.times || []).forEach((t, i) => {
    const [h, m] = String(t).split(':').map(Number);
    if (!Number.isFinite(h)) return;
    items.push({ id: 200 + i, hour: h, minute: m || 0, title: '食刻 · 该记一餐了', body: '点一下直接说你吃了什么' });
  });
  if (cfg.water) {
    /* 9–21 点每 2 小时一次喝水提醒 */
    let id = 300;
    for (let h = 9; h <= 21; h += 2) {
      items.push({ id: id++, hour: h, minute: 0, title: '喝口水 💧', body: '补充水分，别只记吃的' });
    }
  }
  return items;
}

async function toggleReminders(on) {
  const np = nativePlugin('Notify');
  if (!np) return toast('当前环境不支持本地提醒');
  if (!on) {
    await Store.saveSettings({ reminders: { ...(S.settings.reminders || {}), enabled: false } });
    S.settings = Store.settings;
    try { await np.cancel({ ids: reminderItems().map((x) => x.id) }); } catch (e) { /* 忽略 */ }
    renderSettings();
    toast('已关闭提醒');
    return;
  }
  const st = await np.status().catch(() => ({}));
  if (st && st.notification === false) {
    const r = await np.requestPermission().catch(() => null);
    if (r && r.pending) {
      toast('请在系统弹窗里允许通知');
      setTimeout(() => toggleReminders(true), 900);
      return;
    }
  }
  const r = await np.schedule({ items: reminderItems() }).catch(() => null);
  if (r && r.ok === false) return toast('没有通知权限，无法设置提醒');
  await Store.saveSettings({ reminders: { ...(S.settings.reminders || {}), enabled: true } });
  S.settings = Store.settings;
  renderSettings();
  toast('已设置饭点与喝水提醒');
  if (st && st.alarm === false) {
    /* 精确闹钟被系统限制，提示用户去开（国产 ROM 常见） */
    toast('部分机型需允许「精确闹钟」才能准时提醒');
    try { await np.openAlarmSettings(); } catch (e) { /* 忽略 */ }
  }
}

/* 启动时若已开启提醒，重新挂一次闹钟（重启手机后 AlarmManager 会丢失） */
async function syncReminders() {
  if (!isNativeApp()) return;
  if (!S.settings.reminders?.enabled) return;
  const np = nativePlugin('Notify');
  if (!np) return;
  try {
    const st = await np.status();
    if (st && st.notification === false) return;
    await np.schedule({ items: reminderItems() });
  } catch (e) { /* 忽略 */ }
}

function renderAll() {
  renderHero();
  renderAI();
  renderDay();
}

async function refreshDay() {
  const [entries, acts, workout] = await Promise.all([
    Store.entriesBetween(S.date, S.date),
    Store.activitiesBetween(S.date, S.date).catch(() => []),
    Store.workoutOf(S.date).catch(() => null),
  ]);
  S.entries = entries;
  S.acts = acts;
  S.workout = workout;
}

/* 当天运动消耗合计 */
function burnedOf(list) {
  return (list || []).reduce((a, b) => a + (Number(b.kcal) || 0), 0);
}

/* --------------------------------------------------------------- 顶部 */

function renderHero() {
  const t = S.target;
  const sum = sums(S.entries);
  const burned = burnedOf(S.acts);
  const net = sum.kcal - burned;
  const pct = t.kcal ? net / t.kcal : 0;
  const C = 2 * Math.PI * 48;
  const color = pct > 1.05 ? '#bd4438' : pct < 0.6 && net > 0 ? '#a97a1c' : 'var(--accent)';
  const left = t.kcal - Math.round(net);
  const d = fmtDate(S.date);

  const tip =
    sum.kcal === 0 && burned === 0
      ? '还没记录，点下面的 ＋ 说一句就行'
      : left >= 0
        ? `还能吃 ${left} 千卡`
        : `超出 ${-left} 千卡`;

  $('#hero').innerHTML = `
    <div class="hero-top">
      <button class="hero-date" type="button" data-act="month">
        ${d.text}<em>${d.sub}</em>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6l6 6-6 6"/></svg>
      </button>
      <span class="hero-top-sp"></span>
      ${workoutPill()}
    </div>
    <div class="hero-main">
      <div class="hero-ring">
        <svg width="112" height="112" viewBox="0 0 112 112" aria-hidden="true">
          <circle cx="56" cy="56" r="48" fill="none" stroke="var(--line-soft)" stroke-width="10"/>
          <circle cx="56" cy="56" r="48" fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round"
            stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${(C * (1 - clamp(pct, 0, 1))).toFixed(1)}"/>
        </svg>
        <div class="rt"><b>${r0(net)}</b><em>${burned > 0 ? '净千卡' : '千卡'}</em></div>
      </div>
      <div class="hero-side">
        <div class="hero-left"><b>${r0(net)}</b>/ ${t.kcal} 千卡</div>
        <div class="hero-target">目标 ${t.kcal}${
          burned > 0 ? ` · 吃 ${r0(sum.kcal)} 动 −${r0(burned)}` : ` · 基础代谢 ${t.bmr}`
        }</div>
        <div class="hero-tip ${sum.kcal === 0 ? '' : left >= 0 ? 'ok' : 'over'}">${tip}</div>
      </div>
    </div>
    ${stepsStrip()}
    <div class="macros">
      ${macroCell('碳水', sum.carbs, t.carbs)}
      ${macroCell('蛋白', sum.protein, t.protein)}
      ${macroCell('脂肪', sum.fat, t.fat)}
    </div>`;
  pushWidget();
}

/* 训练/休息的简短展示：顶部小入口和月历格子共用 */
function workoutShort(w) {
  if (!w) return '';
  if (w.kind === 'rest') return '休息';
  const parts = w.parts || [];
  if (!parts.length) return w.note ? String(w.note).slice(0, 4) : '训练';
  return parts.slice(0, 2).join('·') + (parts.length > 2 ? '等' : '');
}

/* 月历配色：无氧橙 / 有氧蓝 / 休息绿；无氧+有氧混合用橙蓝渐变 */
function workoutTone(w) {
  if (!w) return '';
  if (w.kind === 'rest') return 'rest';
  const parts = w.parts || [];
  const anaerobic = parts.some((p) => ANAEROBIC_PARTS.includes(p));
  const aerobic = parts.includes('有氧');
  if (anaerobic && aerobic) return 'mixed';
  if (aerobic) return 'aerobic';
  if (anaerobic) return 'anaerobic';
  return '';
}

function workoutPill() {
  const w = S.workout;
  const label = w ? (w.kind === 'rest' ? '今天休息' : `练 ${workoutShort(w)}`) : '记训练 / 休息';
  return `<button class="hero-workout ${w ? w.kind : ''}" type="button" data-act="workout" aria-label="记录训练或休息">${esc(label)}</button>`;
}

/* 把今日汇总推给桌面小组件（只推今天，历史日期不覆盖） */
function pushWidget() {
  if (!isNativeApp()) return;
  const wp = nativePlugin('Widget');
  if (!wp || S.date !== todayStr()) return;
  const sum = sums(S.entries);
  const burned = burnedOf(S.acts);
  try {
    wp.update({
      date: todayStr(),
      kcal: Math.round(sum.kcal),
      target: S.target.kcal,
      burned: Math.round(burned),
      steps: S.steps?.supported ? S.steps.steps : 0,
    }).catch(() => {});
  } catch (e) { /* 忽略 */ }
}

/* 自动计步条：步行已作为运动计入 burned，这里只做展示与快捷授权 */
function stepsStrip() {
  const st = S.steps;
  if (!S.settings.stepSync || S.date !== todayStr()) return '';
  if (!st) return '';
  if (st.muted) {
    return `<div class="steps-strip off"><span>自动计步 · 今天的步数已清零</span><button type="button" data-act="stepResume">恢复</button></div>`;
  }
  if (!st.supported) {
    const why = st.reason === 'no-permission' ? '需要「身体活动」权限' : '这台设备没有计步传感器';
    return `<div class="steps-strip off"><span>自动计步 · ${why}</span><button type="button" data-act="stepRetry">重试</button></div>`;
  }
  return `<div class="steps-strip">
    <span class="si">👣</span>
    <span>今日 <b>${st.steps.toLocaleString('zh-CN')}</b> 步</span>
    ${st.source === 'health' ? '<em class="src">系统</em>' : ''}
    <span class="sp"></span>
    <span class="sk">已计入 −${st.kcal} 千卡</span>
  </div>`;
}

function macroCell(name, value, goal) {
  const p = goal ? clamp((value / goal) * 100, 0, 100) : 0;
  return `<div class="macro"><em>${name}</em><b>${r0(value)}<i>/${goal}g</i></b>
    <div class="mbar"><i style="width:${p}%"></i></div></div>`;
}

/* ------------------------------------------------------------ AI 分析 */

function readCache(key) {
  try {
    return JSON.parse(localStorage.getItem(`shike.${key}`) || 'null');
  } catch {
    return null;
  }
}
function writeCache(key, val) {
  try {
    localStorage.setItem(`shike.${key}`, JSON.stringify(val));
  } catch {
    /* 忽略 */
  }
}

async function loadWeek() {
  const to = todayStr();
  const from = ymd(daysAgo(6));
  const rows = await Store.entriesBetween(from, to);
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = ymd(daysAgo(i));
    const list = rows.filter((e) => e.date === d);
    days.push({
      date: d,
      count: list.length,
      meals: new Set(list.map((e) => e.batch || e.id)).size,
      ...sums(list),
    });
  }
  S.week = { from, to, days, analysis: null, loading: false };
  const sig = weekSig(days);
  const cached = readCache(`analysis.${to}`);
  if (cached && cached.sig === sig) {
    S.week.analysis = cached.data;
    S.week.at = cached.at || null;
  } else if (S.settings.apiKey && days.some((d) => d.count)) runWeekAnalysis();
}

function weekSig(days) {
  return days.map((d) => `${d.kcal}/${d.protein}/${d.meals}`).join('|') + '#' + S.target.kcal;
}

async function runWeekAnalysis(force, opts = {}) {
  if (!S.week || S.week.loading) return;
  if (!S.settings.apiKey) {
    toast('先去设置里填 API Key');
    return;
  }
  S.week.loading = true;
  renderAI();
  try {
    const todayKey = todayStr();
    const todayDay = S.week.days.find((d) => d.date === todayKey) || null;
    /* 以昨天为基准；昨天没记录就往前找最近有记录的一天 */
    const basis = [...S.week.days].reverse().find((d) => d.date !== todayKey && d.count > 0) || null;

    const data = await Store.weekAnalysis({
      days: S.week.days,
      target: S.target,
      profile: S.profile,
      avoid: opts.avoid || [],
      basis,
      today: todayDay,
      now: `${todayKey} ${nowHM()}`,
    });
    S.week.analysis = data;
    S.week.at = Date.now();
    writeCache(`analysis.${S.week.to}`, { sig: weekSig(S.week.days), data, at: S.week.at });
  } catch (e) {
    toast(e.message);
  } finally {
    S.week.loading = false;
    renderAI();
  }
}

/* 换一批：把这次的菜名带回去，让模型避开 */
async function refreshRecipes() {
  if (S.week?.loading) return;
  const avoid = (S.week?.analysis?.recipes || []).map((r) => r.name);
  await runWeekAnalysis(true, { avoid });
}

function renderAI() {
  const w = S.week;
  if (!w) return;
  const a = w.analysis;
  const hasData = w.days.some((d) => d.count);
  const btn = !a && hasData ? `<button class="link" type="button" data-act="reanalyze">生成分析</button>` : '';
  const refresh = a
    ? `<button class="ai-ref" type="button" data-act="refreshRecipes" ${w.loading ? 'disabled' : ''} aria-label="换一批推荐">
         ${ICONS.refresh}<span>换一批</span></button>`
    : '';
  const stamp = a && w.at ? `<span class="ai-stamp">${hmOf(w.at)} 更新</span>` : '';

  const todayDay = (w.days || []).find((d) => d.date === todayStr());
  const todayLine = !todayDay || !todayDay.meals
    ? '今天还没有记录'
    : `今天已 ${todayDay.meals} 顿 · ${r0(todayDay.kcal)} 千卡`;
  const basisDay = a && a.basisDate ? (w.days || []).find((d) => d.date === a.basisDate) : null;
  const basisText = !a
    ? ''
    : a.basisDate
      ? `${a.basisDate === ymd(daysAgo(1)) ? '依据昨天' : `依据 ${mdOf(a.basisDate)}`}（${r0(basisDay?.kcal || 0)} 千卡 · ${basisDay?.meals || 0} 顿）`
      : '昨天没有记录，先给一份常规搭配';

  $('#aiCard').innerHTML = `
    <div class="ai-head">
      <h2>AI 分析</h2><span>今天的推荐</span>
      <span class="sp"></span>${stamp}${refresh}${btn}
    </div>
    ${a ? `<div class="ai-basis">${basisText}${todayLine ? ' · ' + todayLine : ''}</div>` : ''}
    ${w.loading ? '<div class="ai-loading"><span class="spin"></span> 正在看这 7 天的记录…</div>' : ''}
    ${!w.loading && a
      ? `<div class="ai-body">
          <div class="ai-sum">${a.basisDate ? `<span class="ai-score">评分 <b>${a.score}</b></span>` : ''}${esc(a.summary)}</div>
          ${a.basisDate && Array.isArray(a.missing) && a.missing.length
            ? `<div class="ai-tags">${a.missing.map((m) => `<span>${esc(m)}</span>`).join('')}</div>`
            : ''}
          ${Array.isArray(a.recipes) && a.recipes.length
            ? `<div class="recipes">${a.recipes
                .map(
                  (r) => `<div class="recipe">
                    <div class="r-top"><b>${esc(r.name)}</b><span>${r0(r.kcal)} 千卡</span></div>
                    <em>${esc(r.why)}</em>
                  </div>`
                )
                .join('')}</div>`
            : ''}
          ${a.advice ? `<div class="ai-advice">${esc(a.advice)}</div>` : ''}
        </div>`
      : ''}
    ${!w.loading && !a ? `<p class="ai-empty">${hasData ? '点右上角「生成分析」，让 AI 看看这几天吃得怎么样。' : '记录几天之后，这里会出现趋势和调整建议。'}</p>` : ''}`;
}

/* ---------------------------------------------------------------- 记录 */

function renderDay() {
  const groups = groupByBatch(S.entries);
  const sum = sums(S.entries);
  const acts = S.acts || [];
  const burned = burnedOf(acts);

  $('#dayList').innerHTML = `
    <div class="day-title">
      <h2>今天吃了什么</h2>
      <span>${groups.length} 次 · ${r0(sum.kcal)} 千卡${burned ? ` · 动 −${r0(burned)}` : ''}</span>
      <button class="act-add" type="button" data-act="addAct">+ 运动</button>
    </div>
    ${
      groups.length
        ? groups.map(groupHtml).join('')
        : `<div class="day-empty">还没有记录。<br>点下面的 ＋ 说一句「中午吃了牛肉面」，或者拍张照片。</div>`
    }
    ${
      acts.length
        ? `<div class="group act-group">
            <div class="group-head">
              <span class="group-time">运动</span>
              <span class="group-kcal">−${r0(burned)} 千卡</span>
              <span class="sp"></span>
              <span class="group-macro">${acts.length} 项</span>
            </div>
            ${acts
              .map(
                (a) => `<div class="food act">
                  <span class="nm">${esc(a.name)}${
                    a.minutes ? `<em>${r0(a.minutes)} 分钟</em>` : ''
                  }${a.steps ? `<em>${r0(a.steps)} 步</em>` : ''}</span>
                  <span class="kc">−${r0(a.kcal)}</span>
                  ${
                    a.auto === 'steps'
                      ? `<span class="autotag">自动</span><button class="x" type="button" data-del-act="${esc(a.id)}" data-auto-steps="1" aria-label="清零今天的步数">×</button>`
                      : `<button class="x" type="button" data-del-act="${esc(a.id)}" aria-label="删除">×</button>`
                  }
                </div>`
              )
              .join('')}
          </div>`
        : ''
    }`;
}

function groupHtml(g) {
  const s = sums(g.items);
  return `<div class="group">
    <div class="group-head">
      <span class="group-time">${esc(g.time)}</span>
      <span class="group-kcal">${r0(s.kcal)} 千卡</span>
      <span class="sp"></span>
      <span class="group-macro">碳 ${r0(s.carbs)} · 蛋 ${r0(s.protein)} · 脂 ${r0(s.fat)}</span>
    </div>
    ${g.items
      .map((e) => {
        const tag =
          e.source === 'db' ? '<i class="src">库</i>'
          : e.source === 'recipe' ? '<i class="src r">拆</i>'
          : e.source === 'web' ? '<i class="src w">网</i>'
          : e.source === 'ai' ? '<i class="src a">估</i>'
          : '';
        return `<div class="food" data-edit="${esc(e.id)}">
          <span class="nm">${esc(e.name)}${e.grams ? `<em>${r0(e.grams)}g</em>` : ''}${tag}</span>
          <span class="kc">${r0(e.kcal)}</span>
          <button class="x" type="button" data-del="${esc(e.id)}" aria-label="删除">×</button>
        </div>`;
      })
      .join('')}
  </div>`;
}

/* ---------------------------------------------------------------- 弹层 */

function openSheet(type) {
  S.sheet = type;
  const sheet = $('#sheet');
  sheet.style.height =
    type === 'food' ? '50%' : type === 'act' ? '66%' : type === 'workout' ? '66%' : type === 'chat' ? '84%' : type === 'weight' ? '84%' : '92%';
  renderSheet();
  const scrim = $('#scrim');
  scrim.hidden = false;
  requestAnimationFrame(() => {
    scrim.classList.add('show');
    sheet.classList.add('open');
  });
  document.body.style.overflow = 'hidden';
}

function closeSheet() {
  if (!S.sheet) return;
  const sheet = $('#sheet');
  S.sheet = null;
  sheet.classList.remove('open');
  $('#scrim').classList.remove('show');
  document.body.style.overflow = '';
  setTimeout(() => {
    if (!S.sheet) {
      $('#scrim').hidden = true;
      $('#sheetInner').innerHTML = '';
    }
  }, 300);
}

function renderSheet() {
  const map = {
    chat: renderChat,
    weight: renderWeight,
    settings: renderSettings,
    month: renderMonth,
    food: renderFoodEditor,
    act: renderActEditor,
    workout: renderWorkoutEditor,
  };
  const fn = map[S.sheet];
  if (fn) fn();
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), 2400);
}

/* ---------------------------------------------------------------- 聊天 */

const CHAT_INTRO = {
  title: '想吃什么，说一句就行',
  text: '比如「中午吃了牛肉面和卤蛋」，我会帮你记下热量和三大营养素。也可以直接问「今天还能吃什么」。',
  sugg: ['中午吃了牛肉面和卤蛋', '下午喝了杯拿铁', '今天还能吃多少'],
};

/* ------------------------------------------------------- 记运动 */

/* MET 值：千卡 = MET × 体重(kg) × 小时 */
const ACT_TYPES = [
  ['走路', 3.0],
  ['快走', 4.3],
  ['跑步', 9.5],
  ['骑行', 7.0],
  ['健身', 6.0],
  ['游泳', 8.5],
  ['跳绳', 12.0],
  ['爬楼', 8.0],
  ['瑜伽', 3.0],
];

function actKcal(type, minutes) {
  const w = Number(S.profile.weight) || 60;
  const met = (ACT_TYPES.find(([n]) => n === type) || ACT_TYPES[0])[1];
  return Math.round((met * w * (Number(minutes) || 0)) / 60);
}

function openActEditor() {
  S.actDraft = { type: '走路', minutes: 30 };
  openSheet('act');
}

function renderActEditor() {
  const st = S.actDraft || { type: '走路', minutes: 30 };
  const kcal = actKcal(st.type, st.minutes);
  $('#sheetInner').innerHTML = `
    <div class="sheet-head">
      <h2>记运动</h2>
      <span class="sub">${S.date === todayStr() ? '今天' : S.date}</span>
      <span class="sp"></span>
      <button class="fe-close" type="button" data-act="close">完成</button>
    </div>
    <div class="set-group">
      <div class="chips">
        ${ACT_TYPES.map(
          ([n]) => `<button class="chip ${st.type === n ? 'on' : ''}" type="button" data-act-type="${n}">${n}</button>`
        ).join('')}
      </div>
      <div class="set-row"><span class="lab">名称</span><input type="text" id="actName" value="${esc(st.type)}" maxlength="16"></div>
      <div class="set-row"><span class="lab">时长</span><input type="number" id="actMin" inputmode="numeric" min="1" step="5" value="${st.minutes}"><span class="val">分钟</span></div>
      <div class="set-row"><span class="lab">消耗</span><input type="number" id="actKcal" inputmode="numeric" min="1" value="${kcal}"><span class="val">千卡</span></div>
    </div>
    <div class="fe-actions">
      <button class="fe-save" type="button" data-act="saveAct">保存</button>
    </div>
    <div class="fe-tip">按体重 ${Math.round(Number(S.profile.weight) || 60)}kg 与运动强度估的，可以手动改。</div>
  `;
}

/* ------------------------------------------------- 训练 / 休息记录 */

function openWorkout() {
  const w = S.workout;
  S.workoutDraft = w
    ? {
        kind: w.kind === 'rest' ? 'rest' : 'train',
        parts: (w.parts || []).filter((p) => BODY_PARTS.includes(p)),
        custom: (w.parts || []).filter((p) => !BODY_PARTS.includes(p)).join('、'),
        note: w.note || '',
      }
    : { kind: 'train', parts: [], custom: '', note: '' };
  openSheet('workout');
}

function renderWorkoutEditor() {
  const d = S.workoutDraft || { kind: 'train', parts: [], custom: '', note: '' };
  const isRest = d.kind === 'rest';
  $('#sheetInner').innerHTML = `
    <div class="sheet-head">
      <h2>训练 / 休息</h2>
      <span class="sub">${S.date === todayStr() ? '今天' : S.date}</span>
      <span class="sp"></span>
      <button class="fe-close" type="button" data-act="close">完成</button>
    </div>
    <div class="set-group">
      <div class="set-title">今天练了哪几项？休息和训练互斥</div>
      <div class="chips">
        ${BODY_PARTS.map((p) => {
          const on = p === '休息' ? isRest : !isRest && d.parts.includes(p);
          return `<button class="chip ${on ? 'on' : ''} ${p === '休息' ? 'rest' : ''}" type="button" data-part="${p}">${p}</button>`;
        }).join('')}
      </div>
      <div class="set-row"><span class="lab">补充部位</span><input type="text" id="wkCustom" placeholder="选填，如：小腿、斜方肌" maxlength="30" value="${esc(d.custom || '')}"></div>
      ${isRest ? '<div class="wk-rest-note">已标记休息，日历上会显示休息日。</div>' : ''}
    </div>
    <div class="set-group">
      <div class="set-row"><span class="lab">备注</span><input type="text" id="wkNote" placeholder="选填，如：卧推 40kg × 8" maxlength="60" value="${esc(d.note)}"></div>
    </div>
    <div class="fe-actions">
      ${S.workout ? '<button class="fe-del" type="button" data-act="wkDelete">清除记录</button>' : ''}
      <button class="fe-save" type="button" data-act="saveWorkout">保存</button>
    </div>`;
}

function syncWorkoutInputs() {
  const d = S.workoutDraft;
  if (!d) return;
  const custom = $('#wkCustom');
  const note = $('#wkNote');
  if (custom) d.custom = custom.value;
  if (note) d.note = note.value;
}

/* ------------------------------------------------------- 改份量 */

function openFoodEditor(row) {
  S.edit = row;
  openSheet('food');
  setTimeout(() => $('#feGrams')?.select?.(), 260);
}

function kcalPreview(row, grams) {
  const g = Math.max(1, Number(grams) || 0);
  if (row.per100 && Number(row.per100.kcal) > 0) return Math.round((row.per100.kcal * g) / 100);
  return Math.round(((Number(row.kcal) || 0) * g) / Math.max(1, Number(row.grams) || 1));
}

function renderFoodEditor() {
  const e = S.edit;
  if (!e) return closeSheet();
  const g = Math.round(Number(e.grams) || 0);
  const p = e.per100;
  $('#sheetInner').innerHTML = `
    <div class="sheet-head">
      <h2>改份量</h2>
      <span class="sp"></span>
      <button class="fe-close" type="button" data-act="close">完成</button>
    </div>
    <div class="set-group">
      <div class="set-row"><span class="lab">名称</span><input type="text" id="feName" value="${esc(e.name)}" maxlength="24"></div>
      <div class="set-row"><span class="lab">份量</span><input type="number" id="feGrams" inputmode="decimal" min="1" step="5" value="${g}"><span class="val">克</span></div>
      <div class="set-row"><span class="lab">这条热量</span><span class="val" id="feKcal">${r0(kcalPreview(e, g))} 千卡</span></div>
      ${
        p
          ? `<div class="set-row"><span class="lab">每 100 克</span><span class="val">${r0(p.kcal)} 千卡 · 蛋 ${r0(p.protein)} · 碳 ${r0(p.carbs)} · 脂 ${r0(p.fat)}</span></div>`
          : ''
      }
    </div>
    <div class="fe-actions">
      <button class="fe-del" type="button" data-act="fe-del">删除这条</button>
      <button class="fe-save" type="button" data-act="fe-save">保存</button>
    </div>
    <div class="fe-tip">改完会自动重算这一条的热量与三大营养素，当天合计跟着变。</div>
  `;
}

async function openChat() {
  openSheet('chat');
  S.chat.search = false;
  S.chat.image = null;
  S.chat.pending = null;
  S.chat.plusOpen = false;
  const msgs = await Store.messagesSince(daysAgo(7).setHours(0, 0, 0, 0));
  S.chat.msgs = msgs;
  S.chat.loadedAll = msgs.length === 0;
  if (S.sheet === 'chat') renderChat();
}

function renderChat() {
  const c = S.chat;
  $('#sheetInner').innerHTML = `
    <div class="sheet-head">
      <div><h2>记一笔</h2><div class="sub">${fmtDate(S.date).text} · 已摄入 ${r0(sums(S.entries).kcal)} 千卡</div></div>
      <span class="sp"></span>
      <button class="icon-btn" type="button" data-act="close" aria-label="收起">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
      </button>
    </div>
    ${c.search ? searchPane() : chatScrollHtml()}
    ${c.search ? '' : chatBarHtml()}`;

  if (!c.search) {
    const sc = $('#chatScroll');
    if (sc) sc.scrollTop = sc.scrollHeight;

    const ta = $('#chatText');
    if (ta) {
      ta.addEventListener('input', () => {
        ta.style.height = 'auto';
        ta.style.height = Math.min(110, ta.scrollHeight) + 'px';
        syncSendBtn();
      });
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && window.innerWidth > 640) {
          e.preventDefault();
          submitChat();
        }
      });
    }

    const note = $('#photoNote');
    if (note) {
      note.addEventListener('input', () => {
        if (S.chat.pending) S.chat.pending.note = note.value;
      });
      note.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submitChat();
        }
      });
    }
    syncSendBtn();
  } else {
    const input = $('#foodSearch');
    if (input) {
      input.addEventListener('input', onSearchInput);
      input.focus();
    }
    runSearch(c.query || '');
  }

  $$('#sheetInner .file-input').forEach((input) => {
    input.addEventListener('change', (ev) => {
      const files = Array.from(ev.target.files || []);
      if (!files.length) return;
      ev.target.value = '';
      if (input.id === 'chat-label') sendLabelPhotos(files);
      else pickChatPhoto(files);
    });
  });
}

function chatScrollHtml() {
  const c = S.chat;
  if (!c.msgs.length) {
    return `<div class="chat-scroll" id="chatScroll">
      <div class="chat-empty">
        <b>${CHAT_INTRO.title}</b>${CHAT_INTRO.text}
        <div class="chat-sugg">${CHAT_INTRO.sugg.map((s) => `<button type="button" data-sugg="${esc(s)}">${esc(s)}</button>`).join('')}</div>
      </div>
    </div>`;
  }
  return `<div class="chat-scroll" id="chatScroll">
    ${c.loadedAll ? '' : '<button class="chat-more" type="button" data-act="more">加载更早的消息</button>'}
    ${c.msgs.map((m, i) => msgHtml(m, i === c.msgs.length - 1)).join('')}
    ${
      c.sending
        ? `<div class="msg ai"><div class="bubble"><span class="typing"><i></i><i></i><i></i></span>${
            c.stage ? `<div class="stage">${esc(c.stage)}</div>` : ''
          }</div></div>`
        : ''
    }
  </div>`;
}

function msgHtml(m, isLast) {
  const time = new Date(m.ts);
  const t = `${pad(time.getHours())}:${pad(time.getMinutes())}`;
  const img = m.meta && m.meta.image ? `<img src="${m.meta.image}" alt="">` : '';
  /* AI 在等用户点头时，气泡右下角给个 ✓，点一下等于回「就这样」 */
  const ok =
    m.ask && isLast && !S.chat.sending
      ? '<button class="msg-ok" type="button" data-ask-ok="1" aria-label="就这样，按你说的执行">✓</button>'
      : '';
  return `<div class="msg ${m.role === 'user' ? 'user' : 'ai'}">
    <div class="bubble">${img}${esc(m.content)}</div>
    <span class="msg-time">${t}</span>${ok}
  </div>`;
}

/* 等的时候告诉用户在干什么，比只有三个点踏实 */
function setStage(text) {
  S.chat.stage = text || '';
  if (S.sheet === 'chat') renderChat();
}

function chatBarHtml() {
  const c = S.chat;
  const pend = c.pending
    ? `<div class="photo-pend">
        <div class="pp-thumbs">
          ${(c.pending.shots || [])
            .map((sh, i) => `<img src="${sh.thumb}" alt="" data-shot="${i}" title="点一下移除">`)
            .join('')}
        </div>
        <div class="pp-body">
          <div class="pp-kind">
            <button type="button" data-kind="meal" class="${c.pending.kind !== 'label' ? 'on' : ''}">当一餐算</button>
            <button type="button" data-kind="label" class="${c.pending.kind === 'label' ? 'on' : ''}">当营养表读</button>
          </div>
          <input id="photoNote" type="text" placeholder="补充描述，如 米饭200g" value="${esc(c.pending.note || '')}"
            ${c.sending ? 'disabled' : ''} autocomplete="off">
          <div class="pp-refs">
            ${[
              ['碗口11cm', '小碗'],
              ['碗口13cm', '中碗'],
              ['碗口17cm', '大碗'],
              ['盘子21cm', '盘子'],
            ]
              .map(
                ([v, label]) =>
                  `<button type="button" data-ref="${v}" class="${String(c.pending.note || '').includes(v) ? 'on' : ''}">${label}</button>`
              )
              .join('')}
          </div>
        </div>
        <button class="pp-x" type="button" data-act="dropPhoto" aria-label="移除照片">×</button>
      </div>`
    : '';
  return `<div class="chat-bar">
    ${pend}
    <div class="plus-row" id="plusRow" ${c.plusOpen ? '' : 'hidden'}>
      <label class="pl">
        <input class="file-input" id="chat-camera" type="file" accept="image/*" capture="environment">
        ${ICONS.camera}<span>拍照</span>
      </label>
      <label class="pl">
        <input class="file-input" id="chat-gallery" type="file" accept="image/*" multiple>
        ${ICONS.image}<span>相册</span>
      </label>
      <label class="pl">
        <input class="file-input" id="chat-label" type="file" accept="image/*" multiple>
        ${ICONS.label}<span>营养表</span>
      </label>
      <button type="button" data-act="openSearch">${ICONS.search}<span>搜食物</span></button>
    </div>
    <div class="chat-input-row">
      <button class="round-btn" type="button" data-act="plus" aria-label="更多">${ICONS.plus}</button>
      <textarea id="chatText" rows="1" placeholder="说说你吃了什么…"></textarea>
      <button class="round-btn send" type="button" data-act="send" aria-label="发送">${ICONS.send}</button>
    </div>
  </div>`;
}

async function appendMessage(msg) {
  const saved = await Store.addMessage(msg);
  S.chat.msgs.push(saved);
  return saved;
}

/* 把聊天里 AI 说的「已改成 30g」真正落到记录上：按名字 + 时间找最近的一条 */
async function applyChatFix(fix) {
  const key = String(fix.name || '').trim();
  if (!key) return { ok: false };
  const norm = (x) => String(x || '').replace(/\s/g, '');
  const pool = S.entries
    .filter((e) => e.date === todayStr())
    .slice()
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const same = (e) => norm(e.name).includes(norm(key)) || norm(key).includes(norm(e.name));

  let hit = fix.time ? pool.find((e) => e.time === fix.time && same(e)) : null;
  if (!hit) hit = pool.find(same);
  if (!hit) return { ok: false };

  if (fix.delete) {
    await Store.deleteEntry(hit.id);
    return { ok: true, action: 'delete', name: hit.name };
  }

  const patch = {};
  if (fix.grams && Number(fix.grams) > 0) patch.grams = Math.round(Number(fix.grams));
  if (fix.newName) patch.name = fix.newName;
  if (!Object.keys(patch).length) return { ok: false };

  if (patch.name) await Store.updateEntry(hit.id, { name: patch.name });
  await Store.rematchEntry(hit.id);
  const saved = await Store.updateEntry(hit.id, patch);
  return { ok: true, action: 'update', name: hit.name, row: saved };
}

async function sendChat(textOverride) {
  const ta = $('#chatText');
  const text = String(textOverride || ta?.value || '').trim();
  if (!text || S.chat.sending) return;

  if (ta) {
    ta.value = '';
    ta.style.height = 'auto';
  }

  await appendMessage({ role: 'user', content: text, ts: Date.now() });
  S.chat.sending = true;
  renderChat();

  try {
    const history = S.chat.msgs.filter((m) => m.role === 'user' || m.role === 'ai').slice(-11, -1);
    setStage('正在看要改哪条');
    const res = await Store.chatAgent({
      history,
      text,
      context: {
        today: todayStr(),
        eaten: sums(S.entries.filter((e) => e.date === todayStr())),
        burned: S.date === todayStr() ? burnedOf(S.acts) : 0,
        target: S.target,
      },
    });

    /* 工具真的动过数据，就把做了哪几件事列出来，用户看得见才敢信 */
    let reply = res.reply;
    const acted = (res.steps || []).filter((s) => s.wrote && s.summary);
    if (acted.length) reply += `\n${acted.map((s) => `· ${s.summary}`).join('\n')}`;
    /* 失败的步骤要如实说清楚是哪一步、为什么，别再用一句含糊的提示糊过去 */
    const failed = (res.steps || []).filter((s) => s.ok === false);
    if (failed.length) {
      const why = failed.map((s) => s.error || `${s.name} 没成功`).join('；');
      reply += `\n⚠️ ${why}`;
    }

    await appendMessage({ role: 'ai', content: reply, ts: Date.now(), ask: !!res.ask && !acted.length });

    if (res.touched) {
      /* Agent 可能改了设置（例如删自动步数后把当天静音），跟着同步一次 */
      S.settings = Store.settings;
      if (S.date !== todayStr()) S.date = todayStr();
      if (S.settings.stepsMutedDate === todayStr()) {
        /* 静音当天就把自动记录清干净，避免残留记录继续算消耗 */
        await Store.clearStepsActivity(todayStr());
        S.steps = { supported: true, muted: true, steps: 0, kcal: 0, date: todayStr() };
      }
      await refreshDay();
      await loadWeek();
      renderHero();
      renderDay();
      renderAI();
    }
  } catch (e) {
    await appendMessage({ role: 'ai', content: `出了点问题：${e.message}`, ts: Date.now() });
  } finally {
    S.chat.sending = false;
    S.chat.stage = '';
    if (S.sheet === 'chat') renderChat();
  }
}

function syncSendBtn() {
  const btn = $('.round-btn.send');
  if (!btn) return;
  const text = String($('#chatText')?.value || '').trim();
  btn.disabled = S.chat.sending || (!text && !S.chat.pending);
}

function submitChat() {
  if (S.chat.pending && S.chat.pending.kind === 'label') {
    return sendLabelShots(S.chat.pending.shots);
  }
  if (S.chat.pending) {
    /* 待发送照片时，输入框里打的字并进描述里一起用 */
    const extra = String($('#chatText')?.value || '').trim();
    if (extra) {
      const noteInput = $('#photoNote');
      const merged = [String(noteInput?.value || S.chat.pending.note || '').trim(), extra].filter(Boolean).join('，');
      S.chat.pending.note = merged;
      if (noteInput) noteInput.value = merged;
      const ta = $('#chatText');
      if (ta) {
        ta.value = '';
        ta.style.height = 'auto';
      }
    }
    return sendPendingPhoto();
  }
  return sendChat();
}

/* 选完图先不放出去，等用户补一句描述再发 */
/* 一次最多 3 张：同一餐从不同角度拍，模型能合起来看，比分开算准 */
async function pickChatPhoto(files) {
  const list = Array.from(files || []).filter(Boolean);
  if (!list.length || S.chat.sending) return;

  const shots = [...(S.chat.pending?.shots || [])];
  const room = Math.max(0, 3 - shots.length);
  if (!room) {
    toast('一次最多 3 张照片');
    return;
  }
  if (list.length > room) toast(`一次最多 3 张，多的先没放进去`);

  const note = String($('#photoNote')?.value || S.chat.pending?.note || '').trim();
  for (const f of list.slice(0, room)) {
    try {
      const [dataUrl, thumb] = await Promise.all([shrink(f, 1100, 0.85), shrink(f, 240, 0.7)]);
      shots.push({ dataUrl, thumb });
    } catch {
      toast('有一张读不出来，跳过了');
    }
  }
  if (!shots.length) return;

  S.chat.pending = { shots, note, kind: 'meal' };
  S.chat.plusOpen = false;
  renderChat();
  syncSendBtn();
  const input = $('#photoNote');
  if (input) input.focus();
}

async function sendPendingPhoto() {
  const p = S.chat.pending;
  if (!p || S.chat.sending) return;
  const note = String($('#photoNote')?.value || p.note || '').trim();
  const images = (p.shots || []).map((x) => x.dataUrl).filter(Boolean).slice(0, 3);

  S.chat.pending = null;
  S.chat.sending = true;
  await appendMessage({
    role: 'user',
    content: `${images.length > 1 ? `［${images.length} 张照片］` : '［照片］'}${note}`,
    ts: Date.now(),
    meta: { image: (p.shots && p.shots[0] && p.shots[0].thumb) || '' },
  });
  renderChat();

  try {
    /* 第一步：只凭照片出初估（默认 3 次采样取中位数），这条数字要留着做对比 */
    const useEnsemble = S.settings.ensemble !== false;
    setStage(useEnsemble ? '正在看照片：先定标，再估体积' : '正在看照片');
    const guess = useEnsemble
      ? await Store.analyzeEnsemble({ images, note: '' })
      : await Store.analyze({ images, note: '' });
    if (!guess.items.length) {
      await appendMessage({ role: 'ai', content: '这张看不太出是什么菜，换个角度再拍一张？', ts: Date.now() });
      return;
    }
    const guessTotal = guess.items.reduce((a, b) => a + (Number(b.kcal) || 0), 0);
    const basis = [
      guess.ref ? `按${guess.ref}定标` : '',
      useEnsemble ? `${guess.samples || 3} 次取样` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    /* 第二步：有描述就按描述修正，再对齐食物库 */
    let fixed = null;
    if (note) fixed = await Store.refineItems(guess.items, note).catch(() => null);

    const base = fixed && fixed.items.length ? fixed.items : guess.items;
    setStage(note ? '按你的描述修正，再对齐食物库' : '正在对齐食物库');
    const items = await Store.enrichItems(base, { web: true, maxWeb: 3 });
    const total = items.reduce((a, b) => a + (Number(b.kcal) || 0), 0);
    const macro = sums(items);
    const webCount = items.filter((i) => i.source === 'web').length;
    const recipeCount = items.filter((i) => i.source === 'recipe').length;
    const checkList = items.filter((i) => i.conf === 'check');

    const tagOf = (i) => {
      if (i.source === 'web') return `（联网${i.samples || ''}样本平均）`;
      if (i.source === 'recipe') return `（按${i.recipe ? i.recipe.a + i.recipe.aRatio + '%＋' + i.recipe.b + (100 - i.recipe.aRatio) + '%' : '主料'}拆解）`;
      if (i.portionFrom === 'mass') return '（按标注克数）';
      if (i.portionFrom === 'qty') return '（按数量换算）';
      if (i.source === 'db' && i.conf === 'mid') return '（库·相近）';
      if (i.source === 'ai') return '（估）';
      return '';
    };

    /* 只写一条：有描述时写修正后的，照片初估只作为记录里的备注留痕 */
    await Store.addEntries({
      date: todayStr(),
      time: nowHM(),
      items,
      thumb: (p.shots && p.shots[0] && p.shots[0].thumb) || '',
      meal: MEAL_DEFAULT,
      note: fixed ? `照片初估 ${r0(guessTotal)} 千卡，按「${note}」修正为 ${r0(total)} 千卡` : '',
    });

    const line = items
      .map((i) => `${i.name} ${i.grams}g ${r0(i.kcal)}kcal${tagOf(i)}${i.conf === 'check' ? ' ⚠️' : ''}`)
      .join('\n');

    const stamp = basis ? `（${basis}）` : '';
    let head = '';
    if (fixed) {
      head = `照片初估 ${r0(guessTotal)} 千卡${stamp} → 按「${note}」修正为 ${r0(total)} 千卡\n`;
    } else if (note) {
      head = `没能按「${note}」修正，先按照片估算记的\n`;
    } else if (stamp) {
      head = `照片初估${stamp}\n`;
    }

    await appendMessage({
      role: 'ai',
      content: `${head}${line}\n合计 ${r0(total)} 千卡 · 碳 ${r0(macro.carbs)} 蛋 ${r0(macro.protein)} 脂 ${r0(macro.fat)}${
        webCount ? '\n（带标注的是库里没有、联网核对过的）' : ''
      }${
        (() => {
          const db = items.filter((i) => i.source === 'db').length;
          return db ? `\n库内直接命中 ${db}/${items.length} 项${recipeCount ? `，${recipeCount} 项按主料拆解` : ''}` : '';
        })()
      }${recipeCount ? '\n（拆解＝按成分表里主料与配料的配比，再加每 100g 8g 油算的）' : ''}${
        checkList.length
          ? `\n⚠️ ${checkList.map((i) => i.name).join('、')} 的库值和照片估计差一半以上，值得核对一下`
          : ''
      }${total > 4500 ? `\n这顿合计 ${r0(total)} 千卡，明显偏高，看看是不是份量写大了` : ''}${
        fixed ? '\n已按修正后的数据入账，照片初估只留在备注里' : guess.note ? '\n' + guess.note : ''
      }${
        items.some((i) => i.portionFixed)
          ? `\n＊份量按常见一份校正：${items
              .filter((i) => i.portionFixed)
              .map((i) => `${i.name} ${i.grams}g`)
              .join('、')}`
          : ''
      }`,
      ts: Date.now(),
    });

    if (S.date !== todayStr()) S.date = todayStr();
    await refreshDay();
    await loadWeek();
    renderHero();
    renderDay();
    renderAI();
  } catch (e) {
    await appendMessage({ role: 'ai', content: `识别失败：${e.message}`, ts: Date.now() });
  } finally {
    S.chat.sending = false;
    S.chat.stage = '';
    if (S.sheet === 'chat') renderChat();
  }
}

/* 拍包装上的营养成分表：包装食品以标签为准，不用猜 */
/* 读一张营养成分表：识别 → 按净含量入账 → 顺手存进本地库 */
async function readOneLabel(dataUrl, thumb) {
  const label = await Store.readLabel(dataUrl);
  const grams = label.netWeight > 0 ? label.netWeight : 100;
  const p100 = label.per100;
  const kcal = Math.round((p100.kcal * grams) / 100);
  const protein = Math.round((p100.protein * grams) / 10) / 10;
  const carbs = Math.round((p100.carbs * grams) / 10) / 10;
  const fat = Math.round((p100.fat * grams) / 10) / 10;

  await Store.addEntries({
    date: todayStr(),
    time: nowHM(),
    items: [{ name: label.name, grams, kcal, protein, carbs, fat, per100: p100 }],
    thumb,
    meal: MEAL_DEFAULT,
    note: `按包装营养成分表：每 100 ${label.unit === 'ml' ? '毫升' : '克'} ${p100.kcal} 千卡（${label.energyKJ} kJ）`,
  });

  /* 存进本地库，下次搜得到，也按每 100 克换算 */
  await Store.saveFood({
    name: label.name,
    cat: '包装食品',
    src: 'label',
    per100: p100,
    serving: {
      label: label.netWeight > 0 ? `${label.netWeight}${label.unit}` : '1 份',
      grams,
      kcal,
      protein,
      carbs,
      fat,
    },
  }).catch(() => {});

  const warn = label.netWeight > 0 ? '' : '\n没读到净含量，先按 100 克记的，改成实际克数会自动换算。';
  const low = label.confidence === 'low' ? '\n（这张表有点糊，数字建议核对一下）' : '';

  await appendMessage({
    role: 'ai',
    content: `${label.name}${label.netWeight > 0 ? ' ' + label.netWeight + label.unit : ''}\n每 100 ${
      label.unit === 'ml' ? '毫升' : '克'
    } ${p100.kcal} 千卡（${label.energyKJ} kJ）· 蛋白 ${p100.protein}g 碳水 ${p100.carbs}g 脂肪 ${p100.fat}g\n合计 ${kcal} 千卡 · 碳 ${r0(
      carbs
    )} 蛋 ${r0(protein)} 脂 ${r0(fat)}\n已按包装上的营养成分表记录${warn}${low}`,
    ts: Date.now(),
  });
}

async function sendLabelPhotos(files) {
  const list = Array.from(files || []).filter(Boolean);
  if (!list.length || S.chat.sending) return;
  const shots = [];
  for (const f of list) {
    try {
      const [dataUrl, thumb] = await Promise.all([shrink(f, 1400, 0.9), shrink(f, 240, 0.7)]);
      shots.push({ dataUrl, thumb });
    } catch {
      toast('有一张读不出来，跳过了');
    }
  }
  if (!shots.length) return;
  return sendLabelShots(shots);
}

/* 逐张读营养表：面包一张、咖啡一张，各读各的，不会只剩一张 */
async function sendLabelShots(shots) {
  const list = (shots || []).filter((x) => x && x.dataUrl);
  if (!list.length || S.chat.sending) return;

  S.chat.plusOpen = false;
  S.chat.pending = null;
  S.chat.sending = true;
  renderChat();

  let ok = 0;
  let fail = 0;
  try {
    for (let i = 0; i < list.length; i++) {
      setStage(list.length > 1 ? `正在读第 ${i + 1}/${list.length} 张营养表` : '正在读营养成分表');
      try {
        await appendMessage({
          role: 'user',
          content: list.length > 1 ? `［营养成分表 ${i + 1}］` : '［营养成分表］',
          ts: Date.now(),
          meta: { image: list[i].thumb },
        });
        await readOneLabel(list[i].dataUrl, list[i].thumb);
        ok++;
      } catch (e) {
        fail++;
        await appendMessage({ role: 'ai', content: `第 ${i + 1} 张营养表没读成功：${e.message}`, ts: Date.now() });
      }
    }

    if (list.length > 1) {
      await appendMessage({
        role: 'ai',
        content: `营养表读完了：成功 ${ok} 张${fail ? `，失败 ${fail} 张` : ''}。`,
        ts: Date.now(),
      });
    }

    if (S.date !== todayStr()) S.date = todayStr();
    await refreshDay();
    await loadWeek();
    renderHero();
    renderDay();
    renderAI();
  } finally {
    S.chat.sending = false;
    S.chat.stage = '';
    if (S.sheet === 'chat') renderChat();
  }
}

async function loadMoreMessages() {
  const first = S.chat.msgs[0];
  if (!first) return;
  const older = await Store.messagesBefore(first.ts, 30);
  if (!older.length) {
    S.chat.loadedAll = true;
  } else {
    S.chat.msgs = [...older, ...S.chat.msgs];
  }
  renderChat();
  const sc = $('#chatScroll');
  if (sc) sc.scrollTop = 200;
}

/* ------------------------------------------------------- 聊天里的搜食物 */

function searchPane() {
  return `<div class="search-head">
      <button class="icon-btn" type="button" data-act="closeSearch" aria-label="返回">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>
      </button>
      <div class="search-box">
        ${ICONS.search}
        <input id="foodSearch" type="search" placeholder="搜食物，例如 蒸鸡、米饭" value="${esc(S.chat.query || '')}">
      </div>
    </div>
    <div class="search-list" id="searchList"></div>`;
}

const CAT_TINT = {
  主食: ['#FAEEDA', '#854F0B'],
  肉蛋: ['#FAECE7', '#993C1D'],
  蔬菜: ['#EAF3DE', '#3B6D11'],
  水果: ['#FBEAF0', '#993556'],
  豆奶: ['#E6F1FB', '#185FA5'],
  零食: ['#EEEDFE', '#534AB7'],
  饮品: ['#E1F5EE', '#0F6E56'],
  菜肴: ['#FAECE7', '#993C1D'],
  披萨: ['#FAECE7', '#993C1D'],
  轻食: ['#EAF3DE', '#3B6D11'],
  便利店: ['#FAEEDA', '#854F0B'],
  油脂: ['#FDF3E3', '#8A5B12'],
  包装食品: ['#E6F1FB', '#185FA5'],
  其他: ['#F1EFE8', '#5F5E5A'],
  AI: ['#F1EFE8', '#5F5E5A'],
};

function hitRow(f) {
  const tint = CAT_TINT[f.cat] || CAT_TINT.AI;
  const s = f.serving;
  const short = f.short || f.name;
  const spec = s ? (/ml|g|克|毫升/.test(s.label) ? s.label : `${s.label} ${s.grams}g`) : '';
  const line = s
    ? `${r0(s.kcal)} 千卡 / 份（${esc(spec)}） · ${r0(f.per100.kcal)} 千卡 / 100 克`
    : `${r0(f.per100.kcal)} 千卡 / 100 克`;
  const brand = f.brand ? `<i class="bd">${esc(f.brand)}</i>` : '';
  return `<button class="hit" type="button" data-add-food="${esc(f.name)}">
    <span class="fi" style="background:${tint[0]};color:${tint[1]}">${esc(short.slice(0, 1))}</span>
    <span class="fm"><b>${brand}${esc(short)}</b><em>${line}</em></span>
    <span class="fplus">＋</span>
  </button>`;
}

async function runSearch(q) {
  const list = await Store.searchFoods(q);
  S.searchResults = list;
  const box = $('#searchList');
  if (!box) return;
  if (list.length) {
    box.innerHTML = list.map(hitRow).join('');
    return;
  }
  box.innerHTML = `<div class="search-empty" style="padding:24px 8px;text-align:center">
    <p class="ai-empty">库里没有「${esc(q)}」</p>
    <button class="link" type="button" data-act="lookup" style="color:var(--accent);font-size:13px;margin-top:6px">让 AI 查一下「${esc(q)}」</button>
  </div>`;
}

function onSearchInput(e) {
  S.chat.query = e.target.value;
  clearTimeout(onSearchInput._t);
  onSearchInput._t = setTimeout(() => runSearch(S.chat.query), 180);
}

async function addSearchedFood(food) {
  const p = food.per100;
  const s = food.serving;
  const grams = s ? s.grams : 100;
  const kcal = s ? s.kcal : p.kcal;
  const protein = s ? s.protein : p.protein;
  const carbs = s ? s.carbs : p.carbs;
  const fat = s ? s.fat : p.fat;

  await Store.addEntries({
    date: todayStr(),
    time: nowHM(),
    items: [{ name: food.name, grams, kcal, protein, carbs, fat, per100: p }],
    meal: MEAL_DEFAULT,
  });
  await appendMessage({
    role: 'ai',
    content: `已记录 ${food.name}（${s ? s.label + ' ' + grams + 'g' : '100 克'}）· ${r0(kcal)} 千卡。份量不对就跟我说「改成 200 克」。`,
    ts: Date.now(),
  });
  if (S.date !== todayStr()) S.date = todayStr();
  await refreshDay();
  await loadWeek();
  S.chat.search = false;
  S.chat.query = '';
  if (S.sheet === 'chat') renderChat();
  renderHero();
  renderDay();
  renderAI();
}

async function lookupFood() {
  const q = String(S.chat.query || '').trim();
  if (!q) return;
  const btn = $('[data-act="lookup"]');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'AI 正在查…';
  }
  try {
    const food = await Store.lookupFood(q);
    await addSearchedFood(food);
  } catch (e) {
    toast(e.message);
    if (btn) {
      btn.disabled = false;
      btn.textContent = `让 AI 查一下「${q}」`;
    }
  }
}

/* ---------------------------------------------------------------- 体重 */

function openWeight() {
  const latest = S.weights[S.weights.length - 1];
  S.weightDraft = { kg: latest ? latest.kg : Number(S.profile.weight), date: todayStr() };
  openSheet('weight');
}

function renderWeight() {
  const series = S.weights || [];
  const latest = series[series.length - 1];
  const goal = S.profile.goal;
  const a = readCache('wanalysis') && readCache('wanalysis').sig === weightSig() ? readCache('wanalysis').data : null;
  S.weightAnalysis = a;

  const delta = series.length > 1 ? latest.kg - series[0].kg : 0;
  const deltaText = series.length > 1
    ? `较 ${fmtShort(series[0].date)} ${delta > 0 ? '+' : delta < 0 ? '−' : '±'}${Math.abs(delta).toFixed(1)} kg`
    : '再记一次就能看到变化';

  $('#sheetInner').innerHTML = `
    <div class="sheet-head">
      <div><h2>体重</h2><div class="sub">${latest ? `最近一次 ${fmtDate(latest.date).text}` : '还没有记录'}</div></div>
      <span class="sp"></span>
      <button class="icon-btn" type="button" data-act="close" aria-label="收起">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
      </button>
    </div>
    <div class="sheet-body">
      <div class="goal-row">
        ${GOALS.map((g) => `<button type="button" data-goal="${g.id}" class="${g.id === goal ? 'on' : ''}">${g.name}</button>`).join('')}
      </div>
      <div class="w-card">
        <div class="w-top">
          <div class="w-num">${latest ? Number(latest.kg).toFixed(1) : '—'}<small>kg</small></div>
          <div class="w-delta">${latest ? deltaText : ''}</div>
        </div>
        ${series.length > 1 ? sparkline(series) : '<p class="ai-empty" style="padding:24px 0">记满两次，这里会画出折线。</p>'}
        ${series.length > 1 ? `<div class="axis"><span>${fmtShort(series[0].date)}</span><span>${fmtShort(latest.date)}</span></div>` : ''}
      </div>

      <div class="ai-mini">
        <h3>AI 建议</h3>
        ${S.weightLoading ? '<div class="ai-loading"><span class="spin"></span> 正在分析体重趋势…</div>' : ''}
        ${!S.weightLoading && a
          ? `<div class="tr">${esc(a.trend)}</div>
             <div class="rate">${esc(a.rate)}${a.goal ? ' · 阶段目标：' + esc(a.goal) : ''}</div>
             <ul>${(a.advice || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
             ${a.note ? `<p class="ai-empty" style="margin-top:6px">${esc(a.note)}</p>` : ''}`
          : !S.weightLoading
            ? `<p class="ai-empty">${series.length > 1 ? '点下面「分析趋势」，让 AI 看看这段时间的变化。' : '多记几次体重后可以分析趋势。'}</p>
               ${series.length > 1 ? '<button class="link" type="button" data-act="wanalyze" style="color:var(--accent);font-size:13px">分析趋势</button>' : ''}`
            : ''}
      </div>

      <div class="w-input">
        <input type="number" id="wKg" step="0.1" min="20" max="300" value="${latest ? latest.kg : S.profile.weight}">
        <span class="unit">kg</span>
        <button type="button" data-act="saveWeight">记录</button>
      </div>
      <p class="ai-empty" style="text-align:center;padding:8px 0 0">记录会更新 BMI 和每日目标热量</p>
    </div>`;
}

function weightSig() {
  const s = S.weights.slice(-10).map((w) => `${w.date}:${w.kg}`).join('|');
  return s + '#' + S.profile.goal + '#' + S.profile.height;
}

function sparkline(series) {
  const W = 320;
  const H = 110;
  const padY = 14;
  const kgs = series.map((s) => s.kg);
  const min = Math.min(...kgs);
  const max = Math.max(...kgs);
  const span = Math.max(0.8, max - min);
  const x = (i) => 10 + (i * (W - 20)) / Math.max(1, series.length - 1);
  const y = (kg) => H - padY - ((kg - min) / span) * (H - padY * 2);
  const pts = series.map((s, i) => `${x(i).toFixed(1)},${y(s.kg).toFixed(1)}`);
  const area = `M${x(0).toFixed(1)},${H - padY} L${pts.join(' L')} L${x(series.length - 1).toFixed(1)},${H - padY} Z`;
  const last = pts[pts.length - 1].split(',');
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <path d="${area}" fill="var(--accent-soft)"/>
    <polyline points="${pts.join(' ')}" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${last[0]}" cy="${last[1]}" r="3.6" fill="var(--accent)"/>
  </svg>`;
}

async function saveWeight() {
  const kg = Number($('#wKg')?.value);
  if (!(kg > 20 && kg < 300)) return toast('体重数字不太对');
  await Store.addWeight(todayStr(), kg);
  S.weights = await Store.weightSeries(30);
  const latest = S.weights[S.weights.length - 1];
  if (latest) {
    S.profile = Store.saveProfile({ weight: latest.kg });
    S.target = calcTarget(S.profile);
  }
  renderWeight();
  renderHero();
  toast(`已记录 ${kg.toFixed(1)} kg`);
}

async function analyzeWeight() {
  if (!S.settings.apiKey) return toast('先去设置里填 API Key');
  S.weightLoading = true;
  renderWeight();
  try {
    const data = await Store.weightAnalysis({
      series: S.weights.slice(-20).map((w) => ({ date: w.date, kg: w.kg })),
      goal: goalName(S.profile.goal),
      height: S.profile.height,
    });
    writeCache('wanalysis', { sig: weightSig(), data });
  } catch (e) {
    toast(e.message);
  } finally {
    S.weightLoading = false;
    renderWeight();
  }
}

/* ---------------------------------------------------------------- 月总览 */

async function loadMonth() {
  const [y, m] = S.month.split('-').map(Number);
  const first = `${S.month}-01`;
  const last = `${S.month}-${pad(new Date(y, m, 0).getDate())}`;
  /* 先清掉上个月的数据，避免切月瞬间显示旧格子的统计 */
  S.monthEntries = [];
  S.monthWorkouts = [];
  if (S.sheet === 'month') renderMonth();
  const [entries, workouts] = await Promise.all([
    Store.entriesBetween(first, last),
    Store.workoutsBetween(first, last).catch(() => []),
  ]);
  S.monthEntries = entries;
  S.monthWorkouts = workouts;
  if (S.sheet === 'month') renderMonth();
}

async function openMonth() {
  S.month = S.date.slice(0, 7);
  openSheet('month');
  await loadMonth();
}

async function shiftMonth(delta) {
  const [y, m] = S.month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  S.month = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  await loadMonth();
}

function renderMonth() {
  const [y, m] = S.month.split('-').map(Number);
  const days = new Date(y, m, 0).getDate();
  const startPad = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const byDate = {};
  for (const e of S.monthEntries) (byDate[e.date] = byDate[e.date] || []).push(e);
  const byWorkout = {};
  for (const w of S.monthWorkouts || []) byWorkout[w.date] = w;

  const rows = Object.values(byDate).map((l) => sums(l).kcal);
  const total = rows.reduce((a, b) => a + b, 0);
  const avg = rows.length ? Math.round(total / rows.length) : 0;
  const recorded = Object.keys(byDate).length;
  const trainDays = Object.values(byWorkout).filter((w) => w.kind !== 'rest').length;
  const restDays = Object.values(byWorkout).filter((w) => w.kind === 'rest').length;

  let cells = '';
  for (let i = 0; i < startPad; i++) cells += '<div class="mcell blank"></div>';
  for (let d = 1; d <= days; d++) {
    const date = `${y}-${pad(m)}-${pad(d)}`;
    const list = byDate[date] || [];
    const w = byWorkout[date];
    const kcal = sums(list).kcal;
    const pct = S.target.kcal ? clamp((kcal / S.target.kcal) * 100, 0, 100) : 0;
    const over = kcal > S.target.kcal * 1.05;
    const tone = workoutTone(w);
    cells += `<button class="mcell ${tone ? `wk-${tone}` : ''} ${over ? 'over' : ''} ${date === todayStr() ? 'today' : ''}" type="button" data-jump="${date}">
      <span class="d">${d}</span>
      <span class="k">${list.length ? r0(kcal) : '—'}</span>
      <span class="wt ${tone}">${w ? esc(workoutShort(w)) : ''}</span>
      <span class="fill"><i style="width:${pct}%"></i></span>
    </button>`;
  }

  $('#sheetInner').innerHTML = `
    <div class="sheet-head month-head">
      <button class="icon-btn" type="button" data-act="prevMonth" aria-label="上个月">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>
      </button>
      <div class="month-title">
        <h2>${y} 年 ${m} 月</h2>
        <div class="sub">记录了 ${recorded} 天 · 训练 ${trainDays} 天 · 休息 ${restDays} 天 · 日均 ${avg} 千卡</div>
      </div>
      <button class="icon-btn" type="button" data-act="nextMonth" aria-label="下个月">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>
      </button>
      <button class="icon-btn" type="button" data-act="close" aria-label="收起">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
      </button>
    </div>
    <div class="sheet-body">
      <div class="mweek">${['一', '二', '三', '四', '五', '六', '日'].map((w) => `<span>${w}</span>`).join('')}</div>
      <div class="month-grid">${cells}</div>
      <div class="mlegend">
        <span><i class="lg-anaerobic"></i>无氧（胸肩背腿手臂）</span>
        <span><i class="lg-aerobic"></i>有氧</span>
        <span><i class="lg-rest"></i>休息</span>
        <span><i class="lg-mixed"></i>混合</span>
      </div>
      <p class="ai-empty" style="margin-top:8px">点任意一天看当天吃了什么；日期按训练类型上色。</p>
    </div>`;
}

/* ---------------------------------------------------------------- 设置 */

function applyTheme(id) {
  document.documentElement.setAttribute('data-theme', id || 'green');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', id === 'green' ? '#f6f7f4' : '#f6f6f6');
}

/* 服务商判定与对应站点/模型：点一下就把地址和模型都填对 */
const PROVIDER_PRESET = {
  dashscope: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen3-vl-plus' },
  deepseek: { baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash' },
};

function modelProviderOf(base) {
  return /deepseek\.com/i.test(String(base || '')) ? 'deepseek' : 'dashscope';
}

function modelChoices(base) {
  return modelProviderOf(base) === 'deepseek'
    ? ['deepseek-flash', 'deepseek-v4-pro']
    : ['qwen3-vl-plus', 'qwen3-vl-flash', 'qwen3.5-omni-flash', 'qwen3.5-omni-plus'];
}

function modelWarning(base, model) {
  const m = String(model || '');
  if (modelProviderOf(base) === 'deepseek') {
    if (/pro/i.test(m)) {
      return '<p class="model-warn">deepseek-v4-pro 只能读文字，拍照识别会失败。要拍照请换 deepseek-flash。</p>';
    }
    return '<p class="model-note">deepseek-flash 支持图片；模型名只认 deepseek-flash / deepseek-v4-pro，别填 DeepSeek-V4.1-Flash-1017 这种版本号。</p>';
  }
  return '';
}

function openSettings() {
  S.settingsDraft = {
    theme: S.settings.theme || 'green',
    provider: S.settings.provider || 'dashscope',
    baseUrl: S.settings.baseUrl,
    model: S.settings.model,
    apiKey: '',
    clearKey: false,
  };
  openSheet('settings');
  loadHealthStatus();
}

function renderSettings() {
  const d = S.settingsDraft;
  const p = S.profile;
  const st = S.settings;
  /* 写入异常留痕，正常记账不会出现在这里 */
  const diagList = Store.diagnostics();

  $('#sheetInner').innerHTML = `
    <div class="sheet-head">
      <div><h2>设置</h2><div class="sub">账号、目标、数据都在这里</div></div>
      <span class="sp"></span>
      <button class="icon-btn" type="button" data-act="close" aria-label="收起">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
      </button>
    </div>
    <div class="sheet-body">
      <div class="set-group">
        <div class="set-title">主题色</div>
        <div class="swatches">
          ${THEMES.map(
            (t) => `<button class="swatch ${t.id === d.theme ? 'on' : ''}" type="button" data-theme-id="${t.id}"
              style="background:${t.color};color:${t.color}" aria-label="${t.name}"></button>`
          ).join('')}
        </div>
      </div>

      <div class="set-group">
        <div class="set-title">目标</div>
        <div class="goal-row" style="padding: 4px 0 14px">
          ${GOALS.map((g) => `<button type="button" data-set-goal="${g.id}" class="${g.id === p.goal ? 'on' : ''}">${g.name}</button>`).join('')}
        </div>
        <div class="set-row"><span class="lab">性别</span>
          <div class="seg" style="width:120px">
            <button type="button" data-set-sex="female" class="${p.sex === 'female' ? 'on' : ''}">女</button>
            <button type="button" data-set-sex="male" class="${p.sex === 'male' ? 'on' : ''}">男</button>
          </div>
        </div>
        <div class="set-row"><span class="lab">年龄</span><input type="number" data-profile="age" value="${p.age}"></div>
        <div class="set-row"><span class="lab">身高</span><input type="number" data-profile="height" value="${p.height}"><span class="val">cm</span></div>
        <div class="set-row"><span class="lab">体重</span><input type="number" data-profile="weight" step="0.1" value="${p.weight}"><span class="val">kg</span></div>
        <div class="set-row"><span class="lab">活动量</span>
          <select class="input" data-profile="activity" style="width:auto;margin-left:auto;padding:4px 8px">
            ${[
              [1.2, '久坐'],
              [1.375, '轻度'],
              [1.55, '中等'],
              [1.725, '高强度'],
              [1.9, '极高'],
            ]
              .map(([v, n]) => `<option value="${v}" ${Number(p.activity) === v ? 'selected' : ''}>${n}</option>`)
              .join('')}
          </select>
        </div>
        <div class="set-row"><span class="lab">每日目标</span><span class="val" id="targetVal">${S.target.kcal} 千卡 · 蛋白 ${S.target.protein}g</span></div>
      </div>

      <div class="set-group">
        <div class="set-title">AI 模型</div>
        <div class="field-col" style="padding-top:2px">
          <label>服务商</label>
          <div class="chips">
            ${[
              ['dashscope', '阿里云百炼'],
              ['deepseek', 'DeepSeek 官方'],
            ]
              .map(([id, name]) => {
                const on = modelProviderOf(d.baseUrl) === id;
                return `<button class="chip ${on ? 'on' : ''}" type="button" data-set-provider="${id}">${name}</button>`;
              })
              .join('')}
          </div>
          <label>接口地址（OpenAI 兼容）</label>
          <input class="input" id="f-baseUrl" value="${esc(d.baseUrl)}" spellcheck="false">
          <label>模型</label>
          <input class="input" id="f-model" value="${esc(d.model)}" spellcheck="false">
          <div class="chips">
            ${modelChoices(d.baseUrl)
              .map((m) => `<button class="chip ${d.model === m ? 'on' : ''}" type="button" data-set-model="${m}">${m}</button>`)
              .join('')}
          </div>
          ${modelWarning(d.baseUrl, d.model)}
          <div class="set-row" style="border-top:1px solid var(--line-soft);margin-top:6px;padding-top:12px">
            <span class="lab">份量校准</span>
            <div class="seg" style="width:170px;margin-left:auto">
              <button type="button" data-set-ensemble="1" class="${st.ensemble !== false ? 'on' : ''}">3 次取样</button>
              <button type="button" data-set-ensemble="0" class="${st.ensemble === false ? 'on' : ''}">单次</button>
            </div>
          </div>
          <p class="ai-empty" style="padding:0 0 10px;font-size:11px">3 次同时识别、逐项取中位数，份量更稳；费用约为单次的 3 倍。</p>
          <label>API Key ${st.apiKey ? `<span style="color:var(--accent-ink)">已保存 · 尾号 ${esc(st.apiKey.slice(-4))}</span>` : ''}</label>
          <input class="input" id="f-key" type="password" placeholder="${st.apiKey ? '留空表示不修改' : 'sk-...'}" autocomplete="off">
        </div>
        <div class="test-row">
          <button type="button" data-act="testConn">测试连接</button>
          <span class="test-msg" id="testMsg">发一个最小请求，确认 Key 和模型能用</span>
        </div>
      </div>

      <div class="set-group">
        <div class="set-title">运动与提醒</div>
        <div class="set-row"><span class="lab">自动计步</span>
          <div class="seg" style="width:150px;margin-left:auto">
            <button type="button" data-set-steps="1" class="${st.stepSync ? 'on' : ''}">开启</button>
            <button type="button" data-set-steps="0" class="${!st.stepSync ? 'on' : ''}">关闭</button>
          </div>
        </div>
        ${
          st.stepSync
            ? `              <div class="fe-tip" style="margin:2px 0 8px">${
                S.steps?.muted
                  ? '今天的步数已清零，不会自动写回；明天自动恢复，也可以在首页点「恢复」重新开始记。'
                  : S.steps?.supported
                    ? `已读到今日 ${S.steps.steps.toLocaleString('zh-CN')} 步，折算消耗 −${S.steps.kcal} 千卡，已计入首页净摄入。`
                    : '还没读到步数。确认已允许「身体活动」权限，且设备有计步传感器（多数手机都有）。'
              }</div>
              <div class="set-row"><span class="lab">系统步数</span>
                <span class="fe-tip" style="margin:0;flex:1">${
                  !S.hc
                    ? '检测中…'
                    : S.hc.available
                      ? S.hc.granted
                        ? '已接入 Health Connect，关机或退出期间的步数也能补上'
                        : '未授权，关机或退出期间的步数会漏记'
                      : '本机没有 Health Connect，只读传感器'
                }</span>
                ${S.hc?.available && !S.hc.granted ? '<button type="button" class="mini-btn" data-act="hcAuth">接入</button>' : ''}
              </div>`
            : `<div class="fe-tip" style="margin:2px 0 8px">开启后自动读取手机计步传感器，按体重折算成消耗，每天一条、不重复累加。若系统装了 Health Connect，会优先用系统归档的当日步数，关机期间也不漏。</div>`
        }
        <div class="set-row"><span class="lab">饭点提醒</span>
          <div class="seg" style="width:150px;margin-left:auto">
            <button type="button" data-set-remind="1" class="${st.reminders?.enabled ? 'on' : ''}">开启</button>
            <button type="button" data-set-remind="0" class="${!st.reminders?.enabled ? 'on' : ''}">关闭</button>
          </div>
        </div>
        ${
          st.reminders?.enabled
            ? `<div class="fe-tip" style="margin:2px 0 8px">每天 ${esc((st.reminders.times || []).join('、'))} 提醒记一餐${st.reminders.water ? '，并每 2 小时提醒喝水' : ''}。</div>`
            : `<div class="fe-tip" style="margin:2px 0 8px">到点提醒记一餐、喝水，减少「忘了记」。</div>`
        }
        <details class="keepalive">
          <summary>通知收不到？点开看各品牌设置</summary>
          <div class="ka-body">
            国产 ROM 会杀后台，需把食刻加入白名单才能准时提醒：
            <br><b>华为/鸿蒙 4.x</b>：设置 → 应用 → 应用启动管理 → 食刻 → 关「自动管理」，开「自启动/关联启动/后台活动」。
            <br><b>小米/红米</b>：设置 → 应用设置 → 授权管理 → 自启动管理 → 打开食刻；省电策略选「无限制」。
            <br><b>OPPO/一加</b>：设置 → 应用管理 → 食刻 → 耗电管理 → 允许后台运行 + 自启动。
            <br><b>vivo</b>：设置 → 应用与权限 → 权限管理 → 自启动 → 打开食刻；电池 → 后台高耗电 → 允许。
            <br>另外在系统「通知管理」里确认食刻的通知已允许，并把「精确闹钟」设为允许。
          </div>
        </details>
      </div>

      <div class="set-group">
        <div class="set-title">数据</div>
        <div class="set-row"><span class="lab">导出备份</span><button class="link" type="button" data-act="export" style="margin-left:auto;color:var(--accent);font-size:13px">导出 JSON</button></div>
        <div class="set-row"><span class="lab">清空聊天记录</span><button class="link" type="button" data-act="clearChat" style="margin-left:auto;color:var(--accent);font-size:13px">清空</button></div>
        <div class="set-row"><span class="lab">清空全部饮食记录</span><button class="danger-link" type="button" data-act="clearAll" style="margin-left:auto">清空</button></div>
        <details class="keepalive">
          <summary>数据自检 · 记了却没显示时看这里</summary>
          <div class="ka-body">
            当前显示 ${fmtDate(S.date).text}：本地数据库读到 <b>${S.entries.length}</b> 笔、合计 <b>${r0(sums(S.entries).kcal)}</b> 千卡。
            <br>正常记账不会留下下面的记录；只有补全超时、写入没落库才会写进来。
            ${diagList.length
              ? `<br><br>${diagList.map((x) => `${esc(x.at)} · ${esc(x.tag)}${x.detail ? `（${esc(x.detail)}）` : ''}`).join('<br>')}`
              : '<br><br>暂无异常记录。'}
          </div>
        </details>
      </div>

      <div class="set-group">
        <div class="set-title">关于</div>
        <div class="set-row"><span class="lab">当前版本</span><span class="val">v${APP_VERSION}</span></div>
        <div class="set-row"><span class="lab">检查更新</span><button class="link" type="button" data-act="checkUpdate" style="margin-left:auto;color:var(--accent);font-size:13px">检查</button></div>
        <div id="updateBox"></div>
        <div class="set-row" style="display:block;border-top:1px solid var(--line-soft);margin-top:2px;padding-top:10px">
          <span class="lab">更新地址</span>
          <input type="text" id="f-update" value="${esc(S.settings.updateUrl || '')}" placeholder="https://…/version.json"
            spellcheck="false" style="width:100%;text-align:left;font-size:11px;margin-top:5px">
        </div>
      </div>
      <div style="height:12px"></div>
    </div>`;

  renderUpdateBox();
}

function saveSettingsField(key, value) {
  S.settings = Store.saveSettings({ [key]: value });
}

function commitProfile(patch) {
  S.profile = Store.saveProfile(patch);
  S.target = calcTarget(S.profile);
  renderHero();
}

async function testConnection() {
  const btn = $('[data-act="testConn"]');
  const msg = $('#testMsg');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = '测试中…';
  msg.className = 'test-msg';
  msg.textContent = '';
  const res = await Store.testConnection({
    baseUrl: $('#f-baseUrl').value.trim(),
    model: $('#f-model').value.trim(),
    apiKey: $('#f-key').value.trim(),
  });
  msg.className = `test-msg ${res.ok ? 'ok' : 'bad'}`;
  msg.textContent = res.message;
  btn.disabled = false;
  btn.textContent = label;
}

function cmpVersion(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

function nativeUpdater() {
  const cap = window.Capacitor;
  return cap && cap.Plugins && cap.Plugins.Updater ? cap.Plugins.Updater : null;
}

let updaterBound = false;
function bindUpdaterEvents() {
  const up = nativeUpdater();
  if (!up || updaterBound) return;
  updaterBound = true;
  up.addListener('start', () => {
    S.update.state = 'downloading';
    S.update.pct = 0;
    renderUpdateBox();
  });
  up.addListener('progress', (d) => {
    if (S.update.state !== 'downloading') return;
    S.update.pct = typeof d.pct === 'number' ? d.pct : -1;
    renderUpdateBox();
  });
  up.addListener('downloaded', () => {
    S.update.state = 'downloaded';
    S.update.pct = 100;
    renderUpdateBox();
  });
  up.addListener('error', (d) => {
    S.update.state = 'error';
    S.update.msg = d && d.message ? d.message : '下载失败';
    renderUpdateBox();
  });
}

/* 原生入口：通知/小组件点进来直接开聊天；从后台回来重新同步步数与提醒 */
let nativeBound = false;
function bindNativeEvents() {
  if (!isNativeApp() || nativeBound) return;
  nativeBound = true;

  const wp = nativePlugin('Widget');
  if (wp && wp.takeOpen) {
    wp.takeOpen().then((r) => {
      if (r && r.openChat) setTimeout(() => openChat(), 300);
    }).catch(() => {});
  }

  const app = nativePlugin('App');
  if (app && app.addListener) {
    app.addListener('appStateChange', (state) => {
      if (state && state.isActive) {
        syncStepsIfOn({ silent: true }).then(() => {
          renderHero();
          renderDay();
        });
        syncReminders();
      }
    });
  }
}

function renderUpdateBox() {
  const box = $('#updateBox');
  if (!box) return;
  const u = S.update;
  const info = u.info || {};
  const notes = String(info.notes || '').trim();

  if (u.state === 'idle') {
    box.innerHTML = `<p class="upd-hint">检查更新会读取更新地址上的 version.json，有新版可直接在 App 内下载安装。</p>`;
    return;
  }
  if (u.state === 'checking') {
    box.innerHTML = `<div class="upd-line"><span class="spin"></span>正在检查更新…</div>`;
    return;
  }
  if (u.state === 'latest') {
    box.innerHTML = `<div class="upd-line ok">已是最新版本 v${APP_VERSION}</div>`;
    return;
  }
  if (u.state === 'found') {
    box.innerHTML = `<div class="upd-card">
      <div class="upd-top"><b>发现新版本 v${esc(String(info.version || ''))}</b><span>当前 v${APP_VERSION}</span></div>
      ${notes ? `<p class="upd-notes">${esc(notes)}</p>` : ''}
      <div class="upd-actions">
        <button class="btn-primary" type="button" data-act="applyUpdate">立即更新</button>
        <button class="btn-text" type="button" data-act="dismissUpdate">以后再说</button>
      </div>
    </div>`;
    return;
  }
  if (u.state === 'downloading') {
    const pct = u.pct >= 0 ? u.pct : 0;
    box.innerHTML = `<div class="upd-line"><span class="spin"></span>正在下载安装包${u.pct >= 0 ? ' · ' + pct + '%' : ''}</div>
      <div class="upd-bar"><i style="width:${Math.max(2, pct)}%"></i></div>`;
    return;
  }
  if (u.state === 'downloaded' || u.state === 'installing') {
    box.innerHTML = `<div class="upd-line ok">安装包已下载，正在调起系统安装器…</div>
      <p class="upd-hint">如果没弹出安装界面，点下面再试一次；系统可能会先问是否允许安装未知应用。</p>
      <div class="upd-actions"><button class="btn-text" type="button" data-act="applyUpdate">再试一次</button></div>`;
    return;
  }
  if (u.state === 'permission') {
    box.innerHTML = `<div class="upd-line warn">需要在系统里允许「安装未知应用」，允许后返回 App 会自动继续下载。</div>
      <div class="upd-actions"><button class="btn-text" type="button" data-act="applyUpdate">继续安装</button></div>`;
    return;
  }
  box.innerHTML = `<div class="upd-line bad">${esc(u.msg || '更新失败')}</div>
    <div class="upd-actions"><button class="btn-text" type="button" data-act="applyUpdate">重试</button></div>`;
}

async function readVersionFile(url) {
  const up = nativeUpdater();
  if (up) return await up.check({ url });
  /* 浏览器预览时的兜底：受跨域限制，失败就如实说明 */
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`服务器返回 HTTP ${r.status}`);
  return await r.json();
}

async function checkUpdate() {
  const input = $('#f-update');
  const url = String(input?.value || S.settings.updateUrl || '').trim();
  if (!url) return toast('先填更新地址');
  if (url !== S.settings.updateUrl) S.settings = Store.saveSettings({ updateUrl: url });

  const btn = $('[data-act="checkUpdate"]');
  const label = btn ? btn.textContent : '';
  if (btn) {
    btn.textContent = '检查中…';
    btn.disabled = true;
  }

  S.update = { state: 'checking', pct: 0, info: null, msg: '' };
  renderUpdateBox();

  try {
    const info = await readVersionFile(url);
    const latest = String(info.version || '').trim();
    if (!latest) throw new Error('这个地址不是版本信息');
    S.update = { state: cmpVersion(latest, APP_VERSION) > 0 ? 'found' : 'latest', pct: 0, info, msg: '' };
  } catch (e) {
    S.update = {
      state: 'error',
      pct: 0,
      info: null,
      msg: nativeUpdater()
        ? `检查失败：${e.message}`
        : `检查失败：${e.message}（浏览器里受跨域限制，装成 App 后走原生请求不受影响）`,
    };
  } finally {
    if (btn) {
      btn.textContent = label || '检查';
      btn.disabled = false;
    }
    renderUpdateBox();
  }
}

async function applyUpdate() {
  const info = S.update.info || {};
  const url = String(info.url || S.settings.updateUrl || '').trim();
  if (!url) return toast('没有可用的安装包地址');

  const up = nativeUpdater();
  if (!up) {
    window.open(url, '_blank');
    toast('已在浏览器里打开安装包地址');
    return;
  }

  S.update.state = 'downloading';
  S.update.pct = 0;
  renderUpdateBox();

  try {
    const res = await up.install({ url });
    if (res && res.needPermission) S.update.state = 'permission';
  } catch (e) {
    S.update.state = 'error';
    S.update.msg = e.message || String(e);
  }
  renderUpdateBox();
}

async function exportData() {
  const rows = await Store.entriesBetween('2000-01-01', '2100-12-31');
  const weights = await Store.weightSeries(9999);
  const workouts = await Store.workoutsBetween('2000-01-01', '2100-12-31');
  const payload = {
    app: '食刻',
    version: APP_VERSION,
    exportedAt: new Date().toISOString(),
    profile: S.profile,
    entries: rows,
    weights,
    workouts,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `食刻备份-${todayStr()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  toast('已导出');
}

/* --------------------------------------------------------------- 图片处理 */

function readDataUrl(file) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result));
    fr.onerror = () => rej(new Error('读取失败'));
    fr.readAsDataURL(file);
  });
}

function loadImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('无法解析'));
    img.src = src;
  });
}

async function shrink(file, maxSide, quality) {
  const dataUrl = await readDataUrl(file);
  const img = await loadImage(dataUrl);
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  return c.toDataURL('image/jpeg', quality);
}

/* ---------------------------------------------------------------- 图标 */

const ICONS = {
  camera: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1L9 4h6l1.5 2h1A2.5 2.5 0 0 1 20 8.5v7A2.5 2.5 0 0 1 17.5 18h-11A2.5 2.5 0 0 1 4 15.5z"/><circle cx="12" cy="12" r="3"/></svg>',
  image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="9" cy="10.5" r="1.4"/><path d="M4.5 17l4.5-4.2 3.2 3 3-2.6 4.3 3.8"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
  label: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3.5" width="16" height="17" rx="2.5"/><path d="M8 8.5h8M8 12h8M8 15.5h5"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-.7 4.3"/><path d="M20 5.5V11h-5.5"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};

/* ---------------------------------------------------------------- 事件 */

document.addEventListener('click', async (e) => {
  const t = e.target;

  const open = t.closest('[data-open]');
  if (open) {
    const type = open.dataset.open;
    if (type === 'chat') return openChat();
    if (type === 'weight') return openWeight();
    if (type === 'settings') return openSettings();
  }

  if (t.closest('[data-act="month"]')) return openMonth();
  if (t.closest('[data-act="workout"]')) return openWorkout();

  const del = t.closest('[data-del]');
  if (del) {
    await Store.deleteEntry(del.dataset.del);
    await refreshDay();
    await loadWeek();
    renderAll();
    toast('已删除');
    return;
  }

  const delAct = t.closest('[data-del-act]');
  if (delAct) {
    const wasAuto = delAct.dataset.autoSteps === '1';
    await Store.deleteActivity(delAct.dataset.delAct);
    if (wasAuto) {
      /* 自动步数是同步时写回去的：不静音当天，下次同步又会冒出来 */
      S.settings = Store.saveSettings({ stepsMutedDate: todayStr() });
      S.steps = { supported: true, muted: true, steps: 0, kcal: 0, date: todayStr() };
    }
    await refreshDay();
    renderHero();
    renderDay();
    toast(wasAuto ? '今天的步数已清零，之后不再自动写回' : '已删除这条运动');
    return;
  }

  const edit = t.closest('[data-edit]');
  if (edit) {
    const row = S.entries.find((x) => x.id === edit.dataset.edit);
    if (row) openFoodEditor(row);
    return;
  }

  const jump = t.closest('[data-jump]');
  if (jump) {
    S.date = jump.dataset.jump;
    S.month = S.date.slice(0, 7);
    await refreshDay();
    renderAll();
    closeSheet();
    return;
  }

  /* 首页（不在弹层里）的按钮走这里：AI 卡片的重算与换一批 */
  const act = t.closest('[data-act]');
  if (act && !t.closest('#sheetInner')) {
    const name = act.dataset.act;
    if (name === 'reanalyze') return runWeekAnalysis(true);
    if (name === 'refreshRecipes') return refreshRecipes();
    if (name === 'addAct') return openActEditor();
    if (name === 'stepRetry') return enableStepSync();
    if (name === 'stepResume') return resumeSteps();
  }

  if (t.id === 'scrim') return closeSheet();
});

$('#sheetInner').addEventListener('input', (e) => {
  if (e.target.id === 'actMin') {
    const box = $('#actKcal');
    if (box) box.value = actKcal(S.actDraft?.type || '走路', e.target.value);
    return;
  }
  if (e.target.id !== 'feGrams' || !S.edit) return;
  const box = $('#feKcal');
  if (box) box.textContent = `${r0(kcalPreview(S.edit, e.target.value))} 千卡`;
});

$('#sheetInner').addEventListener('click', async (e) => {
  const t = e.target;

  if (t.closest('[data-act="close"]')) return closeSheet();
  if (t.closest('[data-act="prevMonth"]')) return shiftMonth(-1);
  if (t.closest('[data-act="nextMonth"]')) return shiftMonth(1);

  const partBtn = t.closest('[data-part]');
  if (partBtn && S.workoutDraft) {
    syncWorkoutInputs();
    const d = S.workoutDraft;
    const p = partBtn.dataset.part;
    if (p === '休息') {
      d.kind = d.kind === 'rest' ? 'train' : 'rest';
      d.parts = [];
    } else {
      if (d.kind === 'rest') d.kind = 'train';
      d.parts = d.parts.includes(p) ? d.parts.filter((x) => x !== p) : [...d.parts, p];
    }
    renderWorkoutEditor();
    return;
  }

  if (t.closest('[data-act="saveWorkout"]') && S.workoutDraft) {
    syncWorkoutInputs();
    const d = S.workoutDraft;
    const customParts = String(d.custom || '')
      .split(/[、,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 8);
    const parts = d.kind === 'rest' ? [] : [...d.parts, ...customParts];
    if (d.kind !== 'rest' && !parts.length) return toast('选一个部位，或填其他部位');
    const row = await Store.saveWorkout({ date: S.date, kind: d.kind, parts, note: d.note });
    S.workoutDraft = null;
    closeSheet();
    S.workout = row;
    renderHero();
    toast(row.kind === 'rest' ? '已标记今天休息' : `已记 ${parts.join('、')}`);
    return;
  }

  if (t.closest('[data-act="wkDelete"]')) {
    await Store.deleteWorkout(S.date);
    S.workoutDraft = null;
    closeSheet();
    S.workout = null;
    renderHero();
    toast('已清除记录');
    return;
  }

  const actType = t.closest('[data-act-type]');
  if (actType) {
    S.actDraft = { type: actType.dataset.actType, minutes: Number($('#actMin')?.value) || 30 };
    renderActEditor();
    return;
  }

  if (t.closest('[data-act="saveAct"]')) {
    const name = String($('#actName')?.value || '').trim() || '运动';
    const minutes = Math.round(Number($('#actMin')?.value) || 0);
    const kcal = Math.round(Number($('#actKcal')?.value) || 0);
    if (!(kcal > 0)) return toast('消耗要大于 0');
    await Store.addActivity({ date: S.date, time: nowHM(), name, kcal, minutes });
    S.actDraft = null;
    closeSheet();
    await refreshDay();
    renderHero();
    renderDay();
    toast(`已记 ${name} −${kcal} 千卡`);
    return;
  }

  const kindBtn = t.closest('[data-kind]');
  if (kindBtn && S.chat.pending) {
    S.chat.pending.kind = kindBtn.dataset.kind;
    renderChat();
    toast(kindBtn.dataset.kind === 'label' ? '会逐张精读营养成分表' : '会把这几张当同一餐综合看');
    return;
  }

  const shot = t.closest('[data-shot]');
  if (shot && S.chat.pending) {
    const list = S.chat.pending.shots || [];
    list.splice(Number(shot.dataset.shot), 1);
    if (!list.length) S.chat.pending = null;
    else S.chat.pending.shots = list;
    renderChat();
    syncSendBtn();
    return;
  }

  if (t.closest('[data-act="fe-del"]')) {
    const id = S.edit && S.edit.id;
    if (!id) return;
    await Store.deleteEntry(id);
    S.edit = null;
    closeSheet();
    await refreshDay();
    await loadWeek();
    renderAll();
    toast('已删除');
    return;
  }

  if (t.closest('[data-act="fe-save"]')) {
    const row = S.edit;
    if (!row) return;
    const grams = Math.round(Number($('#feGrams')?.value) || 0);
    const name = String($('#feName')?.value || '').trim();
    if (!(grams > 0)) return toast('克数要大于 0');
    await Store.updateEntry(row.id, { name });
    await Store.rematchEntry(row.id); /* 库里的数据可能更新过，先按最新每 100 克值刷新 */
    const saved = await Store.updateEntry(row.id, { grams });
    S.edit = null;
    closeSheet();
    await refreshDay();
    await loadWeek();
    renderAll();
    toast(saved ? `已改成 ${grams}g · ${r0(saved.kcal)} 千卡` : '没保存成功');
    return;
  }

  const goalBtn = t.closest('[data-goal]');
  if (goalBtn) {
    commitProfile({ goal: goalBtn.dataset.goal });
    renderWeight();
    return;
  }

  const setGoal = t.closest('[data-set-goal]');
  if (setGoal) {
    commitProfile({ goal: setGoal.dataset.setGoal });
    $$('[data-set-goal]').forEach((b) => b.classList.toggle('on', b === setGoal));
    const row = $('#targetVal');
    if (row) row.textContent = `${S.target.kcal} 千卡 · 蛋白 ${S.target.protein}g`;
    return;
  }

  const refBtn = t.closest('[data-ref]');
  if (refBtn && S.chat.pending) {
    const input = $('#photoNote');
    const tag = refBtn.dataset.ref;
    let v = String(input?.value || S.chat.pending.note || '').trim();
    if (v.includes(tag)) {
      v = v.replace(tag, '').replace(/[，,]{2,}/g, '，').replace(/^[，,]|[，,]$/g, '');
    } else {
      v = v ? `${v}${/[，,]$/.test(v) ? '' : '，'}${tag}` : tag;
    }
    if (input) input.value = v;
    S.chat.pending.note = v;
    $$('[data-ref]').forEach((b) => b.classList.toggle('on', v.includes(b.dataset.ref)));
    return;
  }

  const ensBtn = t.closest('[data-set-ensemble]');
  if (ensBtn) {
    S.settings = Store.saveSettings({ ensemble: ensBtn.dataset.setEnsemble === '1' });
    $$('[data-set-ensemble]').forEach((b) => b.classList.toggle('on', b === ensBtn));
    return;
  }

  const stepsBtn = t.closest('[data-set-steps]');
  if (stepsBtn) {
    const on = stepsBtn.dataset.setSteps === '1';
    if (on) return enableStepSync();
    S.settings = Store.saveSettings({ stepSync: false, stepsMutedDate: '' });
    S.steps = null;
    stopStepWatch();
    Store.clearStepsActivity(todayStr()).then(() => {
      S.acts = S.acts.filter((a) => a.auto !== 'steps');
      renderHero();
      renderDay();
    });
    renderSettings();
    return;
  }

  const hcBtn = t.closest('[data-act="hcAuth"]');
  if (hcBtn) return requestHealthPermission({ force: true });

  const remindBtn = t.closest('[data-set-remind]');
  if (remindBtn) {
    return toggleReminders(remindBtn.dataset.setRemind === '1');
  }

  const sexBtn = t.closest('[data-set-sex]');
  if (sexBtn) {
    commitProfile({ sex: sexBtn.dataset.setSex });
    $$('[data-set-sex]').forEach((b) => b.classList.toggle('on', b === sexBtn));
    return;
  }

  const themeBtn = t.closest('[data-theme-id]');
  if (themeBtn) {
    const id = themeBtn.dataset.themeId;
    S.settingsDraft.theme = id;
    saveSettingsField('theme', id);
    applyTheme(id);
    $$('.swatch').forEach((b) => b.classList.toggle('on', b === themeBtn));
    return;
  }

  const provBtn = t.closest('[data-set-provider]');
  if (provBtn) {
    const id = provBtn.dataset.setProvider;
    const preset = PROVIDER_PRESET[id];
    if (preset) {
      S.settingsDraft.baseUrl = preset.baseUrl;
      S.settingsDraft.model = preset.model;
      S.settingsDraft.provider = id;
      Store.saveSettings({ baseUrl: preset.baseUrl, model: preset.model, provider: id });
      S.settings = Store.settings;
      renderSettings();
      toast(id === 'deepseek' ? '已切到 DeepSeek 官方，填上 Key 就能用' : '已切回阿里云百炼');
    }
    return;
  }

  const modelChip = t.closest('[data-set-model]');
  if (modelChip) {
    const m = modelChip.dataset.setModel;
    $('#f-model').value = m;
    S.settingsDraft.model = m;
    S.settingsDraft.baseUrl = S.settings.baseUrl; /* 防止刚改的地址被重绘回滚 */
    S.settings = Store.saveSettings({ model: m }); /* 点了就生效，不等失焦 */
    renderSettings();
    toast(`已用 ${m}`);
    return;
  }

  if (t.closest('[data-act="testConn"]')) return testConnection();
  if (t.closest('[data-act="export"]')) return exportData();

  if (t.closest('[data-act="clearChat"]')) {
    await Store.clearMessages();
    S.chat.msgs = [];
    toast('聊天记录已清空');
    return;
  }

  if (t.closest('[data-act="clearAll"]')) {
    if (!confirm('会删除所有饮食记录，确定吗？')) return;
    const rows = await Store.entriesBetween('2000-01-01', '2100-12-31');
    for (const r of rows) await Store.deleteEntry(r.id);
    await refreshDay();
    await loadWeek();
    renderAll();
    toast('已清空');
    return;
  }

  if (t.closest('[data-act="checkUpdate"]')) return checkUpdate();
  if (t.closest('[data-act="applyUpdate"]')) return applyUpdate();
  if (t.closest('[data-act="dismissUpdate"]')) {
    S.update = { state: 'latest', pct: 0, info: null, msg: '' };
    return renderUpdateBox();
  }

  if (t.closest('[data-act="saveWeight"]')) return saveWeight();
  if (t.closest('[data-act="wanalyze"]')) return analyzeWeight();

  if (t.closest('[data-act="more"]')) return loadMoreMessages();
  if (t.closest('[data-act="send"]')) return submitChat();
  if (t.closest('[data-act="dropPhoto"]')) {
    S.chat.pending = null;
    renderChat();
    return;
  }
  if (t.closest('[data-act="plus"]')) {
    S.chat.plusOpen = !S.chat.plusOpen;
    const row = $('#plusRow');
    if (row) row.hidden = !S.chat.plusOpen;
    return;
  }
  if (t.closest('[data-act="openSearch"]')) {
    S.chat.search = true;
    S.chat.query = '';
    renderChat();
    return;
  }
  if (t.closest('[data-act="closeSearch"]')) {
    S.chat.search = false;
    renderChat();
    return;
  }
  if (t.closest('[data-act="lookup"]')) return lookupFood();
  if (t.closest('[data-act="reanalyze"]')) return runWeekAnalysis(true);
  if (t.closest('[data-act="refreshRecipes"]')) return refreshRecipes();

  const sugg = t.closest('[data-sugg]');
  if (sugg) return sendChat(sugg.dataset.sugg);

  /* 点消息右下角的 ✓ = 回一句「就这样」，让 Agent 继续把事办完 */
  const okBtn = t.closest('[data-ask-ok]');
  if (okBtn) {
    if (S.chat.sending) return;
    const last = [...S.chat.msgs].reverse().find((m) => m.role === 'ai' && m.ask);
    if (last) {
      last.ask = 0;
      if (last.id) Store.clearAsk(last.id).catch(() => {});
    }
    renderChat();
    return sendChat('就这样，按你刚才说的执行');
  }

  const hit = t.closest('[data-add-food]');
  if (hit) {
    const food = (S.searchResults || []).find((f) => f.name === hit.dataset.addFood);
    if (food) await addSearchedFood(food);
    return;
  }
});

/* 设置里的输入：改完即存 */
$('#sheetInner').addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset && t.dataset.profile) {
    const key = t.dataset.profile;
    const val = key === 'activity' ? Number(t.value) : Number(t.value);
    if (Number.isFinite(val) && val > 0) {
      commitProfile({ [key]: val });
      const row = $('#targetVal');
      if (row && S.sheet === 'settings') row.textContent = `${S.target.kcal} 千卡 · 蛋白 ${S.target.protein}g`;
    }
    return;
  }
  if (t.id === 'f-baseUrl') {
    S.settings = Store.saveSettings({ baseUrl: t.value.trim() });
  }
  if (t.id === 'f-model') {
    S.settings = Store.saveSettings({ model: t.value.trim() });
  }
  if (t.id === 'f-key') {
    const key = t.value.trim();
    if (key) {
      S.settings = Store.saveSettings({ apiKey: key });
      toast('Key 已保存');
    }
  }
});


document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.sheet) closeSheet();
});

boot();
