import type { AppSettings, DailyTargets, GoalType, UserProfile } from '../types';
import { LS_PROFILE, LS_SETTINGS, safeRead, safeWrite } from './index';

export const DASHSCOPE_BASE = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
export const DASHSCOPE_MODEL = 'qwen3-vl-plus';
export const FALLBACK_MODEL = 'qwen3-vl-plus';
export const SECOND_MODEL = 'qwen3-vl-flash';
export const RETIRED_MODELS = ['qwen-vl-max-latest', 'qwen-vl-plus-latest', 'qwen-vl-max'];
export const LEGACY_UPDATE_URLS = [
  'https://shike-update.app.workbuddy.host/version.json?sharecode=HTNPXBFM5G',
  'https://raw.githubusercontent.com/13739165776gu-design/shike/main/update-site/version.json',
];
export const UPDATE_URL =
  'https://gh-proxy.com/https://raw.githubusercontent.com/13739165776gu-design/shike/main/update-site/version.json';

export interface ProviderPreset {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  hint: string;
}

export const PROVIDERS: ProviderPreset[] = [
  {
    id: 'dashscope',
    name: '阿里云百炼（默认）',
    baseUrl: DASHSCOPE_BASE,
    model: DASHSCOPE_MODEL,
    hint: '地址 dashscope.aliyuncs.com/compatible-mode/v1，模型 qwen3-vl-plus。Key 在百炼控制台「API-KEY」创建，权限建议选「全部」。',
  },
  {
    id: 'dashscope-intl',
    name: '阿里云百炼（国际站）',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    model: DASHSCOPE_MODEL,
    hint: '只在账号注册在阿里云国际站时使用。中国大陆账号用上面的「阿里云百炼（默认）」。',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    hint: '需要能直连 api.openai.com 的网络环境。',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek 官方',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
    hint: '模型只认两个名字：deepseek-flash（支持图片，拍照用）、deepseek-v4-pro（纯文本，分析用）。',
  },
  {
    id: 'custom',
    name: '自定义 / 其他兼容接口',
    baseUrl: '',
    model: '',
    hint: '任何兼容 OpenAI /chat/completions 格式的服务都可以，例如中转站或本地 Ollama。',
  },
];

export const GOAL_OPTIONS: Array<{ id: GoalType; label: string; desc: string }> = [
  { id: 'cut', label: '减脂', desc: 'TDEE −18%，高蛋白保肌' },
  { id: 'cut_mild', label: '轻度减脂', desc: 'TDEE −10%，稳步控脂' },
  { id: 'keep', label: '维持', desc: '按 TDEE 保持体重' },
  { id: 'recomp', label: '增肌减脂', desc: '接近维持 + 更高蛋白' },
  { id: 'gain', label: '增肌', desc: 'TDEE +12%，盈余促合成' },
];

export const DEFAULT_PROFILE: UserProfile = {
  sex: 'female',
  age: 28,
  height: 165,
  weight: 55,
  activity: 1.375,
  goal: 'keep',
};

export const DEFAULT_SETTINGS: AppSettings = {
  updateUrl: UPDATE_URL,
  theme: 'green',
  colorMode: 'system',
  ensemble: true,
  provider: 'dashscope',
  baseUrl: DASHSCOPE_BASE,
  model: DASHSCOPE_MODEL,
  apiKey: '',
  stepSync: false,
  trainDayBonusKcal: 200,
  defaultRestSec: 90,
  haptics: true,
  reminders: { enabled: false, water: true, times: ['08:00', '12:00', '18:00'] },
};

export function isDeepSeek(base?: string): boolean {
  return /deepseek\.com/i.test(String(base || ''));
}

export function modelsFor(base?: string): string[] {
  if (isDeepSeek(base)) return ['deepseek-flash', 'deepseek-v4-pro'];
  return ['qwen3-vl-plus', 'qwen3-vl-flash', 'qwen3.5-omni-flash', 'qwen3.5-omni-plus'];
}

export function visionCapable(base?: string, model?: string): boolean {
  const m = String(model || '');
  if (isDeepSeek(base)) return /flash/i.test(m);
  return true;
}

