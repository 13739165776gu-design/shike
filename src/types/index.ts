export interface Per100 {
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
}

export interface FoodServing {
  label: string;
  grams: number;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
}

export interface FoodItem {
  name: string;
  cat: string;
  src?: string;
  brand?: string;
  short?: string;
  alias?: string[];
  samples?: number;
  serving?: FoodServing;
  per100: Per100;
}

export interface FoodEntry {
  id: string;
  batch: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  meal: string;
  name: string;
  grams: number;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  per100: Per100 | null;
  source: string;
  conf: string;
  dbName?: string;
  photo: string | null;
  note: string;
  createdAt: number;
  editedAt?: number;
  rematchedAt?: number;
}

export interface MealTemplateItem {
  name: string;
  grams: number;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  per100?: Per100 | null;
}

export interface MealTemplate {
  id: string;
  name: string;
  items: MealTemplateItem[];
  usageCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface ActivityEntry {
  id: string;
  date: string;
  time: string;
  name: string;
  kcal: number;
  minutes: number;
  steps: number;
  auto?: 'steps' | 'workout';
  sessionId?: string;
  createdAt: number;
}

/** 兼容 v1.9.x 的旧训练/休息记录表 workouts */
export interface LegacyWorkout {
  date: string;
  kind: 'train' | 'rest';
  parts: string[];
  note: string;
  updatedAt: number;
}

export type MuscleGroup = '胸' | '背' | '腿' | '肩' | '手臂' | '核心' | '有氧';

export interface Exercise {
  id: string;
  name: string;
  aliases?: string[];
  muscle: MuscleGroup;
  equipment: '杠铃' | '哑铃' | '器械' | '绳索' | '自重' | '有氧器械';
  isBodyweight?: boolean;
  isCardio?: boolean;
  dropSetFriendly?: boolean; // 适合做递减组（插片固定器械/绳索/安全孤立动作）
  custom?: boolean;
}

export interface WarmupItem {
  id: string;
  name: string;
  muscle: MuscleGroup;
  setsReps: string;
  tip: string;
}

export interface WorkoutSet {
  id: string;
  weight: number; // kg
  reps: number;
  done: boolean;
  isDrop?: boolean; // 递减组（无间歇降重续做）
  ts?: number;
  isPR?: boolean;
}

export interface SessionExercise {
  exerciseId: string;
  name: string;
  muscle: MuscleGroup;
  restSec: number;
  sets: WorkoutSet[];
}

export interface WorkoutSession {
  id: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime?: string;
  templateId?: string;
  templateName?: string;
  parts: string[];
  warmupsDone: string[];
  exercises: SessionExercise[];
  totalVolume: number; // kg
  estKcal: number;
  note: string;
  createdAt: number;
  updatedAt: number;
}

export interface TemplateExerciseItem {
  exerciseId: string;
  name: string;
  muscle: MuscleGroup;
  defaultSets: number;
  defaultReps: number;
  restSec: number;
}

export interface WorkoutTemplate {
  id: string;
  name: string;
  parts: MuscleGroup[];
  exercises: TemplateExerciseItem[];
  builtin?: boolean;
  updatedAt?: number;
}

export interface WeightRecord {
  date: string;
  kg: number;
  createdAt: number;
}

export interface ChatMessage {
  id?: number;
  role: 'user' | 'ai' | 'assistant';
  content: string;
  ts: number;
  meta?: Record<string, unknown> | null;
  ask?: number;
}

export type GoalType = 'cut' | 'cut_mild' | 'keep' | 'recomp' | 'gain';

export interface UserProfile {
  sex: 'male' | 'female';
  age: number;
  height: number; // cm
  weight: number; // kg
  activity: number;
  goal: GoalType;
}

export type ThemeId = 'green' | 'orange' | 'blue' | 'pink' | 'purple' | 'gray';
export type ColorMode = 'light' | 'dark' | 'system';

export interface ReminderSettings {
  enabled: boolean;
  water: boolean;
  times: string[];
}

export interface AppSettings {
  updateUrl: string;
  theme: ThemeId;
  colorMode: ColorMode;
  ensemble: boolean;
  provider: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  stepSync: boolean;
  stepsMutedDate?: string;
  trainDayBonusKcal: number; // 训练日自动加餐热量（默认 200 kcal，主要加碳水+蛋白）
  defaultRestSec: number; // 默认组间休息秒数（默认 90s）
  haptics?: boolean; // 触觉震动反馈（默认开启）
  reminders: ReminderSettings;
}

export interface MacroTotals {
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
}

export interface DailyTargets extends MacroTotals {
  bmr: number;
  tdee: number;
  baseKcal: number;
  bonusKcal: number;
  isTrainingDay: boolean;
}

export interface EnrichedItem {
  name: string;
  grams: number;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  per100?: Per100;
  source?: string;
  conf?: string;
  dbName?: string;
  sizeHint?: string;
  massHint?: number;
  portionFixed?: string;
  portionPrior?: number;
  portionFrom?: string;
  merged?: number;
  samples?: number;
  recipe?: { a: string; b: string; aRatio: number; oil: number };
}
