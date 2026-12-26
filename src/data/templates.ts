import type { WorkoutTemplate } from '../types';

/** 内置经典分化模板（力量动作默认 4 组） */
export const BUILTIN_TEMPLATES: WorkoutTemplate[] = [
  {
    id: 'tpl-push',
    name: '推日（胸 · 肩 · 三头）',
    parts: ['胸', '肩', '手臂'],
    builtin: true,
    exercises: [
      { exerciseId: 'ex-bench-bb', name: '平板杠铃卧推', muscle: '胸', defaultSets: 4, defaultReps: 8, restSec: 120 },
      { exerciseId: 'ex-incline-db', name: '上斜哑铃卧推', muscle: '胸', defaultSets: 4, defaultReps: 10, restSec: 90 },
      { exerciseId: 'ex-pec-deck', name: '蝴蝶机夹胸', muscle: '胸', defaultSets: 4, defaultReps: 12, restSec: 60 },
      { exerciseId: 'ex-ohp-db', name: '坐姿哑铃推举', muscle: '肩', defaultSets: 4, defaultReps: 10, restSec: 90 },
      { exerciseId: 'ex-lat-raise', name: '站姿哑铃侧平举', muscle: '肩', defaultSets: 4, defaultReps: 15, restSec: 60 },
      { exerciseId: 'ex-tricep-pushdown', name: '绳索三头下压', muscle: '手臂', defaultSets: 4, defaultReps: 12, restSec: 60 },
    ],
  },
  {
    id: 'tpl-pull',
    name: '拉日（背 · 后束 · 二头）',
    parts: ['背', '肩', '手臂'],
    builtin: true,
    exercises: [
      { exerciseId: 'ex-lat-pulldown', name: '宽握高位下拉', muscle: '背', defaultSets: 4, defaultReps: 10, restSec: 90 },
      { exerciseId: 'ex-bb-row', name: '杠铃俯身划船', muscle: '背', defaultSets: 4, defaultReps: 8, restSec: 120 },
      { exerciseId: 'ex-seated-row', name: '坐姿绳索划船', muscle: '背', defaultSets: 4, defaultReps: 12, restSec: 90 },
      { exerciseId: 'ex-face-pull', name: '绳索面拉', muscle: '肩', defaultSets: 4, defaultReps: 15, restSec: 60 },
      { exerciseId: 'ex-db-curl', name: '哑铃交替弯举', muscle: '手臂', defaultSets: 4, defaultReps: 12, restSec: 60 },
    ],
  },
  {
    id: 'tpl-legs',
    name: '腿日（下肢 · 核心）',
    parts: ['腿', '核心'],
    builtin: true,
    exercises: [
      { exerciseId: 'ex-squat-bb', name: '杠铃颈后深蹲', muscle: '腿', defaultSets: 4, defaultReps: 8, restSec: 150 },
      { exerciseId: 'ex-rdl-bb', name: '杠铃罗马尼亚硬拉', muscle: '腿', defaultSets: 4, defaultReps: 10, restSec: 120 },
      { exerciseId: 'ex-leg-press', name: '45度倒蹬腿举', muscle: '腿', defaultSets: 4, defaultReps: 12, restSec: 90 },
      { exerciseId: 'ex-leg-ext', name: '坐姿器械腿屈伸', muscle: '腿', defaultSets: 4, defaultReps: 12, restSec: 60 },
      { exerciseId: 'ex-leg-curl', name: '俯卧腿弯举', muscle: '腿', defaultSets: 4, defaultReps: 12, restSec: 60 },
      { exerciseId: 'ex-cable-crunch', name: '跪姿绳索卷腹', muscle: '核心', defaultSets: 4, defaultReps: 15, restSec: 60 },
    ],
  },
  {
    id: 'tpl-upper',
    name: '上肢综合（上下肢分化）',
    parts: ['胸', '背', '肩', '手臂'],
    builtin: true,
    exercises: [
      { exerciseId: 'ex-bench-bb', name: '平板杠铃卧推', muscle: '胸', defaultSets: 4, defaultReps: 8, restSec: 120 },
      { exerciseId: 'ex-lat-pulldown', name: '宽握高位下拉', muscle: '背', defaultSets: 4, defaultReps: 10, restSec: 90 },
      { exerciseId: 'ex-ohp-db', name: '坐姿哑铃推举', muscle: '肩', defaultSets: 4, defaultReps: 10, restSec: 90 },
      { exerciseId: 'ex-seated-row', name: '坐姿绳索划船', muscle: '背', defaultSets: 4, defaultReps: 12, restSec: 90 },
      { exerciseId: 'ex-lat-raise', name: '站姿哑铃侧平举', muscle: '肩', defaultSets: 4, defaultReps: 15, restSec: 60 },
    ],
  },
  {
    id: 'tpl-cardio-core',
    name: '有氧 + 核心燃脂',
    parts: ['有氧', '核心'],
    builtin: true,
    exercises: [
      { exerciseId: 'ex-treadmill-walk', name: '跑步机爬坡快走', muscle: '有氧', defaultSets: 1, defaultReps: 30, restSec: 60 },
      { exerciseId: 'ex-plank', name: '平板支撑', muscle: '核心', defaultSets: 4, defaultReps: 60, restSec: 45 },
      { exerciseId: 'ex-hanging-leg', name: '悬垂举腿', muscle: '核心', defaultSets: 4, defaultReps: 12, restSec: 60 },
    ],
  },
];