export function loadProfile(): UserProfile {
  const p = safeRead<UserProfile>(LS_PROFILE, DEFAULT_PROFILE);
  const GOAL_MAP: Record<string, GoalType> = { lose: 'cut', maintain: 'keep', gain: 'gain' };
  const mapped = GOAL_MAP[p.goal as string];
  if (mapped) {
    p.goal = mapped;
    safeWrite(LS_PROFILE, p);
  }
  return p;
}

export function saveProfile(patch: Partial<UserProfile>): UserProfile {
  const next = { ...loadProfile(), ...patch };
  safeWrite(LS_PROFILE, next);
  return next;
}

export function loadSettings(): AppSettings {
  const raw = safeRead<Partial<AppSettings>>(LS_SETTINGS, {});
  const s: AppSettings = {
    ...DEFAULT_SETTINGS,
    ...raw,
    reminders: { ...DEFAULT_SETTINGS.reminders, ...(raw.reminders || {}) },
  };
  if (!s.baseUrl) s.baseUrl = DASHSCOPE_BASE;
  if (!s.model) s.model = DASHSCOPE_MODEL;
  let dirty = false;
  if (!s.updateUrl || LEGACY_UPDATE_URLS.includes(s.updateUrl)) {
    s.updateUrl = UPDATE_URL;
    dirty = true;
  }
  if (RETIRED_MODELS.includes(s.model)) {
    s.model = DASHSCOPE_MODEL;
    dirty = true;
  }
  if (dirty) safeWrite(LS_SETTINGS, s);
  return s;
}

export function saveSettings(patch: Partial<AppSettings>): AppSettings {
  const cur = loadSettings();
  const next: AppSettings = {
    ...cur,
    ...patch,
    reminders: patch.reminders ? { ...cur.reminders, ...patch.reminders } : cur.reminders,
  };
  safeWrite(LS_SETTINGS, next);
  return next;
}

/**
 * 计算每日热量与三大营养素目标，支持「训练日 / 休息日」动态联动。
 * 训练日自动加餐（默认 +200 kcal，75% 分配给碳水补充糖原，25% 分配给蛋白促合成）。
 */
export function calcTargets(
  profile: UserProfile,
  opts: { isTrainingDay?: boolean; trainDayBonusKcal?: number } = {}
): DailyTargets {
  const w = Math.max(30, Number(profile.weight) || 55);
  const h = Math.max(120, Number(profile.height) || 165);
  const age = Math.max(12, Number(profile.age) || 28);
  const act = Number(profile.activity) || 1.375;

  const bmr = Math.round(10 * w + 6.25 * h - 5 * age + (profile.sex === 'male' ? 5 : -161));
  const tdee = Math.round(bmr * act);

  let baseKcal = tdee;
  if (profile.goal === 'cut') baseKcal = tdee - Math.min(450, Math.round(tdee * 0.18));
  else if (profile.goal === 'cut_mild') baseKcal = tdee - Math.min(280, Math.round(tdee * 0.1));
  else if (profile.goal === 'recomp') baseKcal = tdee - Math.min(120, Math.round(tdee * 0.05));
  else if (profile.goal === 'gain') baseKcal = tdee + Math.min(350, Math.round(tdee * 0.12));

  const floor = Math.max(1200, Math.round(bmr * 0.95));
  baseKcal = Math.max(floor, baseKcal);

  const isTrainingDay = Boolean(opts.isTrainingDay);
  const bonusKcal = isTrainingDay ? Math.max(0, Math.round(opts.trainDayBonusKcal ?? 200)) : 0;
  const kcal = baseKcal + bonusKcal;

  // 蛋白质系数：增肌/减脂/重组按更高蛋白保护瘦体重
  let pPerKg = 1.5;
  if (profile.goal === 'cut' || profile.goal === 'recomp') pPerKg = 1.8;
  else if (profile.goal === 'gain') pPerKg = 1.7;
  else if (profile.goal === 'cut_mild') pPerKg = 1.65;

  const extraProtein = bonusKcal > 0 ? Math.round((bonusKcal * 0.25) / 4) : 0;
  const protein = Math.round(w * pPerKg) + extraProtein;
  const fat = Math.round((baseKcal * 0.27) / 9);
  const carbs = Math.max(50, Math.round((kcal - protein * 4 - fat * 9) / 4));

  return { bmr, tdee, baseKcal, bonusKcal, isTrainingDay, kcal, protein, carbs, fat };
}

export interface AdaptiveTdeeResult {
  ready: boolean;
  estimatedTdee: number;
  formulaTdee: number;
  deltaKcal: number;
  avgIntake: number;
  weightChangeKg: number;
  spanDays: number;
  loggedDays: number;
  confidence: 'high' | 'mid' | 'low';
  reason: string;
}

/**
 * MacroFactor 风格动态代谢反推：
 * 利用近 14–28 天「日均净摄入热量」与「体重变化（1 kg ≈ 7,700 kcal）」反推个人真实 TDEE。
 */
export function estimateRealTdee(params: {
  weights: Array<{ date: string; kg: number }>;
  dailyNetKcal: Array<{ date: string; netKcal: number }>;
  formulaTdee: number;
}): AdaptiveTdeeResult {
  const { weights, dailyNetKcal, formulaTdee } = params;
  const sortedW = [...weights].sort((a, b) => a.date.localeCompare(b.date));
  const validDays = dailyNetKcal.filter((d) => d.netKcal >= 400);

  if (sortedW.length < 4 || validDays.length < 7) {
    return {
      ready: false,
      estimatedTdee: formulaTdee,
      formulaTdee,
      deltaKcal: 0,
      avgIntake: validDays.length ? Math.round(validDays.reduce((a, b) => a + b.netKcal, 0) / validDays.length) : 0,
      weightChangeKg: 0,
      spanDays: 0,
      loggedDays: validDays.length,
      confidence: 'low',
      reason: `还需更多数据（已记饮食 ${validDays.length}/7 天，体重 ${sortedW.length}/4 次）`,
    };
  }

  const first = sortedW[0];
  const last = sortedW[sortedW.length - 1];
  const spanDays = Math.round(
    (new Date(`${last.date}T00:00:00`).getTime() - new Date(`${first.date}T00:00:00`).getTime()) / 86400000
  );
  if (spanDays < 7) {
    return {
      ready: false,
      estimatedTdee: formulaTdee,
      formulaTdee,
      deltaKcal: 0,
      avgIntake: Math.round(validDays.reduce((a, b) => a + b.netKcal, 0) / validDays.length),
      weightChangeKg: 0,
      spanDays,
      loggedDays: validDays.length,
      confidence: 'low',
      reason: `体重时间跨度需满 7 天（当前 ${spanDays} 天）`,
    };
  }

  // 前后各取最多 3 次称重的均值，平滑水分波动
  const k = Math.min(3, Math.floor(sortedW.length / 2));
  const startAvg = sortedW.slice(0, k).reduce((a, b) => a + b.kg, 0) / k;
  const endAvg = sortedW.slice(-k).reduce((a, b) => a + b.kg, 0) / k;
  const weightChangeKg = Math.round((endAvg - startAvg) * 100) / 100;

  const avgIntake = Math.round(validDays.reduce((a, b) => a + b.netKcal, 0) / validDays.length);
  const rawTdee = Math.round(avgIntake - (weightChangeKg * 7700) / spanDays);
  // 合理边界夹取：与公式值最大偏差 ±600 kcal，防偶发漏记导致漂移
  const estimatedTdee = Math.max(formulaTdee - 600, Math.min(formulaTdee + 600, rawTdee));
  const deltaKcal = estimatedTdee - formulaTdee;
  const confidence = validDays.length >= 14 && spanDays >= 14 ? 'high' : 'mid';

  return {
    ready: true,
    estimatedTdee,
    formulaTdee,
    deltaKcal,
    avgIntake,
    weightChangeKg,
    spanDays,
    loggedDays: validDays.length,
    confidence,
    reason:
      Math.abs(deltaKcal) < 60
        ? '你的真实代谢与公式非常吻合'
        : deltaKcal > 0
          ? `你的实际代谢比公式高约 ${deltaKcal} kcal/天，可适当多吃一点`
          : `你的实际代谢比公式低约 ${Math.abs(deltaKcal)} kcal/天，减脂期建议适度收紧`,
  };
}

export function applyThemeToDom(theme: string, colorMode: 'light' | 'dark' | 'system'): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-theme', theme || 'green');
  const resolved =
    colorMode === 'system'
      ? window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : colorMode;
  root.setAttribute('data-color-mode', resolved);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', resolved === 'dark' ? '#111412' : '#F6F7F4');
  }
}
